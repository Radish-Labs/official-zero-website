import type { App } from '../../core/app.ts'
import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { can, requirePerson, stampOf, type Stamp } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId } from '../../core/ids.ts'
import { limit } from '../../core/limits.ts'
import { seal } from '../../core/seal.ts'
import * as accounts from '../accounts/service.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import type { Platform } from '../../../shared/platforms.ts'
import {
  BUFFER_SERVICE,
  NEEDS_PERSON,
  deliveryWords,
  platformOfService,
  remindsOnly,
  type AccountView,
  type Channel,
  type ConnectionView,
  type ConnectionsPage,
  type DeliveryStep,
  type DeliveryView,
} from '../../../shared/publish.ts'
import { MINUTE, at, dayOf, daysBetween, isDay } from '../../../shared/time.ts'
import { Refusal, Silence, readChannels, readPlace, type Line } from './buffer.ts'
import { blockOf, calm, clearRest, explainSetup, infoOf, learn, lineFor, purpose, restOf, saveInfo, stumble, type Info } from './line.ts'
import { autoQueue, stopAuto, wake } from './outbox.ts'

const LIVE = "provider='buffer' AND removed_at IS NULL"
const SYSTEM: Stamp = { type: 'system', id: 'system', name: '' }

/** The keys that this brand can use: its own, and the ones that the owner shares between the brands. */
const connectionRows = (ctx: Pick<Ctx, 'db' | 'brand'>) => ctx.db.all(`SELECT * FROM connections WHERE ${LIVE} AND brand_id IN ('', ?) ORDER BY created_at`, ctx.brand)
const mayHandle = (ctx: Ctx, row: Row) => ctx.actor.type === 'user' && (ctx.actor.owner || (row.brand_id === ctx.brand && can(ctx.actor, ctx.brand, 'manage')))

function handle(ctx: Ctx, id: string): Row {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const row = ctx.db.get(`SELECT * FROM connections WHERE id=? AND ${LIVE} AND brand_id IN ('', ?)`, id, ctx.brand) ?? fail(404, 'This connection is not here any more.', {}, 'missing')
  check(mayHandle(ctx, row), 'Several brands use this Buffer key, so only the owner can change it.', 403, {}, 'owner-only')
  return row
}

/* ---- The key ---- */

const cleanKey = (value: string) => {
  const key = value.trim().replace(/^Bearer\s+/i, '')
  check(/^[\x21-\x7e]{16,4096}$/.test(key), 'This does not look like a Buffer key. Copy the whole key.', 422, {}, 'key')
  return key
}
const cleanDay = (ctx: Ctx, value: string | null | undefined) => {
  if (!value) return null
  check(isDay(value), 'Choose a date.')
  check(value >= dayOf(ctx.now), 'This date has passed. Look at the date that Buffer shows beside the key.', 422)
  return value
}

/** Asks Buffer who the key belongs to and what it reaches. Nothing is stored before Buffer has answered. */
async function readAll(ctx: Ctx, key: string): Promise<Required<Pick<Info, 'account' | 'organizations' | 'channels' | 'readAt' | 'wholeAt'>>> {
  const line: Line = { config: ctx.app.config, key, now: () => ctx.app.now() }
  try {
    const place = await readPlace(line)
    const channels: Channel[] = []
    for (const organization of place.organizations.slice(0, 10)) channels.push(...(await readChannels(line, organization.id)))
    return { account: { id: place.id, name: place.name }, organizations: place.organizations, channels, readAt: ctx.app.now(), wholeAt: ctx.app.now() }
  } catch (error) {
    explainSetup(error)
  }
}

