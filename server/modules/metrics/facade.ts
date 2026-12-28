import type { Ctx } from '../../core/ctx.ts'
import { json, type Row } from '../../core/db.ts'
import { METRICS, METRIC_KEYS, isTyped, withRatios, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, POST_KEYS, SITE_KEYS } from '../../../shared/analytics.ts'
import { addDays, dayOf, type Day } from '../../../shared/time.ts'
import type { Stamp } from '../../../shared/types.ts'
import { PARTS, basics, loadGrid } from './grid.ts'
import { History, mainKey, usualOf } from './usual.ts'

/** What the rest of the app may ask about results. A number that nobody reported is null or absent, never zero. */
export type Span = { from: Day; to: Day }

/** Which numbers somebody typed, and who. */
export type TypedBy = Partial<Record<MetricKey, Stamp>>

/** Lifetime results of posts, by post id, with who typed the ones that no network reported. */
export function postResults(ctx: Ctx, postIds: string[]): Map<string, { values: Values; typed: TypedBy }> {
  const out = new Map<string, { values: Values; typed: TypedBy }>()
  for (const id of new Set(postIds)) {
    const values: Values = {}
    const typed: TypedBy = {}
    for (const key of POST_KEYS) {
      const row = ctx.db.get<{ value: number; source: string; run: number }>("SELECT value, source, run FROM metric_points WHERE subject='post' AND subject_id=? AND metric=? AND kind='total' AND brand_id=? ORDER BY day DESC LIMIT 1", id, key, ctx.brand)
      if (!row) continue
      values[key] = row.value
      if (isTyped(row.source)) typed[key] = whoBrought(ctx, row.run)
    }
    if (!Object.keys(values).length) continue
    const all = completed(values)
    // What follows from a typed number is no better than that number.
    for (const key of Object.keys(all) as MetricKey[]) {
      const from = values[key] == null && (key === 'interactions' ? PARTS : basics(key)).find((k) => typed[k])
      if (from) typed[key] = typed[from]
    }
    out.set(id, { values: all, typed })
  }
  return out
}
export const postValues = (ctx: Ctx, postIds: string[]): Map<string, Values> => new Map([...postResults(ctx, postIds)].map(([id, { values }]) => [id, values]))
const whoBrought = (ctx: Pick<Ctx, 'db' | 'brand'>, run: number): Stamp =>
  json<{ by?: Stamp }>(ctx.db.get<{ counts: string }>('SELECT counts FROM sync_runs WHERE id=? AND brand_id=?', run, ctx.brand)?.counts, {}).by ?? { type: 'system', id: '', name: '' }

/**
 * How far posts went against the usual post of the same account and format, at the same age: 1.5 is half as much again. A post
 * that is younger than a full day, or has fewer than five others to compare with, is not in the map.
 */
export function againstUsual(ctx: Ctx, postIds: string[]): Map<string, { times: number; n: number; age: number; metric: MetricKey; value: number; median: number }> {
  const out = new Map<string, { times: number; n: number; age: number; metric: MetricKey; value: number; median: number }>()
  if (!postIds.length) return out
  const age = ctx.db.get<{ first: number | null; last: number | null }>(`SELECT min(live_at) AS first, max(live_at) AS last FROM posts WHERE brand_id=? AND id IN (${postIds.map(() => '?').join(',')})`, ctx.brand, ...postIds)
  if (age?.first == null || age.last == null) return out
  const history = new History(ctx, { from: age.first, to: age.last })
  for (const id of new Set(postIds)) {
    const post = history.posts.find((p) => p.id === id)
    const usual = post && usualOf(history, id, mainKey(post.platform))
    if (usual) out.set(id, { ...usual, metric: mainKey(post.platform) })
  }
  return out
}

/** Fills in what follows from the other numbers: interactions, and every rate. */
export function completed(values: Values): Values {
  const parts = (['likes', 'comments', 'shares', 'saves'] as const).map((k) => values[k]).filter((v): v is number => v != null)
  if (values.interactions == null && values.likes != null && parts.length > 1) values = { ...values, interactions: parts.reduce((s, v) => s + v, 0) }
  const all = withRatios(values)
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v != null))
}

