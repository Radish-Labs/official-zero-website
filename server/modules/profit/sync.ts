import type { App } from '../../core/app.ts'
import type { Db } from '../../core/db.ts'
import { json } from '../../core/db.ts'
import { touch } from '../../core/ctx.ts'
import { digestOf } from '../../core/ids.ts'
import { BRAND_IDS } from '../../../shared/brands.ts'
import { cutTo, pairOf } from '../../../shared/analytics.ts'
import type { Fresh, Span } from '../../../shared/profit.ts'
import { DAY, HOUR, MINUTE, addDays, addMonths, dayOf, monthOf, type Day } from '../../../shared/time.ts'
import { creditOf, tagOf, campaignCode, type Known } from './attribution.ts'
import { ExecutiveProblem, linkOf, readCompany, readOrders, readRefunds, readSales, readSpend, readStatus, sendCampaigns, type FeedCommitted, type FeedGap, type FeedOrder, type FeedRefund, type FeedSale, type FeedSpend } from './executive.ts'

/**
 * Keeps a copy of Executive's records. Nothing is added up over time: each run reads a whole period again and replaces what it covers,
 * because refunds, corrected costs, voids and new categories change the past. A part that fails keeps its old copy and says so.
 */
export const EVERY = 15 * MINUTE
export const WINDOW = 90
/** Once a day the run goes further back, so that late changes and comparisons are right too. */
export const FAR = 400
export const STALE = 6 * HOUR

export const PART_IDS = ['orders', 'refunds', 'sales', 'spend', 'company'] as const
export type PartId = (typeof PART_IDS)[number]
/** Sales without their costs look brilliant and costs without their sales look like a disaster, so these four only count together. */
export const TOGETHER = ['orders', 'refunds', 'sales', 'spend'] as const satisfies readonly PartId[]
export type Outcome = { state: 'ok' | 'part' | 'failed'; note: string; changed: boolean; parts: Partial<Record<PartId | 'status', { ok: boolean; count: number; note: string }>> }

const running = new WeakMap<App, Promise<Outcome>>()
export const isRunning = (app: App) => running.has(app)

/** Two callers share one run. */
export function syncExecutive(app: App, options: { far?: boolean } = {}): Promise<Outcome> {
  const now = running.get(app)
  if (now) return now
  const run = work(app, options).finally(() => running.delete(app))
  running.set(app, run)
  return run
}