export async function connect(ctx: Ctx, input: { key: string; expiresOn?: string | null; shared?: boolean }): Promise<{ id: string; page: ConnectionsPage }> {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const owner = ctx.actor.owner
  check(!input.shared || owner, 'Only the owner can share a key between the brands.', 403, {}, 'owner-only')
  limit(ctx.db, ctx.now, 'buffer-key', ctx.actor.id, 12, 15 * MINUTE)
  const key = cleanKey(input.key)
  const expiresOn = cleanDay(ctx, input.expiresOn)
  const found = await readAll(ctx, key)
  check(found.channels.length, 'There is no account in this Buffer yet. Connect Instagram and the others in Buffer first, then come back.', 422, {}, 'empty')
  const brand = input.shared ? '' : ctx.brand
  const id = ctx.db.tx(() => {
    const same = ctx.db.all("SELECT * FROM connections WHERE provider='buffer' AND json_extract(info, '$.account.id')=? ORDER BY removed_at IS NOT NULL, created_at DESC", found.account.id)
    const open = same.find((r) => !r.removed_at)
    if (open) check(mayHandle(ctx, open), 'This Buffer is already connected for another brand. Ask the owner to share it between the brands.', 409, {}, 'elsewhere')
    // The same Buffer comes back to the same row, so posts that still wait there are known again and never sent twice.
    const row = open ?? same.find((r) => r.brand_id === brand || input.shared)
    const id = row?.id ?? newId('cn')
    const info: Info = { ...found, expiresOn, rest: 0, misses: 0, why: '' }
    const sealed = seal(ctx.app.config.key, key, purpose(id))
    const label = found.organizations.length === 1 && found.organizations[0].name ? found.organizations[0].name : found.account.name || 'Buffer'
    if (row) {
      ctx.db.run(
        "UPDATE connections SET brand_id=?, label=?, secret=?, info=?, state='ok', trouble='', checked_at=?, removed_at=NULL WHERE id=?",
        input.shared || row.brand_id === '' ? '' : row.brand_id, label, sealed, JSON.stringify(info), ctx.app.now(), id,
      )
      resume(ctx.app, id)
    } else {
      ctx.db.run(
        "INSERT INTO connections (id, brand_id, provider, label, secret, info, state, checked_at, created_by, created_at) VALUES (?, ?, 'buffer', ?, ?, ?, 'ok', ?, ?, ?)",
        id, brand, label, sealed, JSON.stringify(info), ctx.app.now(), JSON.stringify(stampOf(ctx.actor)), ctx.now,
      )
    }
    for (const o of found.organizations) learn(ctx.app, id, o.id, found.channels.filter((c) => c.organizationId === o.id))
    audit(ctx, open ? 'connection.key-replaced' : 'connection.added', { type: 'connection', id, name: `Buffer: ${label}` })
    touchAll(ctx, id)
    return id
  })
  wake(ctx.app)
  return { id, page: page(ctx) }
}

const touchAll = (ctx: Ctx, id: string) => {
  const row = ctx.db.get('SELECT brand_id FROM connections WHERE id=?', id)!
  for (const brand of row.brand_id ? [row.brand_id as BrandId] : (Object.keys(BRANDS) as BrandId[])) touch({ db: ctx.db, brand }, 'accounts', 'posts')
}

/** Everything that stood still because of the connection goes on now. */
function resume(app: App, id: string) {
  const now = app.now()
  app.db.run("UPDATE deliveries SET next_at=? WHERE connection_id=? AND state IN ('waiting','sending','unsure')", now, id)
  app.db.run("UPDATE deliveries SET next_at=?, code=CASE code WHEN 'off' THEN '' ELSE code END WHERE connection_id=? AND state='handed'", now, id)
}

export async function changeConnection(ctx: Ctx, id: string, input: { key?: string; expiresOn?: string | null; shared?: boolean }): Promise<ConnectionsPage> {
  const row = handle(ctx, id)
  if (input.shared !== undefined && input.shared !== (row.brand_id === '')) {
    check(ctx.actor.type === 'user' && ctx.actor.owner, 'Only the owner can share a key between the brands.', 403, {}, 'owner-only')
    if (!input.shared) check(!ctx.db.get('SELECT 1 FROM accounts WHERE connection_id=? AND brand_id<>? AND archived_at IS NULL', id, ctx.brand), 'Another brand still has accounts on this key. Disconnect them there first.', 409)
  }
  const expiresOn = input.expiresOn === undefined ? undefined : cleanDay(ctx, input.expiresOn)
  const key = input.key === undefined ? null : cleanKey(input.key)
  let found: Partial<Info> = {}
  if (key) {
    limit(ctx.db, ctx.now, 'buffer-key', ctx.actor.id, 12, 15 * MINUTE)
    const read = await readAll(ctx, key)
    check(read.account.id === infoOf(row).account?.id, 'This key belongs to another Buffer: {name}. Disconnect this one first.', 409, { name: read.account.name || '–' }, 'other-buffer')
    found = read
  }
  ctx.db.tx(() => {
    saveInfo(
      ctx.app,
      id,
      { ...found, ...(expiresOn === undefined ? {} : { expiresOn }), ...(key ? { rest: 0, misses: 0, why: '' } : {}) },
      { ...(key ? { secret: seal(ctx.app.config.key, key, purpose(id)), state: 'ok', trouble: '', checked_at: ctx.app.now() } : {}), ...(input.shared === undefined ? {} : { brand_id: input.shared ? '' : ctx.brand }) },
    )
    for (const o of found.organizations ?? []) learn(ctx.app, id, o.id, found.channels!.filter((c) => c.organizationId === o.id))
    if (key) resume(ctx.app, id)
    audit(ctx, key ? 'connection.key-replaced' : 'connection.changed', { type: 'connection', id, name: `Buffer: ${row.label}` }, '', { shared: input.shared, expiresOn })
    touchAll(ctx, id)
  })
  wake(ctx.app)
  return page(ctx)
}