/** What happened in a period, by account id. Reach is only there when the network gave one number for exactly this period. */
export const accountValues = (ctx: Ctx, span: Span, accountId?: string): Map<string, Values> => new Map([...accountResults(ctx, span, accountId)].map(([id, { values }]) => [id, values]))
/** The same with the numbers that were typed, at least for some of the days. */
export function accountResults(ctx: Ctx, span: Span, accountId?: string): Map<string, { values: Values; typed: MetricKey[] }> {
  const accounts = ctx.db.all<{ id: string; platform: string }>('SELECT id, platform FROM accounts WHERE brand_id=? ORDER BY sort', ctx.brand).filter((a) => !accountId || a.id === accountId)
  const grid = loadGrid(ctx, span, accounts, ACCOUNT_KEYS)
  const out = new Map<string, { values: Values; typed: MetricKey[] }>()
  for (const { id } of accounts) {
    const values: Values = {}
    const typed: MetricKey[] = []
    for (const [key, line] of grid.lines.get(id) ?? []) {
      const value = METRICS[key].sum === 'last' ? line.last : METRICS[key].sum === 'add' ? line.sum : null
      if (value === null) continue
      values[key] = value
      if (line.typed) typed.push(key)
    }
    const people = grid.people.get(id)
    if (people?.exact) {
      values.reach = people.value
      if (people.typed) typed.push('reach')
    }
    if (Object.keys(values).length) out.set(id, { values: completed(values), typed })
  }
  return out
}

const EVENTS: Record<string, MetricKey> = { visit: 'visits', cart: 'carts', checkout: 'checkouts', handoff: 'handoffs' }

/** By link id. Asking with the short code of a link works too. */
class ByLink extends Map<string, Values> {
  codes = new Map<string, string>()
  override get(key: string) {
    return super.get(key) ?? super.get(this.codes.get(key) ?? '')
  }
}

/** The first day on which this brand's website counted anything. Before that day the numbers are unknown, not zero. */
export const countedSince = (ctx: Pick<Ctx, 'db' | 'brand'>): Day | null => ctx.db.get<{ day: Day | null }>('SELECT min(day) AS day FROM site_counts WHERE brand_id=?', ctx.brand)?.day ?? null

/** What the website reported and we did not count, because it was more than people send. */
export const refusedOn = (ctx: Pick<Ctx, 'db' | 'brand'>, span: Span): number =>
  ctx.db.get<{ n: number }>("SELECT coalesce(sum(n), 0) AS n FROM site_counts WHERE brand_id=? AND event='refused' AND day>=? AND day<=?", ctx.brand, span.from, span.to)!.n

/** Visits, carts, checkouts and handoffs that our websites counted. */
export function siteValues(ctx: Ctx, span: Span): { brand: Values; byLink: Map<string, Values>; byPage: Map<string, Values> } {
  const byLink = new ByLink()
  const byPage = new Map<string, Values>()
  const since = countedSince(ctx)
  if (!since || since > span.to) return { brand: {}, byLink, byPage }
  const none = (): Values => Object.fromEntries(SITE_KEYS.map((k) => [k, 0]))
  const brand = none()
  for (const link of ctx.db.all<{ id: string; code: string; created_at: number }>('SELECT id, code, created_at FROM links WHERE brand_id=?', ctx.brand)) {
    byLink.codes.set(link.code, link.id)
    // The website was counting and this link existed, so nothing really means zero.
    if (dayOf(link.created_at) <= span.to) byLink.set(link.id, none())
  }
  for (const row of ctx.db.all<{ link_code: string; event: string; page_id: string; n: number }>(
    'SELECT link_code, event, page_id, sum(n) AS n FROM site_counts WHERE brand_id=? AND day>=? AND day<=? GROUP BY link_code, event, page_id',
    ctx.brand, span.from, span.to,
  )) {
    const key = EVENTS[row.event]
    if (!key) continue
    brand[key] = brand[key]! + row.n
    const linkId = byLink.codes.get(row.link_code)
    if (linkId) {
      if (!byLink.has(linkId)) byLink.set(linkId, none())
      byLink.get(linkId)![key]! += row.n
    }
    if (row.page_id) {
      if (!byPage.has(row.page_id)) byPage.set(row.page_id, none())
      byPage.get(row.page_id)![key]! += row.n
    }
  }
  return { brand, byLink, byPage }
}