async function work(app: App, { far }: { far?: boolean }): Promise<Outcome> {
  const link = linkOf(app)
  const outcome: Outcome = { state: 'failed', note: 'Executive is not connected yet.', changed: false, parts: {} }
  if (!link) return outcome
  const { db } = app
  const started = app.now()
  db.run("INSERT INTO sync_runs (source, scope, started_at, state) VALUES ('executive', '', ?, 'running')", started)
  const id = db.get<{ id: number }>('SELECT last_insert_rowid() AS id')!.id
  const today = dayOf(started)
  const lastFar = Number(setting(db, 'executive.far') ?? 0)
  const wide = far ?? started - lastFar > DAY
  const windows = slices(today, wide ? FAR : WINDOW)
  let problem = ''
  const done = (part: PartId | 'status', count: number) => {
    const before = outcome.parts[part]
    outcome.parts[part] = { ok: before?.ok ?? true, count: (before?.count ?? 0) + count, note: before?.note ?? '' }
  }
  const failed = (part: PartId | 'status', error: unknown) => {
    const note = error instanceof ExecutiveProblem ? error.message : 'Executive sent something that could not be read.'
    if (!(error instanceof ExecutiveProblem)) app.log('error', `executive ${part}`, error)
    outcome.parts[part] = { ok: false, count: outcome.parts[part]?.count ?? 0, note }
    problem ||= note
    return error instanceof ExecutiveProblem && error.stop
  }

  let stop = false
  try {
    const status = await readStatus(link)
    const seen = app.now()
    db.tx(() => {
      const rows = status.gaps.map((g) => ({ id: g.id, brand_id: g.brand, source: g.source, month: g.month, note: g.note }))
      if (!same(db.all('SELECT id, brand_id, source, month, note FROM ex_gaps ORDER BY id'), rows, 'id')) {
        outcome.changed = true
        db.run('DELETE FROM ex_gaps')
        for (const g of rows) db.run('INSERT OR REPLACE INTO ex_gaps (id, brand_id, source, month, note, seen_at) VALUES (?, ?, ?, ?, ?, ?)', g.id, g.brand_id, g.source, g.month, g.note, seen)
      }
      const start = salesStart(status.gaps)
      if (start) setSetting(db, 'executive.sales_from', start, seen)
    })
    done('status', status.gaps.length)
  } catch (error) {
    stop = failed('status', error)
  }
  // Newest first, so that a run that is cut off has at least refreshed what people look at.
  for (const [n, span] of windows.entries()) {
    if (stop) break
    const from = monthOf(span.from)
    const to = monthOf(span.to)
    const steps: [PartId, () => Promise<() => number>][] = [
      ['orders', async () => { const rows = await readOrders(link, span.from, span.to); return () => storeOrders(app, span, rows, outcome) }],
      ['refunds', async () => { const rows = await readRefunds(link, span.from, span.to); return () => storeRefunds(app, span, rows, outcome) }],
      ['sales', async () => { const rows = await readSales(link, span.from, span.to); return () => storeSales(app, span, rows, outcome) }],
      ['spend', async () => { const rows = await readSpend(link, from, to); return () => storeSpend(app, { from, to }, rows.spend, n === 0 ? rows.committed : null, outcome) }],
      ['company', async () => {
        const rows = await readCompany(link, from, to)
        return () => {
          const seen = app.now()
          for (const m of rows) {
            const data = JSON.stringify(m.data)
            const old = db.get('SELECT data, complete, why FROM ex_months WHERE month=?', m.month)
            if (old?.data !== data || old?.complete !== Number(m.complete) || old?.why !== m.why) outcome.changed = true
            db.run('INSERT INTO ex_months (month, data, net_profit, complete, why, seen_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (month) DO UPDATE SET data=excluded.data, net_profit=excluded.net_profit, complete=excluded.complete, why=excluded.why, seen_at=excluded.seen_at', m.month, data, m.netProfit, m.complete ? 1 : 0, m.why, seen)
          }
          return rows.length
        }
      }],
    ]
    for (const [part, read] of steps) {
      if (stop) break
      // After one failure this part keeps the rest of its old copy. The next run tries again.
      if (outcome.parts[part]?.ok === false) continue
      try {
        const store = await read()
        const count = db.tx(() => {
          const stored = store()
          cover(db, part, span.from, started)
          return stored
        })
        done(part, count)
      } catch (error) {
        stop = failed(part, error)
      }
    }
  }
  const moved = db.tx(() => creditOrders(db) + matchAllocations(db))
  if (moved) outcome.changed = true
  const results = PART_IDS.map((part) => outcome.parts[part])
  const good = results.filter((r) => r?.ok).length
  outcome.state = good === PART_IDS.length && outcome.parts.status?.ok ? 'ok' : good ? 'part' : 'failed'
  outcome.note = outcome.state === 'ok' ? '' : problem
  if (wide && outcome.state === 'ok') setSetting(db, 'executive.far', String(started), started)
  const ended = app.now()
  db.tx(() => {
    db.run('UPDATE sync_runs SET ended_at=?, state=?, note=?, counts=? WHERE id=?', ended, outcome.state, outcome.note, JSON.stringify(outcome.parts), id)
    // A run that was cut off by the host never ends. It must not look as if it still works.
    db.run("UPDATE sync_runs SET state='failed', ended_at=started_at WHERE source='executive' AND state='running' AND id<>? AND started_at < ?", id, ended - 10 * MINUTE)
    db.run("DELETE FROM sync_runs WHERE source='executive' AND started_at < ?", ended - 30 * DAY)
    // The time of the last refresh is on every page, so every brand hears about each run.
    for (const brand of BRAND_IDS) touch({ db, brand }, 'profit')
  })
  return outcome
}

/** Whole windows of at most 90 days, the newest first. */
export function slices(today: Day, days: number): { from: Day; to: Day }[] {
  const out: { from: Day; to: Day }[] = []
  const end = addDays(today, -days + 1)
  for (let to = today; to >= end; ) {
    const from = addDays(to, -WINDOW + 1) < end ? end : addDays(to, -WINDOW + 1)
    out.push({ from, to })
    to = addDays(from, -1)
  }
  return out
}

/* ---- Storing one part of one window ---- */

function same(old: unknown[], next: object[], by: string): boolean {
  const order = (rows: object[]) => [...rows].sort((a: any, b: any) => (a[by] < b[by] ? -1 : a[by] > b[by] ? 1 : 0))
  return old.length === next.length && digestOf(order(old as object[])) === digestOf(order(next))
}