/** Reads everything again. The answer is what Buffer says now, not what we remember. */
export async function testConnection(ctx: Ctx, id: string): Promise<ConnectionsPage> {
  const row = handle(ctx, id)
  const rest = restOf(row)
  if (rest.why === 'busy' && rest.until > ctx.now) fail(503, 'Buffer asked us to wait {minutes} min. Try again after that.', { minutes: Math.ceil((rest.until - ctx.now) / MINUTE) }, 'busy')
  try {
    await readAgain(ctx.app, id)
  } catch (error) {
    // What the test found out counts for the whole page, not only for the person who pressed the button.
    if (error instanceof Refusal || error instanceof Silence) stumble(ctx.app, id, error)
    explainSetup(error)
  }
  clearRest(ctx.app, id)
  resume(ctx.app, id)
  wake(ctx.app)
  return page(ctx)
}

/** Reads the account and its channels with the stored key. Also runs twice a day, so a dead key is noticed before a post needs it. */
export async function readAgain(app: App, id: string) {
  const line = lineFor(app, id)
  const place = await readPlace(line)
  saveInfo(app, id, { account: { id: place.id, name: place.name }, organizations: place.organizations })
  for (const o of place.organizations.slice(0, 10)) learn(app, id, o.id, await readChannels(line, o.id))
  saveInfo(app, id, { wholeAt: app.now() })
  calm(app, id)
}