/**
 * Stores values that a provider, a file or a person gave. Each caller says its source; a later reading of the same day replaces
 * the earlier one. The people that a network counted for 7 or 28 days as one number are stored as 'reach:7' and 'reach:28' on the
 * last of those days. `run` is the file or the typed set that the values came with, and nothing for what a network reported.
 */
export type Point = { subject: 'account' | 'post' | 'stream' | 'campaign' | 'link'; subjectId: string; accountId?: string | null; metric: string; kind: 'day' | 'total'; day: Day; value: number }
export function savePoints(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, source: string, points: Point[], run: number | null = null): void {
  const known = new Set<string>([...METRIC_KEYS, 'reach:7', 'reach:28'])
  ctx.db.tx(() => {
    for (const p of points) {
      if (!Number.isFinite(p.value)) continue
      if (!known.has(p.metric)) throw new Error(`No such number: ${p.metric}`)
      ctx.db.run(
        `INSERT INTO metric_points (brand_id, subject, subject_id, account_id, metric, kind, day, value, source, run, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (subject, subject_id, metric, kind, day) DO UPDATE SET value=excluded.value, source=excluded.source, run=excluded.run, read_at=excluded.read_at WHERE brand_id=excluded.brand_id`,
        ctx.brand, p.subject, p.subjectId, p.accountId ?? null, p.metric, p.kind, p.day, p.value, source, run, ctx.now,
      )
    }
  })
}

/**
 * What is stored in the places of these points. All days of a number are read at once, because a file asks for thousands of them.
 */
export function storedNumbers(ctx: Pick<Ctx, 'db' | 'brand'>) {
  const lines = new Map<string, { byDay: Map<Day, Row>; first: Day; last: Day }>()
  const lineOf = (p: Point) => {
    const key = [p.subject, p.subjectId, p.metric, p.kind].join(' ')
    let line = lines.get(key)
    if (!line) {
      const rows = ctx.db.all<Row>('SELECT subject, subject_id, account_id, metric, kind, day, value, source, run, read_at FROM metric_points WHERE subject=? AND subject_id=? AND metric=? AND kind=? AND brand_id=? ORDER BY day', p.subject, p.subjectId, p.metric, p.kind, ctx.brand)
      const reported = rows.filter((r) => r.run === null)
      line = { byDay: new Map(rows.map((r) => [r.day, r])), first: reported[0]?.day ?? '', last: reported.at(-1)?.day ?? '' }
      lines.set(key, line)
    }
    return line
  }
  return {
    placeOf: (p: Point): Row | undefined => lineOf(p).byDay.get(p.day),
    /**
     * Did the network itself report this number? Then what it said stays, and nothing that comes by hand takes its place. That also
     * goes for a total between two of its readings, or in the week after the newest one: it would change what they say together. When
     * the network has been silent for more than a week, people may go on by hand.
     */
    isReported(p: Point): boolean {
      const line = lineOf(p)
      if (line.byDay.get(p.day)?.run === null) return true
      const level = p.kind === 'total' || p.metric.includes(':')
      return level && !!line.first && p.day > line.first && p.day <= addDays(line.last, 7)
    },
  }
}

/** Says which days a source has covered for an account, also when nothing happened on them. `part` marks days that can still change. */
export function saveCoverage(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, accountId: string, source: string, days: { day: Day; part: boolean }[]): void {
  ctx.db.tx(() => {
    for (const { day, part } of days)
      ctx.db.run(
        `INSERT INTO metric_coverage (account_id, source, day, brand_id, part, read_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (account_id, source, day) DO UPDATE SET part=excluded.part, read_at=excluded.read_at WHERE brand_id=excluded.brand_id`,
        accountId, source, day, ctx.brand, part ? 1 : 0, ctx.now,
      )
  })
}

/** Yesterday, the last day that is over. */
export const lastFullDay = (ctx: Pick<Ctx, 'now'>): Day => addDays(dayOf(ctx.now), -1)