function storeOrders(app: App, span: { from: Day; to: Day }, orders: FeedOrder[], outcome: Outcome): number {
  const { db } = app
  const now = app.now()
  const old = new Map(db.all('SELECT order_id, digest, gone_at FROM ex_orders WHERE day >= ? AND day <= ?', span.from, span.to).map((r) => [r.order_id as string, r]))
  for (const o of orders) {
    const digest = digestOf(o)
    const before = old.get(o.id) ?? db.get('SELECT order_id, digest, gone_at FROM ex_orders WHERE order_id=?', o.id)
    old.delete(o.id)
    if (before?.digest === digest && before?.gone_at == null) {
      db.run('UPDATE ex_orders SET seen_at=? WHERE order_id=?', now, o.id)
      continue
    }
    outcome.changed = true
    db.run(
      `INSERT INTO ex_orders (order_id, platform, created_at, paid_at, day, net, customer, matched_by, affiliate, link_code, campaign_ref, touched_at, first_link, landing, referrer, returned_units, digest, seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (order_id) DO UPDATE SET platform=excluded.platform, created_at=excluded.created_at, paid_at=excluded.paid_at, day=excluded.day, net=excluded.net, customer=excluded.customer, matched_by=excluded.matched_by,
         affiliate=excluded.affiliate, link_code=excluded.link_code, campaign_ref=excluded.campaign_ref, touched_at=excluded.touched_at, first_link=excluded.first_link, landing=excluded.landing, referrer=excluded.referrer,
         returned_units=excluded.returned_units, digest=excluded.digest, seen_at=excluded.seen_at, gone_at=NULL`,
      o.id, o.platform, o.createdAt, o.paidAt, dayOf(o.paidAt), o.net, o.customer, o.matchedBy, o.affiliate ? 1 : 0, o.link, o.campaign, o.clickedAt, o.firstLink, o.landing, o.referrer, o.returned, digest, now,
    )
    db.run('DELETE FROM ex_lines WHERE order_id=?', o.id)
    o.lines.forEach((l, i) => db.run('INSERT INTO ex_lines (order_id, line, brand_id, sku, name, quantity, net, cost, packing, variable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', o.id, i, l.brand, l.sku, l.name, l.quantity, l.net, l.cost, l.packing, l.variable))
  }
  // The window was read completely, so an order that is not in it does not exist any more.
  for (const [id, row] of old) {
    if (row.gone_at != null) continue
    outcome.changed = true
    db.run('UPDATE ex_orders SET gone_at=? WHERE order_id=?', now, id)
  }
  return orders.length
}

function storeRefunds(app: App, span: { from: Day; to: Day }, refunds: FeedRefund[], outcome: Outcome): number {
  const { db } = app
  const rows = refunds.map((r) => ({ id: r.id, order_id: r.orderId, brand_id: r.brand, day: r.day, amount: r.amount, label: r.label }))
  if (same(db.all('SELECT id, order_id, brand_id, day, amount, label FROM ex_refunds WHERE day >= ? AND day <= ?', span.from, span.to), rows, 'id')) return rows.length
  outcome.changed = true
  db.run('DELETE FROM ex_refunds WHERE day >= ? AND day <= ?', span.from, span.to)
  for (const r of rows) db.run('INSERT OR REPLACE INTO ex_refunds (id, order_id, brand_id, day, amount, label, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)', r.id, r.order_id, r.brand_id, r.day, r.amount, r.label, app.now())
  return rows.length
}

function storeSales(app: App, span: { from: Day; to: Day }, sales: FeedSale[], outcome: Outcome): number {
  const { db } = app
  const rows = sales.map((s) => ({ day: s.day, brand_id: s.brand, channel: s.channel, orders: s.orders, units: s.units, net: s.net, cost: s.cost, packing: s.packing, variable: s.variable, units_without_cost: s.unitsWithoutCost }))
  // Two rows for one day, brand and channel would hide each other. Adding them keeps every rupiah.
  const merged = new Map<string, (typeof rows)[number]>()
  for (const r of rows) {
    const id = `${r.day}|${r.brand_id}|${r.channel}`
    const had = merged.get(id)
    if (!had) merged.set(id, { ...r })
    else {
      had.orders = had.orders === null || r.orders === null ? null : had.orders + r.orders
      had.units_without_cost += r.units_without_cost + (r.cost === null && had.cost !== null ? r.units : 0) + (had.cost === null && r.cost !== null ? had.units : 0)
      had.units += r.units
      had.net += r.net
      for (const f of ['cost', 'packing', 'variable'] as const) had[f] = had[f] === null ? r[f] : had[f]! + (r[f] ?? 0)
    }
  }
  const next = [...merged.values()]
  const list = (items: any[]) => items.map((r) => ({ ...r, id: `${r.day}|${r.brand_id}|${r.channel}` }))
  if (same(list(db.all('SELECT day, brand_id, channel, orders, units, net, cost, packing, variable, units_without_cost FROM ex_sales WHERE day >= ? AND day <= ?', span.from, span.to)), list(next), 'id')) return next.length
  outcome.changed = true
  db.run('DELETE FROM ex_sales WHERE day >= ? AND day <= ?', span.from, span.to)
  for (const r of next) db.run('INSERT INTO ex_sales (day, brand_id, channel, orders, units, net, cost, packing, variable, units_without_cost, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', r.day, r.brand_id, r.channel, r.orders, r.units, r.net, r.cost, r.packing, r.variable, r.units_without_cost, app.now())
  return next.length
}

