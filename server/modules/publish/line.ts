import type { App } from '../../core/app.ts'
import { touch } from '../../core/ctx.ts'
import { fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { unseal } from '../../core/seal.ts'
import { BRAND_IDS, type BrandId } from '../../../shared/brands.ts'
import type { Channel, DeliveryCode } from '../../../shared/publish.ts'
import { HOUR, MINUTE } from '../../../shared/time.ts'
import { Refusal, Silence, readChannels, type Budget, type Line } from './buffer.ts'

/** What we know about a Buffer key, without the key. Kept in connections.info. */
export type Info = {
  account?: { id: string; name: string }
  organizations?: { id: string; name: string; room: number | null }[]
  channels?: Channel[]
  /** When the channels were read. */
  readAt?: number
  /** When the whole key was read: who it belongs to and the channels of every organization. */
  wholeAt?: number
  /** The day on which the key stops working. Buffer does not tell us, so a person enters it. */
  expiresOn?: string | null
  /** Nothing is asked before this moment. */
  rest?: number
  why?: string
  misses?: number
  budget?: Budget
}
export const infoOf = (row: Row): Info => json<Info>(row.info, {})
export const purpose = (id: string) => 'buffer:' + id
export const brandsOf = (row: Row): BrandId[] => (row.brand_id ? [row.brand_id] : BRAND_IDS)

export function saveInfo(app: App, id: string, values: Partial<Info>, columns: Row = {}) {
  app.db.tx(() => {
    const row = app.db.get('SELECT * FROM connections WHERE id=?', id)
    if (!row) return
    const names = Object.keys(columns)
    app.db.run(`UPDATE connections SET info=?${names.map((n) => `, ${n}=?`).join('')} WHERE id=?`, JSON.stringify({ ...infoOf(row), ...values }), ...names.map((n) => columns[n]), id)
    if (names.some((n) => n !== 'checked_at' && columns[n] !== row[n])) for (const brand of brandsOf(row)) touch({ db: app.db, brand }, 'accounts')
  })
}

const heard = new Map<string, Budget>()

/** A key that is ready to use. Its limits are remembered, so the rest of the app can see when they run low. */
export function lineFor(app: App, id: string): Line & { answered: boolean } {
  const row = app.db.get('SELECT * FROM connections WHERE id=? AND removed_at IS NULL', id)
  if (!row?.secret) throw new Refusal('key')
  let key: string
  try {
    key = unseal(app.config.key, row.secret, purpose(id))
  } catch {
    throw new Refusal('key')
  }
  const line = {
    config: app.config,
    key,
    now: () => app.now(),
    answered: false,
    heard(budget: Budget) {
      line.answered = true
      if (budget.length) heard.set(id, budget)
    },
  }
  return line
}

export const restOf = (row: Row) => ({ until: infoOf(row).rest ?? 0, why: infoOf(row).why ?? '' })

/** Something went wrong with the connection itself. Waits longer each time, and says so when a person has to do something. */
export function stumble(app: App, id: string, error: Refusal | Silence): DeliveryCode {
  const row = app.db.get('SELECT * FROM connections WHERE id=?', id)
  if (!row) return 'key'
  const info = infoOf(row)
  const now = app.now()
  const misses = (info.misses ?? 0) + 1
  const checked = { checked_at: now }
  if (error instanceof Silence) {
    // One lost answer says little, and somebody may be waiting for the news. After that the breaks grow: 1, 2, 4 minutes and so on.
    const rest = misses === 1 ? 10_000 : Math.min(30, 2 ** (misses - 2)) * MINUTE
    saveInfo(app, id, { misses, why: 'silent', rest: now + rest }, { ...checked, ...(misses > 2 ? { state: 'trouble', trouble: 'silent' } : {}) })
    return 'silent'
  }
  if (error.why === 'busy') {
    // Buffer says how long. When it keeps saying it, we wait twice as long as asked.
    const wait = (error.wait ?? MINUTE) * (info.why === 'busy' ? Math.min(8, 2 ** ((info.misses ?? 1) - 1)) : 1)
    saveInfo(app, id, { misses: info.why === 'busy' ? misses : 1, why: 'busy', rest: now + wait }, { ...checked, ...(wait > 15 * MINUTE || misses > 2 ? { state: 'trouble', trouble: 'busy' } : {}) })
    return 'busy'
  }
  const trouble = error.why === 'key' ? 'key' : error.why === 'bug' ? 'bug' : 'rights'
  saveInfo(app, id, { misses, why: trouble, rest: now + 6 * HOUR }, { ...checked, state: 'trouble', trouble })
  return trouble
}

/** Buffer answered. */
export function calm(app: App, id: string) {
  const row = app.db.get('SELECT * FROM connections WHERE id=?', id)
  if (!row) return
  const info = infoOf(row)
  const now = app.now()
  if (row.state === 'ok' && !info.rest && !info.misses && now - (row.checked_at ?? 0) < MINUTE) return
  saveInfo(app, id, { rest: 0, why: '', misses: 0, budget: heard.get(id) ?? info.budget }, { state: 'ok', trouble: '', checked_at: now })
}

/** A person wants something now. Our own patience ends, but not the wait that Buffer asked for. */
export function clearRest(app: App, id: string) {
  const row = app.db.get('SELECT * FROM connections WHERE id=?', id)
  if (row && infoOf(row).why === 'silent') saveInfo(app, id, { rest: 0 })
}

/** The state of the channels came along with an answer. */
export function learn(app: App, id: string, organizationId: string, channels: Channel[]) {
  app.db.tx(() => {
    const row = app.db.get('SELECT * FROM connections WHERE id=?', id)
    if (!row) return
    const others = (infoOf(row).channels ?? []).filter((c) => c.organizationId !== organizationId)
    saveInfo(app, id, { channels: [...others, ...channels], readAt: app.now() })
    for (const account of app.db.all('SELECT id, brand_id, external_id, external FROM accounts WHERE connection_id=? AND external_id IS NOT NULL', id)) {
      const before = json<Channel | null>(account.external, null)
      if (before?.organizationId !== organizationId) continue
      const now = channels.find((c) => c.id === account.external_id) ?? { ...before, disconnected: true }
      if (JSON.stringify(now) === JSON.stringify(before)) continue
      app.db.run('UPDATE accounts SET external=? WHERE id=?', JSON.stringify(now), account.id)
      touch({ db: app.db, brand: account.brand_id }, 'accounts', 'posts')
      // The account is back, so what waited for it goes on at once.
      if (blockOf(before) && !blockOf(now) && app.db.run("UPDATE deliveries SET next_at=? WHERE state='waiting' AND code IN ('page','plan') AND account_id=?", app.now(), account.id)) app.jobs.add('publish', 'publish', app.now())
    }
  })
}

/** Bad news about a channel. It keeps posts here until somebody solves it at Buffer. */
export const blockOf = (channel: Partial<Channel> | null): 'page' | 'plan' | '' => (channel?.disconnected ? 'page' : channel?.locked ? 'plan' : '')

/**
 * Somebody wants to send now, and the last thing we heard about the account was bad news. It may be solved by now, so Buffer is asked
 * before anybody reads a refusal. Without an answer the old news stays.
 */
export async function lookAgain(app: App, accountIds: string[]) {
  const asked = new Set<string>()
  for (const accountId of new Set(accountIds)) {
    const account = app.db.get('SELECT connection_id, external FROM accounts WHERE id=? AND connection_id IS NOT NULL AND archived_at IS NULL', accountId)
    const channel = json<Channel | null>(account?.external, null)
    // One answer holds every channel of an organization.
    const place = `${account?.connection_id} ${channel?.organizationId}`
    if (!account || !channel || !blockOf(channel) || asked.has(place)) continue
    asked.add(place)
    clearRest(app, account.connection_id)
    const row = app.db.get('SELECT * FROM connections WHERE id=? AND removed_at IS NULL', account.connection_id)
    if (!row || restOf(row).until > app.now()) continue
    try {
      learn(app, row.id, channel.organizationId, await readChannels(lineFor(app, row.id), channel.organizationId))
    } catch (error) {
      if (!(error instanceof Refusal || error instanceof Silence)) throw error
      stumble(app, row.id, error)
    }
  }
}

/** One sentence for a person who is setting something up. */
export function explainSetup(error: unknown): never {
  if (error instanceof Silence) fail(503, 'Buffer did not answer. Try again in a minute.', {}, 'silent')
  if (error instanceof Refusal) {
    if (error.why === 'key') fail(422, 'Buffer does not accept this key. Copy it again, or make a new one.', {}, 'key')
    if (error.why === 'busy') fail(503, 'Buffer asked us to wait {minutes} min. Try again after that.', { minutes: Math.ceil((error.wait ?? MINUTE) / MINUTE) }, 'busy')
    if (error.why === 'rights' || error.why === 'gone') fail(422, 'This key may not read the Buffer account. Make a new key with every permission.', {}, 'rights')
    fail(502, 'Buffer did not understand the request. Tell the person who looks after this dashboard.', {}, 'bug')
  }
  throw error
}