const OPEN = "state IN ('waiting','sending','unsure','handed')"
const openCount = (ctx: Ctx, accountId: string) => ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM deliveries WHERE account_id=? AND ${OPEN}`, accountId)!.n

/**
 * Ends the connection. Posts that Buffer already has would still go out there, so a person first takes them back, or says that
 * Buffer may keep them.
 */
export function disconnect(ctx: Ctx, id: string, input: { leave?: boolean } = {}): ConnectionsPage {
  const row = handle(ctx, id)
  ctx.db.tx(() => {
    const open = ctx.db.all(`SELECT * FROM deliveries WHERE connection_id=? AND ${OPEN}`, id)
    check(!open.some((d) => d.state === 'sending' || d.state === 'unsure'), 'Buffer is taking a post right now. Try again in two minutes.', 409, {}, 'sending')
    const there = open.filter((d) => d.state === 'handed')
    check(!there.length || input.leave, 'Posts that wait in Buffer and still go out there: {n}. Take them back first, or let Buffer keep them.', 409, { n: there.length }, 'waiting')
    for (const d of open) {
      if (d.state === 'handed') ctx.db.run("UPDATE deliveries SET code='off' WHERE id=?", d.id)
      else ctx.db.run("UPDATE deliveries SET state='recalled', note='disconnected', next_at=NULL, updated_at=? WHERE id=?", ctx.now, d.id)
      ctx.db.run('UPDATE posts SET delivery=?, delivery_code=?, delivery_note=? WHERE id=?', d.state === 'handed' ? 'scheduled' : 'none', d.state === 'handed' ? 'off' : '', d.state === 'handed' ? deliveryWords('off') : '', d.post_id)
    }
    ctx.db.run("UPDATE accounts SET connection_id=NULL, external_id=NULL, external='{}', auto_publish=0 WHERE connection_id=?", id)
    touchAll(ctx, id)
    ctx.db.run("UPDATE connections SET secret=NULL, state='off', trouble='', removed_at=? WHERE id=?", ctx.now, id)
    audit(ctx, 'connection.removed', { type: 'connection', id, name: `Buffer: ${row.label}` }, '', { left: there.length })
  })
  return page(ctx)
}

/* ---- Which channel belongs to which account ---- */

/** Links channels of a key with accounts of this brand. A channel belongs to one brand only, whichever key it is reached with. */
export function setChannels(ctx: Ctx, id: string, input: { links: { channelId: string; accountId: string | null }[]; add?: string[] }): ConnectionsPage {
  const row = handle(ctx, id)
  const channels = infoOf(row).channels ?? []
  const channelOf = (channelId: string) => channels.find((c) => c.id === channelId) ?? fail(404, 'Buffer does not have this account any more. Test the connection and try again.', {}, 'missing')
  check(new Set(input.links.map((l) => l.accountId).filter(Boolean)).size === input.links.filter((l) => l.accountId).length, 'One account cannot have two Buffer accounts.', 422)
  ctx.db.tx(() => {
    const free = (account: Row) => {
      const n = openCount(ctx, account.id)
      check(!n, 'Posts of {handle} that are still on their way: {n}. Take them back first.', 409, { n, handle: account.handle }, 'waiting')
      ctx.db.run("UPDATE accounts SET connection_id=NULL, external_id=NULL, external='{}', auto_publish=0 WHERE id=?", account.id)
      audit(ctx, 'account.unlinked', { type: 'account', id: account.id, name: account.handle })
    }
    const wanted: { channel: Channel; account: Row }[] = []
    for (const { channelId, accountId } of input.links) {
      const channel = channelOf(channelId)
      const has = ctx.db.get('SELECT * FROM accounts WHERE external_id=? AND archived_at IS NULL', channelId)
      check(!has || has.brand_id === ctx.brand, '{handle} already belongs to another brand. A Buffer account can only have one.', 409, { handle: channel.name }, 'elsewhere')
      if (has?.id === (accountId ?? undefined)) continue
      if (has) free(has)
      if (!accountId) continue
      const account = ctx.db.get('SELECT * FROM accounts WHERE id=? AND brand_id=? AND archived_at IS NULL', accountId, ctx.brand) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing')
      check(BUFFER_SERVICE[account.platform as Platform] === channel.service, 'These are two different networks. Choose the account on the same one.', 422)
      if (account.external_id) free(account)
      wanted.push({ channel, account })
    }
    for (const channelId of input.add ?? []) {
      const channel = channelOf(channelId)
      const platform = platformOfService(channel.service)
      check(platform, 'This network is not part of the dashboard yet.', 422)
      check(!ctx.db.get('SELECT 1 FROM accounts WHERE external_id=? AND archived_at IS NULL', channelId), '{handle} already belongs to another brand. A Buffer account can only have one.', 409, { handle: channel.name }, 'elsewhere')
      const existing = ctx.db.get('SELECT * FROM accounts WHERE brand_id=? AND platform=? AND handle=? COLLATE NOCASE AND archived_at IS NULL AND external_id IS NULL', ctx.brand, platform, channel.name.replace(/^@+/, ''))
      const account = existing ?? ctx.db.get('SELECT * FROM accounts WHERE id=?', accounts.addAccount(ctx, { platform, handle: channel.name, name: channel.title, url: channel.link }).id)!
      wanted.push({ channel, account })
    }
    for (const { channel, account } of wanted) {
      ctx.db.run('UPDATE accounts SET connection_id=?, external_id=?, external=?, auto_publish=0 WHERE id=?', id, channel.id, JSON.stringify(channel), account.id)
      audit(ctx, 'account.linked', { type: 'account', id: account.id, name: account.handle }, '', { channel: channel.name, service: channel.service })
    }
    touch(ctx, 'accounts', 'posts')
  })
  return page(ctx)
}

/* ---- Auto-publish ---- */

/**
 * Off until a person switches it on. From then on an approval is the last step: the post goes to Buffer without another click.
 * Posts that were approved before and have a time ahead are scheduled too. The dialog says how many. Switched off, it hands nothing
 * over any more, also not what still waited here. What Buffer already has still goes out, and so does what a person scheduled.
 */
export function setAuto(ctx: Ctx, accountId: string, on: boolean): { queued: number; stopped: number; page: ConnectionsPage } {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const account = accounts.getAccount(ctx, accountId)
  check(!on || (account.linked && account.connection), 'Connect this account to Buffer first.', 409)
  let queued = 0
  let stopped = 0
  ctx.db.tx(() => {
    accounts.changeAccount(ctx, accountId, { auto: on })
    if (!on) return void (stopped = stopAuto(ctx, accountId))
    for (const post of ctx.db.all("SELECT * FROM posts WHERE account_id=? AND brand_id=? AND deleted_at IS NULL AND status='approved' AND delivery='none' AND scheduled_at > ?", accountId, ctx.brand, ctx.now)) if (autoQueue(ctx, post)) queued++
  })
  if (queued) wake(ctx.app)
  return { queued, stopped, page: page(ctx) }
}

/* ---- What the page shows ---- */

export function page(ctx: Ctx): ConnectionsPage {
  guard(ctx, 'view', 'read')
  const rows = connectionRows(ctx)
  const manager = ctx.actor.type === 'user' && can(ctx.actor, ctx.brand, 'manage')
  return {
    connections: rows.map((row) => toConnection(ctx, row)),
    accounts: accountViews(ctx, rows),
    deliveries: recent(ctx),
    mayConnect: manager,
    owner: ctx.actor.type === 'user' && ctx.actor.owner,
  }
}

function toConnection(ctx: Ctx, row: Row): ConnectionView {
  const info = infoOf(row)
  const mine = mayHandle(ctx, row)
  const taken = new Map(ctx.db.all('SELECT id, brand_id, external_id FROM accounts WHERE external_id IS NOT NULL AND archived_at IS NULL').map((a) => [a.external_id, a]))
  return {
    id: row.id,
    label: row.label,
    owner: mine ? (info.account?.name ?? '') : '',
    shared: row.brand_id === '',
    mine,
    state: row.state === 'trouble' ? 'trouble' : 'ok',
    trouble: row.trouble,
    checkedAt: row.checked_at,
    expiresOn: info.expiresOn ?? null,
    daysLeft: info.expiresOn ? daysBetween(dayOf(ctx.now), info.expiresOn) : null,
    by: mine ? json(row.created_by, null) : null,
    channels: mine
      ? (info.channels ?? []).map((c) => {
          const account = taken.get(c.id)
          const here = account?.brand_id === ctx.brand
          return { ...c, platform: platformOfService(c.service), accountId: here ? account.id : null, elsewhere: account && !here ? BRANDS[account.brand_id as BrandId].name : null }
        })
      : [],
  }
}

/** What is wrong with a linked account, as one of the codes that every screen has a sentence for. */
export function troubleOf(connection: Row | undefined, channel: Partial<Channel>): string {
  if (!connection) return ''
  if (connection.trouble === 'key' || connection.trouble === 'rights') return connection.trouble
  return blockOf(channel) || (channel.paused ? 'paused' : connection.trouble)
}

function accountViews(ctx: Ctx, connections: Row[]): AccountView[] {
  const waiting = tally(ctx, "delivery IN ('waiting','sending','unsure','scheduled')")
  const ready = tally(ctx, "status='approved' AND delivery='none' AND taken_back_at IS NULL AND scheduled_at > " + Math.floor(ctx.now))
  const open = tally(ctx, "delivery<>'live'")
  const approved = tally(ctx, "status='approved' AND delivery<>'live'")
  return accounts.listAccounts(ctx).map((account): AccountView => {
    const channel = account.channel as Partial<Channel>
    const byHand = !BUFFER_SERVICE[account.platform]
    const connection = account.linked ? connections.find((c) => c.id === account.connection?.id) : undefined
    const trouble = troubleOf(connection, channel)
    const last = ctx.db.get("SELECT id, title, live_at, live_url FROM posts WHERE account_id=? AND delivery='live' AND deleted_at IS NULL ORDER BY live_at DESC LIMIT 1", account.id)
    return {
      ...account,
      // Ids at Buffer mean nothing to anybody on this page.
      channel: { name: channel.name, title: channel.title, type: channel.type, link: channel.link },
      mode: !connection ? 'planning' : trouble ? 'attention' : remindsOnly(channel.service ?? '', channel.type ?? '') ? 'reminder' : 'connected',
      why: deliveryWords(trouble),
      byHand,
      waiting: waiting.get(account.id) ?? 0,
      ready: ready.get(account.id) ?? 0,
      open: open.get(account.id) ?? 0,
      approved: approved.get(account.id) ?? 0,
      last: last ? { postId: last.id, title: last.title, at: last.live_at, url: last.live_url } : null,
    }
  })
}
const tally = (ctx: Ctx, where: string) =>
  new Map(ctx.db.all<{ id: string; n: number }>(`SELECT account_id AS id, count(*) AS n FROM posts WHERE brand_id=? AND deleted_at IS NULL AND ${where} GROUP BY account_id`, ctx.brand).map((r) => [r.id, r.n]))

/**
 * The deliveries with their steps: everything that waits for a person, the next ones that go out, and the last ones that did. Each
 * post stands here once, with its newest delivery, and a failure only as long as the post still counts as failed.
 */
export function recent(ctx: Ctx, count = 20): DeliveryView[] {
  const rows = ctx.db.all(
    `WITH newest AS (
       SELECT d.*, p.title, p.version, a.platform, a.handle, c.id AS cover_id, c.kind AS cover_kind, c.thumb AS cover_thumb,
         CASE WHEN d.state = 'sent' THEN 2 WHEN d.state IN ('failed','unsure') OR d.code IN (${NEEDS_PERSON.map(() => '?').join(', ')}) THEN 0 ELSE 1 END AS part
       FROM deliveries d JOIN posts p ON p.id = d.post_id JOIN accounts a ON a.id = d.account_id
       LEFT JOIN post_media f ON f.post_id = p.id AND f.position = 0 LEFT JOIN assets c ON c.id = f.asset_id
       WHERE d.brand_id = ? AND p.deleted_at IS NULL AND d.state <> 'recalled' AND (d.state <> 'failed' OR p.delivery = 'failed')
         AND NOT EXISTS (SELECT 1 FROM deliveries n WHERE n.post_id = d.post_id AND n.rowid > d.rowid)
     ), placed AS (
       SELECT *, row_number() OVER (PARTITION BY part ORDER BY CASE part WHEN 0 THEN -updated_at WHEN 1 THEN due_at ELSE -live_at END, id) AS place FROM newest
     )
     SELECT * FROM placed WHERE place <= CASE part WHEN 0 THEN 100 ELSE ? END ORDER BY part, place`,
    ...NEEDS_PERSON,
    ctx.brand,
    count,
  )
  return rows.map((d): DeliveryView => {
    const times = new Map<string, number>()
    for (const e of ctx.db.all("SELECT kind, at FROM post_events WHERE post_id=? AND json_extract(data, '$.delivery')=? ORDER BY id", d.post_id, d.id)) times.set(e.kind, e.at)
    return {
      id: d.id,
      postId: d.post_id,
      title: d.title,
      version: d.version,
      part: (['person', 'next', 'done'] as const)[d.part],
      platform: d.platform,
      handle: d.handle,
      cover: d.cover_id ? { assetId: d.cover_id, kind: d.cover_kind, thumb: !!d.cover_thumb } : null,
      mode: d.mode,
      dueAt: d.due_at,
      state: d.state,
      code: d.code,
      said: d.note,
      liveAt: d.live_at,
      liveUrl: d.live_url,
      by: json(d.asked_by, SYSTEM),
      steps: stepsOf(d, times),
      updatedAt: d.updated_at,
    }
  })
}

function stepsOf(d: Row, times: Map<string, number>): DeliveryStep[] {
  const files = json<{ files: unknown[] }>(d.content, { files: [] }).files.length > 0
  const uploads = Object.values(json<Record<string, { status?: string }>>(d.uploads, {}))
  const there = !!d.external_id
  const uploaded = there || ['sending', 'unsure'].includes(d.state) || (uploads.length > 0 && uploads.every((u) => u.status === 'ready'))
  const failed = d.state === 'failed'
  const step = (id: DeliveryStep['id'], done: boolean, reached: boolean): DeliveryStep => {
    const state = done ? 'done' : reached ? (failed ? 'wrong' : 'now') : 'ahead'
    const when = state === 'wrong' ? times.get('failed') : id === 'live' ? d.live_at : state === 'done' ? times.get(id) : null
    return { id, state, at: when ?? (id === 'queued' ? d.created_at : null) }
  }
  return [step('queued', true, true), ...(files ? [step('files', uploaded, true)] : []), step('scheduled', there, uploaded || !files), step('live', d.state === 'sent', there)]
}

/** The first moment of the day on which a key stops working. */
export const expiryOf = (row: Row) => (infoOf(row).expiresOn ? at(infoOf(row).expiresOn!) : null)
export { connectionRows }