/**
 * Accounting can count an invoice in another month than the one in which it was paid. Then it counts here on the nearest day of that
 * month, so that a whole month always shows the same costs as Profit and Loss.
 */
export const countsOn = (day: Day, month: string): Day => (monthOf(day) === month ? day : day < month ? `${month}-01` : addDays(addMonths(`${month}-01`, 1), -1))

function storeSpend(app: App, months: { from: string; to: string }, spend: FeedSpend[], committed: FeedCommitted[] | null, outcome: Outcome): number {
  const { db } = app
  const now = app.now()
  const old = new Map(db.all('SELECT id, digest, gone_at FROM ex_spend WHERE month >= ? AND month <= ?', months.from, months.to).map((r) => [r.id as string, r]))
  for (const s of spend) {
    const digest = digestOf(s)
    const before = old.get(s.id) ?? db.get('SELECT id, digest, gone_at FROM ex_spend WHERE id=?', s.id)
    old.delete(s.id)
    if (before?.digest === digest && before?.gone_at == null) {
      db.run('UPDATE ex_spend SET seen_at=? WHERE id=?', now, s.id)
      continue
    }
    outcome.changed = true
    db.run(
      `INSERT INTO ex_spend (id, brand_id, day, month, counts_on, kind, channel, label, amount, counted, why, state, source, no_campaign, digest, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET brand_id=excluded.brand_id, day=excluded.day, month=excluded.month, counts_on=excluded.counts_on, kind=excluded.kind, channel=excluded.channel, label=excluded.label, amount=excluded.amount,
         counted=excluded.counted, why=excluded.why, state=excluded.state, source=excluded.source, no_campaign=excluded.no_campaign, digest=excluded.digest, seen_at=excluded.seen_at, gone_at=NULL`,
      s.id, s.brand, s.day, s.month, countsOn(s.day, s.month), s.kind, s.channel, s.label, s.amount, s.counted ? 1 : 0, s.why, s.state, s.source, s.noCampaign ? 1 : 0, digest, now,
    )
    db.run('DELETE FROM ex_allocations WHERE spend_id=?', s.id)
    for (const a of s.allocations) db.run('INSERT INTO ex_allocations (spend_id, campaign_code, brand_id, amount) VALUES (?, ?, ?, ?)', s.id, a.campaign, a.brand, a.amount)
  }
  for (const [id, row] of old) {
    if (row.gone_at != null) continue
    outcome.changed = true
    db.run('UPDATE ex_spend SET gone_at=? WHERE id=?', now, id)
  }
  if (committed) {
    const rows = committed.map((c) => ({ id: c.id, brand_id: c.brand, label: c.label, amount: c.amount, due: c.due, allocations: JSON.stringify(c.allocations) }))
    if (!same(db.all('SELECT id, brand_id, label, amount, due, allocations FROM ex_committed'), rows, 'id')) {
      outcome.changed = true
      db.run('DELETE FROM ex_committed')
      for (const c of rows) db.run('INSERT OR REPLACE INTO ex_committed (id, brand_id, label, amount, due, allocations, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)', c.id, c.brand_id, c.label, c.amount, c.due, c.allocations, now)
    }
  }
  return spend.length
}

/* ---- Credit ---- */

