import type { Ctx } from '../../core/ctx.ts'
import { json, type Row } from '../../core/db.ts'
import { METRICS, isTyped, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { emptyCell, lengthOf, pairOf, type Cell, type LiveRow, type Period } from '../../../shared/analytics.ts'
import { liveRule, type LiveResults } from '../../../shared/live.ts'
import { NO_CAMPAIGN } from '../../../shared/profit.ts'
import { addDays, at, dayOf, daysFrom, type Day } from '../../../shared/time.ts'
import { once } from './grid.ts'
import type { Scope } from './scope.ts'

/**
 * Numbers that only lives have. They come from the lives of a period: time on air and what a platform claims are added up, and of the
 * viewers the highest live counts, because the same person can watch two of them. The table of lives, the numbers on top, the chart, the
 * own formulas and the questions of Claude and ChatGPT all read them here.
 */
export type Stream = { row: Row; account: string; platform: string; start: number; day: Day; values: Values; typed: LiveRow['typed'] }

/** The lives of some days that the filters leave over, the newest first. A live has no format, so a choice of formats leaves none. */
export function streamsOf(ctx: Pick<Ctx, 'db' | 'brand'>, scope: Scope, period: Period = scope.period): Stream[] {
  if (scope.formats.length) return []
  return once(scope.cache, `lives ${period.from} ${period.to}`, () => ctx.db
    .all(
      `SELECT s.*, a.platform, a.handle, k.code AS campaign_code, k.name AS campaign_name FROM streams s JOIN accounts a ON a.id=s.account_id
       LEFT JOIN campaigns k ON k.id=s.campaign_id AND k.brand_id=s.brand_id
       WHERE s.brand_id=? AND s.state IN ('live','ended') AND coalesce(s.started_at, s.starts_at)>=? AND coalesce(s.started_at, s.starts_at)<? ORDER BY coalesce(s.started_at, s.starts_at) DESC`,
      ctx.brand, at(period.from), at(addDays(period.to, 1)),
    )
    .map((row): Stream => {
      const start = row.started_at ?? row.starts_at
      const values: Values = {}
      const typed: Stream['typed'] = {}
      for (const [key, found] of Object.entries(json<LiveResults>(row.results, {}))) {
        values[key as MetricKey] = found.value
        // A length that came from the two buttons was measured, not typed.
        if (isTyped(found.source) && found.by && found.how !== 'clock') typed[key] = found.by
      }
      if (values.live_minutes == null && row.started_at && row.ended_at) values.live_minutes = row.ended_at - row.started_at
      return { row, account: row.account_id, platform: row.platform, start, day: dayOf(start), values, typed }
    }),
  ).filter((s) => scope.accounts.some((a) => a.id === s.account) && (!scope.campaign || (s.row.campaign_id ?? NO_CAMPAIGN) === scope.campaign.id))
}

/** YouTube and Facebook have no shop and claim no orders, so their lives do not lack them. */
const could = (s: Stream, key: MetricKey) => s.values[key] != null || !METRICS[key].estimate || liveRule(s.platform)?.mode === 'app'
const adds = (key: MetricKey) => METRICS[key].sum === 'add'
const known = (list: Stream[], keys: MetricKey[]) => list.filter((s) => keys.every((k) => s.values[k] != null))
const highest = (list: Stream[], key: MetricKey) => list.reduce((best, s) => (s.values[key]! > best.values[key]! ? s : best))
const joined = (list: Stream[], key: MetricKey): number => (adds(key) ? list.reduce((sum, s) => sum + s.values[key]!, 0) : highest(list, key).values[key]!)

/** One number over the lives of a period, with the period before and how many of the lives have it. */
export function streamCell(key: MetricKey, scope: Scope, now: Stream[], before: Stream[] | null): Cell {
  const mine = now.filter((s) => could(s, key))
  const list = known(mine, [key])
  const accounts = (some: Stream[]) => scope.accounts.map((a) => a.id).filter((id) => some.some((s) => s.account === id))
  const cell: Cell = {
    ...emptyCell(adds(key) ? 'sum' : key === 'live_peak' ? 'top' : 'best'),
    lives: { known: list.length, all: mine.length },
    from: accounts(list),
    silent: accounts(now).filter((id) => !mine.some((s) => s.account === id)),
  }
  const old = before && known(before, [key])
  if (old?.length) cell.before = joined(old, key)
  if (!list.length) return cell
  cell.value = joined(list, key)
  const best = adds(key) ? null : highest(list, key)
  if (best) cell.best = { account: best.account, day: best.day }
  const typed = accounts((best ? [best] : list).filter((s) => s.typed[key]))
  if (typed.length) cell.typed = typed
  // Like with like: a live that lacks the number would look like a fall, and the highest live of two networks is not one line.
  const pair = livePair(scope)
  const [a, b] = pair && before ? [within(mine, pair.now), within(before, pair.before).filter((s) => could(s, key))] : [[], []]
  if (pair && a.length && b.length && [...a, ...b].every((s) => s.values[key] != null) && (adds(key) || highest(a, key).account === highest(b, key).account))
    cell.fair = { now: joined(a, key), before: joined(b, key), days: lengthOf(pair.now), all: pair.all }
  return cell
}
const within = (list: Stream[], { from, to }: Period) => list.filter((s) => s.day >= from && s.day <= to)
/** The days that can be compared. Today is not over, so a live that starts in an hour would be missing. */
export const livePair = (scope: Scope) => scope.before && pairOf(scope.period, scope.before, scope.period, scope.before, scope.today)

export type OnAir = { values: Values; /** Accounts whose lives are in it. */ from: string[]; typed: string[]; lives?: Cell['lives'] }
/**
 * Several numbers for one formula, over the lives that know all of them. How many different people watched two lives is not known, so
 * that number is only there for a single one. `whole`: null as soon as one live lacks something, because a change would then be made up.
 */
export function streamValues(list: Stream[], keys: MetricKey[], whole = false): OnAir | null {
  const mine = known(list, keys)
  const all = list.filter((s) => keys.every((k) => could(s, k))).length
  if (!mine.length || (whole && mine.length < all)) return null
  return {
    values: Object.fromEntries(keys.map((k) => [k, k === 'live_viewers' && mine.length > 1 ? null : joined(mine, k)])),
    from: [...new Set(mine.map((s) => s.account))],
    typed: [...new Set(mine.filter((s) => keys.some((k) => s.typed[k])).map((s) => s.account))],
    lives: { known: mine.length, all },
  }
}

/**
 * One value per day. On a day without a live nothing was on air and nothing was claimed, which is a real zero; about viewers there is
 * nothing to say. Before the first live that the dashboard knows nobody can say either, and `missing` names a live without the number.
 */
export function streamDays(ctx: Pick<Ctx, 'db' | 'brand'>, scope: Scope, period: Period, key: MetricKey, account?: string): { values: (number | null)[]; missing: Record<Day, string[]> } {
  const mine = streamsOf(ctx, scope, period).filter((s) => could(s, key) && (!account || s.account === account))
  const first = ctx.db.get<{ at: number | null }>("SELECT min(coalesce(started_at, starts_at)) AS at FROM streams WHERE brand_id=? AND state IN ('live','ended')", ctx.brand)?.at
  const missing: Record<Day, string[]> = {}
  const values = daysFrom(period.from, period.to).map((day) => {
    if (!first || day < dayOf(first) || day > scope.today || scope.formats.length) return null
    const list = mine.filter((s) => s.day === day)
    if (!list.length) return adds(key) ? 0 : null
    const lacks = list.filter((s) => s.values[key] == null)
    if (!lacks.length) return joined(list, key)
    missing[day] = [...new Set(lacks.map((s) => s.platform))]
    return null
  })
  return { values, missing }
}
