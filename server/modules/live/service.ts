import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { can, isAgent, requirePerson, stampOf, type Actor } from '../../core/actor.ts'
import { Problem, check, fail, missing } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId } from '../../core/ids.ts'
import { unseal } from '../../core/seal.ts'
import { assetRow } from '../media/service.ts'
import { campaignRow } from '../campaigns/facade.ts'
import { shortUrl } from '../campaigns/links.ts'
import { isPlatform, PLATFORMS } from '../../../shared/platforms.ts'
import {
  GRACE, hasResults, isLivePlatform, liveRule, LIVE_RULES, nextStep, phaseOf, RESULT_KEYS, SIGNAL_FROM,
  type AutoCheck, type CheckItem, type LiveCard, type LiveEvent, type LiveFull, type LivePlatform, type LivePrivacy, type LiveResults, type LiveState, type ResultKey, type RundownItem, type Shown, type StreamItem,
} from '../../../shared/live.ts'
import { addDays, at, DAY, daysBetween, HOUR, isDay, MINUTE } from '../../../shared/time.ts'
import type { Stamp } from '../../../shared/types.ts'
import { cut } from '../../../shared/text.ts'
import { connectionOf } from './connections.ts'
import { storeResults } from './results.ts'
import { differences, mayGo, type External } from './state.ts'
import { troubleText } from './words.ts'
import { removeAtPlatform, sendChanges, watch } from './control.ts'
import type { What } from './adapters/index.ts'

/** Plans, rundowns, checklists and results of lives. What touches a platform is in control.ts. */

const LIST = `SELECT s.*, a.platform, a.handle, c.code AS campaign_code, c.name AS campaign_name, m.kind AS cover_kind, m.thumb AS cover_thumb
  FROM streams s JOIN accounts a ON a.id = s.account_id
  LEFT JOIN campaigns c ON c.id = s.campaign_id AND c.brand_id = s.brand_id
  LEFT JOIN assets m ON m.id = s.cover_asset_id AND m.brand_id = s.brand_id`
export const STALE = 'Somebody changed this live in the meantime. Look at it again first.'

export const liveRow = (ctx: Pick<Ctx, 'db' | 'brand'>, id: string): Row => {
  const row = ctx.db.get(`${LIST} WHERE s.id=? AND s.brand_id=?`, id, ctx.brand)
  if (!row) throw missing('This live')
  return row
}
export function currentLive(ctx: Ctx, id: string, version: number): Row {
  const live = liveRow(ctx, id)
  if (live.version !== version) throw new Problem(409, STALE, {}, 'stale')
  return live
}
export const externalOf = (row: Row) => json<External>(row.external, {})
/** A row that something else wrote can hold the empty default '{}' instead of a list. */
const listOf = <T>(text: unknown): T[] => {
  const value = json<T[]>(text as string, [])
  return Array.isArray(value) ? value : []
}