export function knownOf(db: Db): Known {
  const tags = new Map<string, string | null>()
  const links = new Map<string, Known['links'] extends Map<string, infer V> ? V : never>()
  for (const l of db.all('SELECT id, code, campaign_id, brand_id, utm_campaign FROM links')) {
    links.set(l.code, { id: l.id, campaignId: l.campaign_id, brand: l.brand_id })
    const tag = tagOf(l.utm_campaign)
    if (tag) tags.set(tag, tags.has(tag) && tags.get(tag) !== l.campaign_id ? null : l.campaign_id)
  }
  return {
    links,
    tags,
    campaigns: new Map(db.all('SELECT id, code, brand_id FROM campaigns').map((c) => [campaignCode(c.code), { id: c.id, brand: c.brand_id }])),
    // Each team decides for its own products, and one of them can give the order to a campaign. The first one keeps it.
    decisions: new Map(db.all('SELECT order_id, campaign_id FROM order_credits WHERE campaign_id IS NOT NULL ORDER BY at DESC').map((d) => [d.order_id, { campaignId: d.campaign_id }])),
  }
}

/** Works out the credit again for all orders, or for one. Returns how many changed. */
export function creditOrders(db: Db, orderId?: string): number {
  const known = knownOf(db)
  let changed = 0
  const rows = db.all(`SELECT order_id, created_at, link_code, campaign_ref, touched_at, campaign_id, link_id, credit, credit_note FROM ex_orders${orderId ? ' WHERE order_id=?' : ''}`, ...(orderId ? [orderId] : []))
  for (const o of rows) {
    const v = creditOf({ orderId: o.order_id, orderedAt: o.created_at, link: o.link_code, campaign: o.campaign_ref, clickedAt: o.touched_at }, known)
    if (v.campaignId === o.campaign_id && v.linkId === o.link_id && v.credit === o.credit && v.reason === o.credit_note) continue
    changed++
    db.run('UPDATE ex_orders SET campaign_id=?, link_id=?, credit=?, credit_note=? WHERE order_id=?', v.campaignId, v.linkId, v.credit, v.reason, o.order_id)
  }
  return changed
}

/** Executive names campaigns by their code. */
export function matchAllocations(db: Db): number {
  return db.run(
    `UPDATE ex_allocations SET campaign_id = (SELECT c.id FROM campaigns c WHERE c.code = ex_allocations.campaign_code)
     WHERE campaign_id IS NOT (SELECT c.id FROM campaigns c WHERE c.code = ex_allocations.campaign_code)`,
  )
}

/* ---- What was read, and when ---- */

const setting = (db: Db, name: string) => db.get<{ value: string }>("SELECT value FROM settings WHERE brand_id='' AND name=?", name)?.value ?? null
const setSetting = (db: Db, name: string, value: string, now: number) =>
  db.run("INSERT INTO settings (brand_id, name, value, updated_at) VALUES ('', ?, ?, ?) ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at", name, value, now)

/** From which day on a part was read, and in which run. All parts of one run have the same moment, so a part that is behind is easy to see. */
type Coverage = Partial<Record<PartId, { from: Day; at: number }>>
export const coverage = (db: Db) => json<Coverage>(setting(db, 'executive.coverage'), {})
function cover(db: Db, part: PartId, from: Day, started: number) {
  const all = coverage(db)
  const before = all[part]
  // After a long break there are days in between that nobody read, so the old days do not count any more until they are read again.
  const joined = before && dayOf(before.at) >= from
  all[part] = { from: joined && before.from < from ? before.from : from, at: started }
  setSetting(db, 'executive.coverage', JSON.stringify(all), started)
}
/**
 * Older sales in Executive are totals that somebody typed in, and the sales per day do not have them. A gap names the first day after
 * that. The day is remembered, because Executive stops mentioning it once those months are a year old.
 */
export function salesStart(gaps: Pick<FeedGap, 'id' | 'month' | 'note'>[]): Day | null {
  const gap = gaps.find((g) => g.id === 'sales-history')
  if (!gap) return null
  const said = Date.parse(`${/\b\d{1,2} [A-Z][a-z]{2} \d{4}\b/.exec(gap.note)?.[0]} UTC`)
  if (!Number.isNaN(said)) return new Date(said).toISOString().slice(0, 10)
  return gap.month ? addMonths(`${gap.month}-01`, 1) : null
}
/** The first day for which orders, refunds, sales and spend were all read, and on which Executive already knew something. */
export function coveredFrom(db: Db): Day | null {
  const all = coverage(db)
  const parts = TOGETHER.map((part) => all[part]?.from)
  if (!parts.every(Boolean)) return null
  // Days before the first sale in Executive were read too, but a comparison with them would say nothing.
  const first = db.get<{ day: Day | null }>('SELECT min(day) AS day FROM (SELECT min(day) AS day FROM ex_orders WHERE gone_at IS NULL UNION ALL SELECT min(day) FROM ex_sales)')?.day
  const start = setting(db, 'executive.sales_from')
  return [...(parts as Day[]), ...(first ? [first] : []), ...(start ? [start] : [])].reduce((a, b) => (a > b ? a : b))
}
/**
 * The last day for which all four are known, when that was read, and which of them hold the others back. A part that fails for days
 * does that on purpose: with its half of the truth missing, every campaign would look lost or brilliant.
 */
