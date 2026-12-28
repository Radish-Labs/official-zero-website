import type { Ctx } from '../../core/ctx.ts'
import type { Row } from '../../core/db.ts'
import { METRICS, ratio, type MetricKey } from '../../../shared/metrics.ts'
import { ENOUGH, median } from '../../../shared/analytics.ts'
import { DAY, dayOf, daysBetween, type Day } from '../../../shared/time.ts'
import { PARTS, basics, reports } from './grid.ts'

/** An account grows, so a post is only compared with posts of half a year before and after it. */
const AROUND = 180 * DAY

/**
 * A post from yesterday has fewer views than one from last month, so posts are only compared at the same age. This keeps the running
 * totals of every post of the brand and answers "how many after n days?".
 */
export class History {
  /** Per number and post: the days as whole numbers, and what was read on them. Rising, so a day is found quickly. `hand`: the newest came by hand. `said`: the network gave at least one. */
  tracks = new Map<MetricKey, Map<string, { days: number[]; values: number[]; hand: boolean; said: boolean }>>()
  posts: { id: string; account: string; platform: string; format: string; bornAt: number; born: Day; start: number; duration: number | null }[]
  ctx: Pick<Ctx, 'db' | 'brand' | 'now'>
  account: string
  since: Day
  /** For posts that went live between `from` and `to`, with the posts of half a year around them. `account` is for one account only. */
  constructor(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, { from, to = ctx.now, account = '' }: { from: number; to?: number; account?: string }) {
    this.ctx = ctx
    this.account = account
    this.since = dayOf(from - AROUND)
    this.posts = ctx.db
      .all<Row>(
        `SELECT p.id, p.account_id, p.format, p.live_at, a.platform,
           (SELECT max(v.duration_ms) FROM post_media m JOIN assets v ON v.id=m.asset_id WHERE m.post_id=p.id AND v.kind='video') AS duration
         FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.brand_id=? AND p.delivery='live' AND p.live_at BETWEEN ? AND ? AND p.deleted_at IS NULL AND ? IN ('', p.account_id) ORDER BY p.live_at`,
        ctx.brand, from - AROUND, to + AROUND, account,
      )
      .map((p) => ({ id: p.id, account: p.account_id, platform: p.platform, format: p.format, bornAt: p.live_at, born: dayOf(p.live_at), start: number(dayOf(p.live_at)), duration: p.duration }))
  }
  private of(key: MetricKey) {
    let found = this.tracks.get(key)
    if (found) return found
    found = new Map()
    for (const row of this.ctx.db.all<{ subject_id: string; day: Day; value: number; run: number | null }>("SELECT subject_id, day, value, run FROM metric_points WHERE brand_id=? AND subject='post' AND metric=? AND kind='total' AND day>=? AND ? IN ('', account_id) ORDER BY subject_id, day", this.ctx.brand, key, this.since, this.account)) {
      let track = found.get(row.subject_id)
      if (!track) found.set(row.subject_id, (track = { days: [], values: [], hand: false, said: false }))
      track.days.push(number(row.day))
      track.values.push(row.value)
      track.hand = row.run !== null
      track.said ||= !track.hand
    }
    this.tracks.set(key, found)
    return found
  }
  has = (post: { id: string }, key: MetricKey): boolean => this.of(key).has(post.id) || (key === 'interactions' && this.of('likes').has(post.id))
  /** Numbers that follow from others: rates, and interactions when the network only gives likes, comments, shares and saves. */
  private derived(post: { id: string }, key: MetricKey, read: (key: MetricKey) => number | null): number | null {
    if (METRICS[key].parts) return ratio(key, Object.fromEntries(basics(key).map((k) => [k, read(k)])))
    if (key !== 'interactions' || this.of(key).get(post.id)?.hand === false) return null
    // A kind that only came by hand is added where it is known, and takes away nothing of what the network said about the others.
    const parts = PARTS.flatMap((k) => (this.of(k).has(post.id) ? [{ k, value: read(k), said: this.of(k).get(post.id)!.said }] : [])).filter((p) => p.said || p.value !== null)
    return parts.length < 2 || !parts.some((p) => p.k === 'likes') || parts.some((p) => p.value === null) ? null : parts.reduce((s, p) => s + p.value!, 0)
  }
  /** The value n days after the day of posting. Between two readings it is estimated; after the newest one it is unknown. */
  at(post: { id: string; start: number }, key: MetricKey, age: number): number | null {
    return this.own(post, key, age) ?? this.derived(post, key, (k) => this.at(post, k, age))
  }
  private own(post: { id: string; start: number }, key: MetricKey, age: number): number | null {
    const track = this.of(key).get(post.id)
    const day = post.start + age
    if (!track || track.days.at(-1)! < day) return null
    let [low, high] = [0, track.days.length - 1]
    while (low < high) {
      const middle = (low + high) >> 1
      if (track.days[middle] < day) low = middle + 1
      else high = middle
    }
    if (track.days[low] === day) return track.values[low]
    if (METRICS[key].sum === 'never') return null
    const [before, value] = low ? [track.days[low - 1], track.values[low - 1]] : [post.start - 1, 0]
    const gap = track.days[low] - before
    // Two readings a month apart say nothing about a single day between them.
    return gap > 8 ? null : value + ((track.values[low] - value) * (day - before)) / gap
  }
  newest(post: { id: string }, key: MetricKey): number | null {
    const own = this.of(key).get(post.id)
    const derived = this.derived(post, key, (k) => this.newest(post, k))
    if (!own || derived === null) return own?.values.at(-1) ?? derived
    // The newest reading counts: all interactions that came by hand give way when each of their kinds was read later.
    return PARTS.every((k) => (this.of(k).get(post.id)?.days.at(-1) ?? Infinity) > own.days.at(-1)!) ? derived : own.values.at(-1)!
  }
}
/** Days as whole numbers, because comparing thousands of dates as texts is slow. */
const seenDays = new Map<Day, number>()
function number(day: Day): number {
  let n = seenDays.get(day)
  if (n === undefined) {
    if (seenDays.size > 5000) seenDays.clear()
    seenDays.set(day, (n = Date.parse(day) / 86_400_000))
  }
  return n
}

/** The number that says how far a post went on its network. */
export const mainKey = (platform: string): MetricKey => (reports(platform, 'views') ? 'views' : 'impressions')
const OLDEST = 28

/** How a post does against the usual post of the same account and format, both at the same age. */
export function usualOf(history: History, id: string, key: MetricKey): { times: number; median: number; n: number; age: number; value: number } | null {
  const post = history.posts.find((p) => p.id === id)
  if (!post) return null
  // Today is not over, so the last full day counts.
  const age = Math.min(daysBetween(post.born, dayOf(history.ctx.now)) - 1, OLDEST)
  if (age < 1) return null
  for (let a = age; a >= Math.max(1, age - 3); a--) {
    const value = history.at(post, key, a)
    if (value === null) continue
    const peers = history.posts
      .filter((p) => p.id !== id && p.account === post.account && p.format === post.format && Math.abs(p.bornAt - post.bornAt) < AROUND)
      .map((p) => history.at(p, key, a))
      .filter((v): v is number => v !== null)
    const middle = median(peers)
    return peers.length >= ENOUGH.usual && middle ? { times: value / middle, median: middle, n: peers.length, age: a, value } : null
  }
  return null
}