type Columns = Partial<Record<'account_id' | 'title' | 'description' | 'campaign_id' | 'link_id' | 'host' | 'rundown' | 'starts_at' | 'minutes' | 'cover_asset_id' | 'privacy' | 'checks' | 'state' | 'external_id' | 'external' | 'ingest' | 'watch_url' | 'trouble' | 'started_at' | 'ended_at' | 'results' | 'notes', unknown>>
/** The only place that writes a live. A person's change raises the version; what the platform says does not, so nobody is stopped by it. */
export function writeLive(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, live: Row, columns: Columns, byPerson: boolean) {
  if (columns.state !== undefined && !mayGo(live.state, columns.state as LiveState)) throw new Error(`A live cannot go from ${live.state} to ${String(columns.state)}`)
  const names = Object.keys(columns)
  ctx.db.run(
    `UPDATE streams SET ${names.map((name) => `${name}=?`).join(', ')}${names.length ? ', ' : ''}updated_at=?, version=version+? WHERE id=? AND brand_id=?`,
    ...names.map((name) => (columns as Record<string, any>)[name] ?? null), ctx.now, byPerson ? 1 : 0, live.id, ctx.brand,
  )
  touch(ctx, 'live')
}
export function liveEvent(ctx: Pick<Ctx, 'db' | 'brand' | 'now'> & { actor: Actor }, id: string, kind: string, note = '', data?: unknown) {
  ctx.db.run('INSERT INTO stream_events (stream_id, brand_id, kind, actor, note, data, at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, ctx.brand, kind, JSON.stringify(stampOf(ctx.actor)), note, data === undefined ? null : JSON.stringify(data), ctx.now)
}

/* ---- Showing ---- */

/** The checks that need no person. Each one is true, false, or not known yet. */
function autoChecks(ctx: Ctx, row: Row, connection: Row | undefined): AutoCheck[] {
  const platform = row.platform as LivePlatform
  const rule = LIVE_RULES[platform]
  const ex = externalOf(row)
  const vars = { platform: rule.name }
  const over = ['live', 'ended'].includes(row.state) || !!row.started_at
  const list: AutoCheck[] = []
  if (rule.mode === 'api') {
    const ok = connection?.state === 'ok'
    const auth = connection?.trouble === 'key'
    list.push({
      key: 'connected',
      label: '{platform} is connected',
      ok: !!connection && !auth,
      note: !connection ? 'Nobody has connected this account yet.' : auth ? troubleText('key').text : '',
      vars,
    })
    list.push({ key: 'allowed', label: 'We may go live on this account', ok: !connection || auth ? null : ok, note: ok || auth || !connection ? '' : troubleText(connection.trouble).text, vars })
  }
  list.push({ key: 'title', label: 'Title and description', ok: !!row.title && !!row.description.trim(), soft: true, note: row.description.trim() ? '' : 'The description is still empty.' })
  const cover = row.cover_asset_id ? ctx.db.get('SELECT mime, bytes FROM assets WHERE id=? AND brand_id=?', row.cover_asset_id, ctx.brand) : null
  if (platform === 'youtube') {
    const fits = !!cover && coverFits(cover)
    list.push({
      key: 'cover',
      label: 'Cover',
      ok: fits && ex.made?.cover !== 'failed',
      soft: true,
      note: !cover ? (ex.made?.cover === 'sent' ? 'YouTube still shows the old cover, because there is no way to take one away from here. Choose another picture, or change it in YouTube Studio.' : 'Without a cover, YouTube takes a picture out of the live.') : !fits ? 'YouTube needs a JPG or PNG of 2 MB at most.' : ex.made?.cover === 'failed' ? 'YouTube did not accept the cover. Verify the channel, or set the cover in YouTube Studio.' : '',
    })
  } else if (platform !== 'facebook') {
    // Facebook has no way to send a cover, so it is not on the list there.
    list.push({ key: 'cover', label: 'Cover', ok: !!cover, soft: true, note: cover ? 'Save it on the phone, and choose it in the app.' : 'Choose a picture here, so that the person who goes live has it at hand.' })
  }
  if (rule.mode === 'api') {
    list.push({ key: 'created', label: 'The live exists at {platform}', ok: ['created', 'ready', 'live', 'ended'].includes(row.state), note: '', vars })
    if (!over || row.state === 'live') {
      const later = row.state === 'planned' || row.state === 'failed' || (!ex.signal && row.starts_at - ctx.now > SIGNAL_FROM)
      list.push({ key: 'signal', label: 'The picture from OBS arrives', ok: later ? null : ex.signal === true, note: '', vars })
    }
  }
  return list
}
export const coverFits = (asset: Row) => ['image/jpeg', 'image/png'].includes(asset.mime) && asset.bytes <= 2 * 1024 * 1024

function toCard(ctx: Ctx, row: Row, auto = autoChecks(ctx, row, connectionOf(ctx.db, ctx.brand, row.account_id))): LiveCard {
  const platform = row.platform as LivePlatform
  const rule = liveRule(platform)
  const ex = externalOf(row)
  const checks = listOf<CheckItem>(row.checks)
  return {
    id: row.id,
    title: row.title,
    platform,
    platformName: rule?.name ?? PLATFORMS[platform]?.name ?? platform,
    mode: rule?.mode ?? 'app',
    accountId: row.account_id,
    handle: row.handle,
    startsAt: row.starts_at,
    minutes: row.minutes,
    state: row.state,
    asked: ex.asked ?? '',
    trouble: row.trouble,
    cover: row.cover_asset_id && row.cover_kind ? { assetId: row.cover_asset_id, kind: row.cover_kind, thumb: !!row.cover_thumb } : null,
    host: row.host,
    campaign: row.campaign_id && row.campaign_code ? { id: row.campaign_id, code: row.campaign_code, name: row.campaign_name } : null,
    privacy: row.privacy,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    clock: ex.clock ?? null,
    watchUrl: row.watch_url,
    viewers: row.state === 'live' ? (ex.viewers ?? null) : null,
    ready: { done: auto.filter((c) => c.ok).length + checks.filter((c) => c.done).length, all: auto.length + checks.length },
    results: json<LiveResults>(row.results, {}),
    updatedAt: row.updated_at,
    version: row.version,
  }
}

/** The platform has it, or it may have it because its answer is still missing. */
const atPlatform = (row: Row) => !!row.external_id || !!externalOf(row).asked
const studioUrl = (platform: string, id: string | null) =>
  platform === 'youtube' ? (id ? `https://studio.youtube.com/video/${encodeURIComponent(id)}/livestreaming` : 'https://studio.youtube.com') : platform === 'facebook' ? `https://www.facebook.com/live/producer/${id ? encodeURIComponent(id) : ''}` : ''

function toFull(ctx: Ctx, row: Row): LiveFull {
  const connection = connectionOf(ctx.db, ctx.brand, row.account_id)
  const auto = autoChecks(ctx, row, connection)
  const card = toCard(ctx, row, auto)
  const ex = externalOf(row)
  const link = row.link_id ? ctx.db.get('SELECT * FROM links WHERE id=? AND brand_id=?', row.link_id, ctx.brand) : null
  const words = row.trouble ? troubleText(row.trouble) : null
  const open = ['created', 'ready', 'live'].includes(row.state)
  const differs = ['created', 'ready'].includes(row.state) ? differences(row, ex.made?.shown) : {}
  return {
    ...card,
    description: row.description,
    linkId: row.link_id,
    link: link ? { url: shortUrl(ctx.app, link), label: link.label } : null,
    rundown: listOf<RundownItem>(row.rundown),
    step: ex.step ?? null,
    checks: listOf<CheckItem>(row.checks),
    auto,
    problem: words ? { text: words.text, vars: { platform: card.platformName }, fix: words.fix } : null,
    studioUrl: studioUrl(card.platform, row.external_id),
    differs: Object.keys(differs).length ? differs : null,
    cancel: atPlatform(row) ? 'approve' : 'create',
    encoder: card.mode === 'api' ? { made: open && !!row.ingest, server: open && row.ingest ? ingestOf(ctx, row).server : '', until: ex.made?.until ?? null } : null,
    health: ex.health ?? null,
    signal: open ? (ex.signal ?? null) : null,
    peak: ex.peak ?? null,
    samples: ex.samples ?? [],
    checkedAt: ex.checkedAt ?? null,
    connection: connection ? { id: connection.id, name: connection.label, state: connection.state } : null,
    notes: row.notes,
    createdBy: json<Stamp>(row.created_by, { type: 'system', id: 'system', name: '' }),
    createdAt: row.created_at,
    events: ctx.db
      .all('SELECT * FROM stream_events WHERE stream_id=? AND brand_id=? ORDER BY id DESC LIMIT 60', row.id, ctx.brand)
      .map((e): LiveEvent => ({ id: e.id, kind: e.kind, by: json(e.actor, { type: 'system', id: 'system', name: '' } as Stamp), note: e.note, data: json(e.data, null), at: e.at })),
  }
}

/** The address and the key, opened. Only control.ts and revealKey use the key. */
export function ingestOf(ctx: Pick<Ctx, 'app'>, row: Row): { server: string; key: string } {
  try {
    return JSON.parse(unseal(ctx.app.config.key, row.ingest, 'stream:' + row.id))
  } catch {
    return { server: '', key: '' }
  }
}

export function getLive(ctx: Ctx, id: string): LiveFull {
  guard(ctx, 'view', 'read')
  return toFull(ctx, liveRow(ctx, id))
}

const PAST = 12
/** A live that nobody started is over some time after its planned end, unless its picture still arrives. */
const OVER = `s.state IN ('planned','created','failed') AND s.started_at IS NULL AND s.starts_at + s.minutes*60000 + ${GRACE} <= ?`
/** What comes next is first. */
export function listLives(ctx: Ctx) {
  guard(ctx, 'view', 'read')
  const upcoming = ctx.db.all(
    `${LIST} WHERE s.brand_id=? AND s.state NOT IN ('ended','cancelled') AND NOT (${OVER}) ORDER BY s.state='live' DESC, s.started_at IS NULL, s.starts_at, s.id LIMIT 100`,
    ctx.brand, ctx.now,
  )
  const first = upcoming.find((row) => row.state !== 'failed') ?? upcoming[0]
  return {
    next: first ? toFull(ctx, first) : null,
    upcoming: upcoming.map((row) => toCard(ctx, row)),
    ...pastLives(ctx),
    accounts: ctx.db.all('SELECT id, platform FROM accounts WHERE brand_id=? AND archived_at IS NULL', ctx.brand).filter((a) => isLivePlatform(a.platform)).length,
  }
}
/** `before` is the last live of the page before. Two lives can start in the same minute, so the time alone would skip one. */
export function pastLives(ctx: Ctx, before?: string) {
  guard(ctx, 'view', 'read')
  const last = before ? (liveRow(ctx, before).starts_at as number) : Number.MAX_SAFE_INTEGER
  const rows = ctx.db.all(
    `${LIST} WHERE s.brand_id=? AND (s.starts_at < ? OR (s.starts_at = ? AND s.id < ?)) AND (s.state IN ('ended','cancelled') OR (${OVER})) ORDER BY s.starts_at DESC, s.id DESC LIMIT ?`,
    ctx.brand, last, last, before ?? '', ctx.now, PAST + 1,
  )
  return { past: rows.slice(0, PAST).map((row) => toCard(ctx, row)), more: rows.length > PAST }
}

/** For the calendar and the overview. */
export function listStreams(ctx: Ctx, input: { from: string; to: string }): { items: StreamItem[] } {
  guard(ctx, 'view', 'read')
  check(isDay(input.from) && isDay(input.to) && input.from <= input.to, 'Choose a first and a last day.')
  check(daysBetween(input.from, input.to) <= 400, 'Choose a shorter period.')
  return {
    items: ctx.db.all(`${LIST} WHERE s.brand_id=? AND s.starts_at>=? AND s.starts_at<? AND s.state<>'cancelled' ORDER BY s.starts_at, s.id`, ctx.brand, at(input.from), at(addDays(input.to, 1))).map((row) => {
      const { id, title, platform, handle, startsAt, minutes, state, cover } = toCard(ctx, row, [])
      return { id, title, platform, handle, startsAt, minutes, state, cover }
    }),
  }
}

/** Everything that the plan form offers. */
export function planOptions(ctx: Ctx) {
  guard(ctx, 'view', 'read')
  const accounts = ctx.db.all('SELECT id, platform, handle FROM accounts WHERE brand_id=? AND archived_at IS NULL ORDER BY sort, created_at, id', ctx.brand)
  return {
    accounts: accounts
      .filter((a) => isLivePlatform(a.platform))
      .map((a) => {
        const connection = connectionOf(ctx.db, ctx.brand, a.id)
        return { id: a.id as string, platform: a.platform as LivePlatform, handle: a.handle as string, mode: LIVE_RULES[a.platform as LivePlatform].mode, connected: connection?.state === 'ok', trouble: connection?.trouble ? troubleText(connection.trouble).text : '' }
      }),
    /** Accounts that cannot go live at all, so the form can say why they are missing. */
    without: accounts.filter((a) => !isLivePlatform(a.platform) && isPlatform(a.platform)).map((a) => PLATFORMS[a.platform as keyof typeof PLATFORMS].name),
    campaigns: ctx.db.all<{ id: string; code: string; name: string }>("SELECT id, code, name FROM campaigns WHERE brand_id=? AND archived_at IS NULL AND status<>'ended' ORDER BY status='active' DESC, seq DESC LIMIT 100", ctx.brand),
    links: ctx.db
      .all("SELECT * FROM links WHERE brand_id=? AND status='active' ORDER BY placement='live' DESC, created_at DESC LIMIT 100", ctx.brand)
      .map((l) => ({ id: l.id as string, campaignId: l.campaign_id as string, label: l.label as string, url: shortUrl(ctx.app, l) })),
    hosts: ctx.db.all<{ host: string }>("SELECT host FROM streams WHERE brand_id=? AND host<>'' GROUP BY host ORDER BY max(starts_at) DESC LIMIT 12", ctx.brand).map((h) => h.host),
  }
}

/* ---- Planning ---- */

export type PlanInput = {
  accountId: string
  title: string
  description?: string
  startsAt: number
  minutes: number
  host?: string
  campaignId?: string | null
  linkId?: string | null
  rundown?: { at: number; what: string; sku?: string }[]
  coverId?: string | null
  privacy?: LivePrivacy
  /** Only the texts. Ticking them is a separate step for a person. */
  checks?: string[]
}

const line = (value: string) => value.normalize('NFC').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()
const block = (value: string) => value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim()

function accountRow(ctx: Ctx, id: string): Row {
  const account = ctx.db.get('SELECT * FROM accounts WHERE id=? AND brand_id=? AND archived_at IS NULL', id, ctx.brand) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing')
  check(isLivePlatform(account.platform), '{platform} has no live streams for brands. Choose another account.', 400, { platform: PLATFORMS[account.platform as keyof typeof PLATFORMS]?.name ?? '' })
  return account
}

/** Checks and cleans what somebody wants to plan. Everything that is left out stays as it is. */
function cleaned(ctx: Ctx, platform: LivePlatform, input: Partial<PlanInput>, before?: Row): Columns {
  const rule = LIVE_RULES[platform]
  const out: Columns = {}
  if (input.title !== undefined) {
    const title = line(input.title)
    check(title, 'Write a title.')
    check([...title].length <= rule.title, 'A title on {platform} can have {max} characters at most.', 400, { platform: rule.name, max: rule.title })
    check(platform !== 'youtube' || !/[<>]/.test(title), 'YouTube does not accept < and > in a title.')
    out.title = title
  }
  if (input.description !== undefined) {
    const text = block(input.description)
    check([...text].length <= rule.description, 'A description on {platform} can have {max} characters at most.', 400, { platform: rule.name, max: rule.description })
    check(platform !== 'youtube' || !/[<>]/.test(text), 'YouTube does not accept < and > in a description.')
    out.description = text
  }
  if (input.startsAt !== undefined) {
    if (input.startsAt !== before?.starts_at) check(input.startsAt > ctx.now + MINUTE, 'Choose a time in the future.')
    check(input.startsAt < ctx.now + 400 * DAY, 'Choose a date within the next year.')
    out.starts_at = Math.floor(input.startsAt / MINUTE) * MINUTE
  }
  const minutes = input.minutes ?? before?.minutes ?? 60
  if (input.minutes !== undefined || !before) {
    check(Number.isInteger(minutes) && minutes >= 5 && minutes <= 720, 'A live can last from 5 minutes to 12 hours.')
    out.minutes = minutes
  }
  check(rule.longest === null || minutes <= rule.longest, 'A live on {platform} can last {max} minutes at most.', 400, { platform: rule.name, max: rule.longest ?? 0 })
  if (input.host !== undefined) out.host = cut(line(input.host), 80)
  if (input.privacy !== undefined || !before) {
    const privacy = input.privacy ?? 'public'
    check(rule.privacy.includes(privacy), 'A live on {platform} is always public.', 400, { platform: rule.name })
    out.privacy = privacy
  }
  if (input.campaignId !== undefined) {
    out.campaign_id = input.campaignId ? campaignRow(ctx, input.campaignId).id : null
  }
  if (input.linkId !== undefined) {
    if (input.linkId) check(ctx.db.get('SELECT 1 FROM links WHERE id=? AND brand_id=?', input.linkId, ctx.brand), 'This link does not belong to this brand.', 404, {}, 'missing')
    out.link_id = input.linkId || null
  }
  if (input.coverId !== undefined) {
    if (input.coverId) check(assetRow(ctx, input.coverId).kind === 'image', 'A cover must be a picture.')
    out.cover_asset_id = input.coverId || null
  }
  if (input.rundown !== undefined) {
    const items = input.rundown.map((item): RundownItem => ({ at: item.at, what: line(item.what).slice(0, 200), sku: line(item.sku ?? '').slice(0, 40) })).filter((item) => item.what)
    check(items.length <= 60, 'A rundown can have {max} steps at most.', 400, { max: 60 })
    check(items.every((item) => Number.isInteger(item.at) && item.at >= 0 && item.at < 720), 'Each step needs a minute from 0 on.')
    out.rundown = JSON.stringify(items.sort((a, b) => a.at - b.at))
  }
  if (input.checks !== undefined) {
    const texts = [...new Set(input.checks.map((text) => cut(line(text), 120)).filter(Boolean))]
    check(texts.length <= 30, 'A checklist can have {max} points at most.', 400, { max: 30 })
    // A point keeps its tick as long as its words stay the same.
    const known = listOf<CheckItem>(before?.checks)
    out.checks = JSON.stringify(texts.map((text): CheckItem => known.find((c) => c.text === text) ?? { id: newId('ck'), text, done: null }))
  }
  return out
}

export function planLive(ctx: Ctx, input: PlanInput): LiveFull {
  guard(ctx, 'create', 'live.write')
  const account = accountRow(ctx, input.accountId)
  const platform = account.platform as LivePlatform
  const columns = cleaned(ctx, platform, { ...input, checks: input.checks ?? LIVE_RULES[platform].checks })
  check(columns.starts_at !== undefined, 'Choose a day and a time.')
  const id = newId('st')
  const names = Object.keys(columns) as (keyof Columns)[]
  ctx.db.tx(() => {
    ctx.db.run(
      `INSERT INTO streams (id, brand_id, account_id, state, created_by, created_at, updated_at, ${names.join(', ')}) VALUES (?, ?, ?, 'planned', ?, ?, ?, ${names.map(() => '?').join(', ')})`,
      id, ctx.brand, account.id, JSON.stringify(stampOf(ctx.actor)), ctx.now, ctx.now, ...names.map((name) => columns[name] as any),
    )
    liveEvent(ctx, id, 'planned', '', { startsAt: columns.starts_at })
    audit(ctx, 'live.planned', { type: 'stream', id, name: String(columns.title) })
    touch(ctx, 'live')
  })
  return toFull(ctx, liveRow(ctx, id))
}

export type ChangeInput = Partial<PlanInput> & { version: number }

/**
 * Words, time and privacy of a live that exists at the platform are public there, so changing them is up to an approver. What a person
 * sends counts for both sides: it also goes out when only the platform shows something else, because somebody changed it there.
 */
export async function changeLive(ctx: Ctx, id: string, input: ChangeInput): Promise<LiveFull> {
  guard(ctx, 'create', 'live.write')
  const live = currentLive(ctx, id, input.version)
  const ex = externalOf(live)
  check(live.state !== 'cancelled', 'This live was cancelled. Plan a new one.', 409)
  const { version: _, accountId, ...rest } = input
  void _
  const over = live.state === 'ended' || !!live.ended_at
  const running = live.state === 'live' || (!!live.started_at && !over)
  let platform = live.platform as LivePlatform
  const moved: Columns = {}
  if (accountId !== undefined && accountId !== live.account_id) {
    check(live.state === 'planned' && !live.started_at && !ex.asked, 'The account cannot change any more. Cancel this live and plan a new one.', 409)
    const account = accountRow(ctx, accountId)
    platform = account.platform as LivePlatform
    moved.account_id = account.id
    // The new platform may have shorter limits, so everything is checked again.
    rest.title ??= live.title
    rest.description ??= live.description
    rest.minutes ??= live.minutes
    rest.privacy ??= LIVE_RULES[platform].privacy.includes(live.privacy) ? live.privacy : 'public'
  }
  if (over || running) {
    const fixed = (['startsAt', 'minutes', 'privacy', 'coverId'] as const).some((key) => rest[key] !== undefined && rest[key] !== { startsAt: live.starts_at, minutes: live.minutes, privacy: live.privacy, coverId: live.cover_asset_id }[key])
    check(!fixed, over ? 'This live is over, so its time and account stay as they were.' : 'This live is running, so its time and account stay as they are.', 409)
  }
  const columns = { ...cleaned(ctx, platform, rest, live), ...moved }
  const merged = { ...live, ...columns }
  const there = ['created', 'ready', 'live'].includes(live.state)
  const off = there ? differences(merged, ex.made?.shown) : {}
  const set = (name: keyof Columns, key?: keyof Shown) => name in columns && (columns[name] !== live[name] || (key !== undefined && key in off))
  const what: What = { title: set('title', 'title'), description: set('description', 'description'), time: set('starts_at', 'startsAt'), privacy: set('privacy', 'privacy'), cover: set('cover_asset_id') }
  const goes = Object.values(what).some(Boolean)
  for (const name of Object.keys(columns) as (keyof Columns)[]) if (columns[name] === live[name]) delete columns[name]
  if (!Object.keys(columns).length && !(there && goes)) return toFull(ctx, live)

  // What we asked for has to stay as it is until we know whether it arrived. Otherwise nobody finds it again.
  check(ex.asked !== 'create' || !goes, 'We are asking {platform} for this live right now. Title, description, time, privacy and cover can change again in a few minutes.', 409, { platform: LIVE_RULES[platform].name }, 'busy-here')
  let external: External | null = null
  if (there && goes) {
    check(can(ctx.actor, ctx.brand, 'approve') && ctx.actor.type === 'user', '{platform} already shows this live, so only an approver can change its title, time, privacy or cover.', 403, { platform: LIVE_RULES[platform].name }, 'no-permission')
    external = await sendChanges(ctx, live, merged, what)
  }
  ctx.db.tx(() => {
    const now = currentLive(ctx, id, input.version)
    const names = Object.keys(columns)
    if (external) columns.external = JSON.stringify({ ...externalOf(now), made: { ...externalOf(now).made, ...external.made } })
    writeLive(ctx, now, columns, true)
    if (names.includes('starts_at')) liveEvent(ctx, id, 'moved', '', { from: live.starts_at, to: columns.starts_at })
    if (names.some((name) => name !== 'starts_at')) liveEvent(ctx, id, 'changed', '', { what: names.filter((name) => name !== 'starts_at') })
    if (!names.length) liveEvent(ctx, id, 'sent-again')
    audit(ctx, !names.length ? 'live.sent-again' : names.includes('starts_at') ? 'live.moved' : 'live.changed', { type: 'stream', id, name: String(merged.title) }, '', { what: names })
    // The next look depends on the time.
    if (there) watch(ctx, liveRow(ctx, id))
  })
  return toFull(ctx, liveRow(ctx, id))
}

/** A point on the personal checklist. An assistant can write the list, but only a person knows that the host is there. */
export function tickCheck(ctx: Ctx, id: string, input: { item: string; done: boolean }): LiveFull {
  guard(ctx, 'create')
  requirePerson(ctx.actor)
  ctx.db.tx(() => {
    const live = liveRow(ctx, id)
    check(!['ended', 'cancelled'].includes(live.state), 'This live is over.', 409)
    const checks = listOf<CheckItem>(live.checks)
    const item = checks.find((c) => c.id === input.item) ?? fail(404, 'This point is not on the list any more.', {}, 'missing')
    if (!!item.done === input.done) return
    item.done = input.done ? { by: stampOf(ctx.actor), at: ctx.now } : null
    // Two people often tick at the same time, so this does not raise the version.
    writeLive(ctx, live, { checks: JSON.stringify(checks) }, false)
  })
  return toFull(ctx, liveRow(ctx, id))
}

/** Where the team is in the rundown. null: follow the clock again. */
export function setStep(ctx: Ctx, id: string, input: { step: number | null }): LiveFull {
  guard(ctx, 'create')
  requirePerson(ctx.actor)
  ctx.db.tx(() => {
    const live = liveRow(ctx, id)
    check(live.state === 'live' || (live.started_at && !live.ended_at), 'This works while the live is running.', 409)
    const count = listOf<RundownItem>(live.rundown).length
    check(input.step === null || (input.step >= 0 && input.step < count), 'This step is not in the rundown any more.', 404)
    const step = input.step === null ? null : { n: input.step, at: ctx.now, by: stampOf(ctx.actor) }
    writeLive(ctx, live, { external: JSON.stringify({ ...externalOf(live), step }) }, false)
  })
  return toFull(ctx, liveRow(ctx, id))
}

/* ---- Lives that a person runs in an app ---- */

/**
 * “We have started” and “We are done”. The dashboard writes down that a person said so. It never claims that the platform did.
 * Whoever remembers it later says when the live really ended.
 */
export function setClock(ctx: Ctx, id: string, input: { on: boolean; endedAt?: number }): LiveFull {
  guard(ctx, 'create')
  requirePerson(ctx.actor)
  ctx.db.tx(() => {
    const live = liveRow(ctx, id)
    const rule = LIVE_RULES[live.platform as LivePlatform]
    check(rule.mode === 'app', '{platform} tells us itself when the live starts and ends.', 409, { platform: rule.name })
    check(live.state === 'planned', 'This live is over.', 409)
    const external: External = { ...externalOf(live), clock: 'person' }
    if (input.on) {
      check(!live.started_at, 'The clock is running already.', 409)
      check(live.starts_at - ctx.now < 12 * HOUR, 'This live is planned for another day. Change its time first.', 409)
      writeLive(ctx, live, { started_at: ctx.now, external: JSON.stringify(external) }, true)
    } else {
      check(live.started_at, 'This live has not started yet.', 409)
      const end = input.endedAt ?? ctx.now
      check(end > live.started_at && end <= ctx.now, 'Choose a time between the start of the live and now.')
      writeLive(ctx, live, { state: 'ended', ended_at: end, external: JSON.stringify({ ...external, step: null }) }, true)
      storeResults(ctx, liveRow(ctx, id), 'person', { live_minutes: end - live.started_at }, input.endedAt === undefined ? { live_minutes: 'clock' } : {})
    }
    liveEvent(ctx, id, input.on ? 'clock-started' : 'clock-ended')
    audit(ctx, input.on ? 'live.clock-started' : 'live.clock-ended', { type: 'stream', id, name: live.title })
  })
  return toFull(ctx, liveRow(ctx, id))
}

/** Pressed too early. Only right after it, and only for a clock that a person started. */
export function resetClock(ctx: Ctx, id: string): LiveFull {
  guard(ctx, 'create')
  requirePerson(ctx.actor)
  ctx.db.tx(() => {
    const live = liveRow(ctx, id)
    const external = externalOf(live)
    check(live.state === 'planned' && live.started_at && external.clock === 'person', 'This live has not started yet.', 409)
    writeLive(ctx, live, { started_at: null, external: JSON.stringify({ ...external, clock: undefined, step: null }) }, true)
    liveEvent(ctx, id, 'clock-reset')
  })
  return toFull(ctx, liveRow(ctx, id))
}

/* ---- Cancelling ---- */

/** An app only takes back a plan. What a platform has is public, and once its time has come somebody may be on air without telling us. */
export async function cancelLive(ctx: Ctx, id: string, input: { version: number }): Promise<LiveFull> {
  guard(ctx, 'create', 'live.write')
  const live = currentLive(ctx, id, input.version)
  check(live.state !== 'live' && !(live.started_at && !live.ended_at), 'This live is running. End it instead.', 409)
  check(['planned', 'created', 'ready', 'failed'].includes(live.state), 'This live is over.', 409)
  if (atPlatform(live) || live.state !== 'planned' || live.starts_at <= ctx.now) requirePerson(ctx.actor)
  if (atPlatform(live)) {
    guard(ctx, 'approve')
    await removeAtPlatform(ctx, live)
  }
  ctx.db.tx(() => {
    const now = liveRow(ctx, id)
    check(['planned', 'created', 'ready', 'failed'].includes(now.state), STALE, 409, {}, 'stale')
    writeLive(ctx, now, { state: 'cancelled', trouble: '', ingest: null, external: JSON.stringify({ ...externalOf(now), asked: '', signal: null, health: null }) }, true)
    ctx.app.jobs.remove('live:' + id)
    liveEvent(ctx, id, 'cancelled')
    audit(ctx, 'live.cancelled', { type: 'stream', id, name: live.title })
  })
  return toFull(ctx, liveRow(ctx, id))
}

/* ---- Results by hand ---- */

export type ResultInput = {
  values?: Partial<Record<ResultKey, number | null>>
  notes?: string
  /** The answer to “Did the live take place?”, for a live that nobody saw on air. */
  tookPlace?: boolean
}
export function saveResults(ctx: Ctx, id: string, input: ResultInput): LiveFull {
  guard(ctx, 'create', 'live.write')
  ctx.db.tx(() => {
    const live = liveRow(ctx, id)
    if (live.state !== 'ended') {
      check(live.state !== 'live', 'This live is on air right now. End it first.', 409)
      check(live.state !== 'cancelled' && !live.started_at && live.starts_at < ctx.now, 'Results come after the live.', 409)
      // Whoever has the numbers was there, so they say as much as the answer itself. A note does not, and no app can know it.
      const yes = ctx.actor.type === 'user' && (input.tookPlace === true || Object.values(input.values ?? {}).some((value) => value != null))
      check(yes, 'Nobody has said yet whether this live took place. A person answers that on its page, then the results can be written down.', 409)
      writeLive(ctx, live, { state: 'ended', trouble: '', ingest: null, external: JSON.stringify({ ...externalOf(live), asked: '', signal: null, health: null, clock: 'person', rough: true }) }, true)
      ctx.app.jobs.remove('live:' + id)
      liveEvent(ctx, id, 'took-place')
    }
    if (input.values) {
      for (const [key, value] of Object.entries(input.values)) check(RESULT_KEYS.includes(key as ResultKey) && (value === null || (Number.isInteger(value) && value! >= 0 && value! <= 1e12)), 'Write each result as a number.')
      const kept = storeResults(ctx, liveRow(ctx, id), isAgent(ctx.actor) ? 'assistant' : 'person', input.values)
      check(!kept.length || kept.length < Object.keys(input.values).length || input.notes !== undefined, '{platform} or a person has already given these results, so they stay.', 409, { platform: LIVE_RULES[live.platform as LivePlatform].name }, 'reported')
    }
    if (input.notes !== undefined) writeLive(ctx, liveRow(ctx, id), { notes: cut(block(input.notes), 4000) }, false)
    writeLive(ctx, liveRow(ctx, id), {}, true)
    liveEvent(ctx, id, 'results')
    audit(ctx, 'live.results', { type: 'stream', id, name: live.title })
  })
  return toFull(ctx, liveRow(ctx, id))
}

/* ---- What needs a person ---- */

export function liveAttention(ctx: Ctx) {
  const out: import('../../../shared/types.ts').Attention[] = []
  // What exists at a platform can go wrong there days before the live.
  const open = ctx.db.all(`${LIST} WHERE s.brand_id=? AND s.state NOT IN ('ended','cancelled') AND (s.starts_at < ? OR s.state<>'planned') AND s.starts_at > ? ORDER BY s.starts_at LIMIT 40`, ctx.brand, ctx.now + DAY, ctx.now - 30 * DAY)
  for (const row of open) {
    const live = toFull(ctx, row)
    const phase = phaseOf(live, ctx.now)
    const to = '/live/' + live.id
    const vars = { title: live.title, platform: live.platformName, open: live.ready.all - live.ready.done }
    const level = live.startsAt - ctx.now < 2 * HOUR ? 'red' : 'amber'
    if (live.differs) out.push({ key: 'live-differs:' + live.id, level, title: '{platform} shows “{title}” in another way than the plan', vars, note: 'Somebody changed it at {platform}. Take that over, or send ours again.', to, action: 'Open', at: live.startsAt, need: 'approve' })
    if (phase === 'live' || phase === 'running') out.push({ key: 'live-now:' + live.id, level: live.problem ? 'red' : 'info', title: '“{title}” is live now on {platform}', vars, to, action: 'Open', at: live.startedAt ?? live.startsAt })
    else if (live.problem && ['look', 'studio', 'create'].includes(live.problem.fix) && phase !== 'over') out.push({ key: 'live-trouble:' + live.id, level: 'red', title: '“{title}” has a problem at {platform}', vars, note: live.problem.text, to, action: 'Open', at: live.startsAt, need: 'create' })
    else if (phase === 'over') out.push({ key: 'live-over:' + live.id, level: 'amber', title: 'Did “{title}” take place?', vars, to, action: 'Open', at: live.startsAt, need: 'create' })
    else if (phase === 'overtime') out.push({ key: 'live-overtime:' + live.id, level: 'amber', title: 'Is “{title}” still running on {platform}?', vars, note: 'The planned time is over. If it has ended, say when.', to, action: 'Open', at: live.startedAt ?? live.startsAt, need: 'create' })
    else if (phase === 'ready' && live.startsAt <= ctx.now) out.push({ key: 'live-waiting:' + live.id, level: 'red', title: 'The picture of “{title}” arrives, but it is not on air', vars, to, action: 'Open', at: live.startsAt, need: 'approve' })
    else if (live.startsAt > ctx.now && live.startsAt < ctx.now + DAY && (vars.open > (live.mode === 'api' && !live.signal && live.state !== 'planned' ? 1 : 0) || (live.mode === 'api' && live.state === 'planned')))
      out.push({ key: 'live-soon:' + live.id, level, title: '“{title}” starts {when} and is not ready', vars, note: nextStep(live, ctx.now).text, to, action: 'Open', at: live.startsAt, need: 'create' })
  }
  const ended = ctx.db.all(`${LIST} WHERE s.brand_id=? AND s.state='ended' AND s.starts_at > ? ORDER BY s.starts_at DESC LIMIT 20`, ctx.brand, ctx.now - 21 * DAY)
  for (const row of ended.filter((one) => !hasResults(json<LiveResults>(one.results, {}))).slice(0, 5))
    out.push({ key: 'live-results:' + row.id, level: 'info', title: 'Write down the results of “{title}”', vars: { title: row.title }, to: '/live/' + row.id, action: 'Open', at: row.starts_at, need: 'create' })
  for (const row of ctx.db.all("SELECT * FROM connections WHERE brand_id=? AND removed_at IS NULL AND state='trouble' AND json_extract(info, '$.use')='live'", ctx.brand)) {
    const account = json<{ accountId?: string }>(row.info, {}).accountId
    const needed = !!ctx.db.get("SELECT 1 FROM streams WHERE brand_id=? AND account_id=? AND state IN ('planned','created','ready','live') AND starts_at BETWEEN ? AND ?", ctx.brand, account ?? '', ctx.now - DAY, ctx.now + 7 * DAY)
    out.push({ key: 'live-connection:' + row.id, level: needed ? 'red' : 'amber', title: '{platform} is not connected for live streams any more', vars: { platform: LIVE_RULES[row.provider as LivePlatform].name }, note: troubleText(row.trouble).text, to: '/live?setup=' + row.provider, action: 'Connect', need: 'manage' })
  }
  return out
}