export function coveredTo(db: Db, now: number): Pick<Fresh, 'to' | 'at' | 'late'> {
  const all = coverage(db)
  const unread = TOGETHER.filter((part) => !all[part])
  if (unread.length) return { to: null, at: null, late: unread }
  const times = TOGETHER.map((part) => all[part]!.at)
  const at = Math.min(...times)
  const late = at < Math.max(...times) ? TOGETHER.filter((part) => all[part]!.at === at) : []
  // The others went on during the day on which one part stopped, so that day is only half known. Today is not over for anybody.
  return { to: late.length && dayOf(at) < dayOf(now) ? addDays(dayOf(at), -1) : dayOf(at), at, late }
}
type Asks = { db: Db; now: number }
/** The days of a period for which sales and costs are known, or null when there is none. */
export const knownDays = ({ db, now }: Asks, span: Span): Span | null => cutTo(span, coveredFrom(db), coveredTo(db, now).to)
/** The day of the last answer. It may only be known until the hour at which Executive was asked, so no comparison uses it. */
export function openDay({ db, now }: Asks): Day | null {
  const { at } = coveredTo(db, now)
  return at === null ? null : dayOf(at)
}
/** Which days of two periods can be compared, see `pairOf`. */
export const comparable = (ask: Asks, span: Span, before: Span): ReturnType<typeof pairOf> => pairOf(span, before, knownDays(ask, span), knownDays(ask, before), openDay(ask) ?? dayOf(ask.now))

export function freshnessOf(app: App): Fresh {
  const { db } = app
  const known = { from: coveredFrom(db), ...coveredTo(db, app.now()) }
  if (!linkOf(app)) return { ...known, state: 'off', note: 'Executive is not connected yet.', running: false }
  const last = db.get("SELECT state, note FROM sync_runs WHERE source='executive' AND state<>'running' ORDER BY id DESC LIMIT 1")
  return { ...known, state: last ? last.state : 'never', note: last ? last.note : 'The first refresh is still to come.', running: isRunning(app) }
}

/* ---- The campaign list for Executive ---- */

/** Sends every campaign that Executive has not confirmed in its newest version. */
export async function shareCampaigns(app: App): Promise<number> {
  const { db } = app
  // A new campaign or link can explain orders and charges that were unknown until now.
  if (db.tx(() => creditOrders(db) + matchAllocations(db))) for (const brand of BRAND_IDS) touch({ db, brand }, 'profit')
  const link = linkOf(app)
  if (!link?.write) return 0
  const rows = db.all('SELECT * FROM campaigns WHERE version > shared_version ORDER BY brand_id, seq')
  let sent = 0
  let problem: unknown = null
  const share = async (part: typeof rows) => {
    try {
      const versions = await sendCampaigns(
        link,
        part.map((c) => ({ code: c.code, brand: c.brand_id, name: c.name, status: c.archived_at ? 'ended' : c.status, starts_on: c.starts_on, ends_on: c.ends_on, budget: c.budget, version: c.version })),
      )
      // Executive never goes back to a lower version, so a higher one there also means that ours arrived.
      const confirmed = part.filter((c) => (versions[c.code] ?? 0) >= c.version)
      db.tx(() => {
        for (const c of confirmed) db.run('UPDATE campaigns SET shared_version = max(shared_version, ?) WHERE id=?', c.version, c.id)
      })
      sent += confirmed.length
      if (confirmed.length < part.length) problem ??= new ExecutiveProblem('Executive did not confirm the campaign list.')
    } catch (error) {
      // One campaign that Executive does not accept must not keep the others from arriving.
      if (!(error instanceof ExecutiveProblem && error.refused && part.length > 1)) throw error
      for (const one of part)
        await share([one]).catch((wrong) => {
          if (!(wrong instanceof ExecutiveProblem && wrong.refused)) throw wrong
          problem ??= wrong
        })
    }
  }
  for (let i = 0; i < rows.length; i += 100) await share(rows.slice(i, i + 100))
  if (problem) throw problem
  return sent
}
