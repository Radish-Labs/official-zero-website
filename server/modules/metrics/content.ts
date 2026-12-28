import { guard, type Ctx } from '../../core/ctx.ts'
import { check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { METRICS, isMetric, ratio, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { ENOUGH, HOURS, LENGTHS, LIVE_KEYS, POST_KEYS, hourPart, lengthPart, median, type ContentRow, type LiveRow, type PostReport, type Works, type WorksGroup } from '../../../shared/analytics.ts'
import { addDays, at, dayOf, daysBetween, weekday, weekdayNames, type Day } from '../../../shared/time.ts'
import { formatRule, type Format, type Platform } from '../../../shared/platforms.ts'
import { moneyByCampaign, moneyByLink } from '../profit/facade.ts'
import { completed, countedSince, postValues, siteValues } from './facade.ts'
import { reports } from './grid.ts'
import { allowed, readScope, type Ask, type Scope } from './scope.ts'
import { basics } from './service.ts'

const POSTS = `
SELECT p.id, p.title, p.caption, p.account_id, p.format, p.live_at, p.live_url, p.campaign_id, p.link_id, a.platform, a.handle,
  (SELECT count(*) FROM post_media m WHERE m.post_id=p.id) AS media_count,
  (SELECT max(v.duration_ms) FROM post_media m JOIN assets v ON v.id=m.asset_id WHERE m.post_id=p.id AND v.kind='video') AS duration_ms,
  c.id AS cover_id, c.kind AS cover_kind, c.thumb AS cover_thumb, k.code AS campaign_code, k.name AS campaign_name,
  (SELECT max(read_at) FROM metric_points r WHERE r.subject='post' AND r.subject_id=p.id) AS read_at
FROM posts p JOIN accounts a ON a.id=p.account_id
LEFT JOIN post_media f ON f.post_id=p.id AND f.position=0
LEFT JOIN assets c ON c.id=f.asset_id
LEFT JOIN campaigns k ON k.id=p.campaign_id AND k.brand_id=p.brand_id
WHERE p.brand_id=? AND p.delivery='live' AND p.live_at IS NOT NULL AND p.deleted_at IS NULL`

const excerptOf = (row: Row) => {
  const text = String(row.caption).replace(/\s+/g, ' ').trim()
  return text.length > 140 ? text.slice(0, 139).trimEnd() + '…' : text
}
const toRow = (row: Row, values: Values, usual: ContentRow['usual']): ContentRow => ({
  id: row.id,
  title: row.title,
  excerpt: excerptOf(row),
  accountId: row.account_id,
  platform: row.platform,
  handle: row.handle,
  format: row.format,
  liveAt: row.live_at,
  liveUrl: row.live_url,
  cover: row.cover_id ? { assetId: row.cover_id, kind: row.cover_kind, thumb: !!row.cover_thumb } : null,
  mediaCount: row.media_count,
  durationMs: row.duration_ms,
  campaign: row.campaign_id && row.campaign_code ? { id: row.campaign_id, code: row.campaign_code, name: row.campaign_name } : null,
  values,
  usual,
  readAt: row.read_at,
})

/* ---- Growing old at the same speed ---- */

/**
 * A post from yesterday has fewer views than one from last month, so posts are only compared at the same age. This keeps the running
 * totals of every post of the brand and answers "how many after n days?".
 */
export class History {
  /** Per number and post: the days as whole numbers, and what was read on them. Rising, so a day is found quickly. */
  tracks = new Map<MetricKey, Map<string, { days: number[]; values: number[] }>>()
  posts: { id: string; account: string; platform: string; format: string; bornAt: number; born: Day; start: number; duration: number | null }[]
  ctx: Pick<Ctx, 'db' | 'brand' | 'now'>
  /** Only posts of this account, when one post is the question. */
  account: string
  constructor(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, account = '') {
    this.ctx = ctx
    this.account = account
    this.posts = ctx.db
      .all<Row>(
        `SELECT p.id, p.account_id, p.format, p.live_at, a.platform,
           (SELECT max(v.duration_ms) FROM post_media m JOIN assets v ON v.id=m.asset_id WHERE m.post_id=p.id AND v.kind='video') AS duration
         FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.brand_id=? AND p.delivery='live' AND p.live_at IS NOT NULL AND p.deleted_at IS NULL AND ? IN ('', p.account_id) ORDER BY p.live_at`,
        ctx.brand, account,
      )
      .map((p) => ({ id: p.id, account: p.account_id, platform: p.platform, format: p.format, bornAt: p.live_at, born: dayOf(p.live_at), start: number(dayOf(p.live_at)), duration: p.duration }))
  }
  private of(key: MetricKey) {
    let found = this.tracks.get(key)
    if (found) return found
    found = new Map()
    for (const row of this.ctx.db.all<{ subject_id: string; day: Day; value: number }>("SELECT subject_id, day, value FROM metric_points WHERE brand_id=? AND subject='post' AND metric=? AND kind='total' AND ? IN ('', account_id) ORDER BY subject_id, day", this.ctx.brand, key, this.account)) {
      let track = found.get(row.subject_id)
      if (!track) found.set(row.subject_id, (track = { days: [], values: [] }))
      track.days.push(number(row.day))
      track.values.push(row.value)
    }
    this.tracks.set(key, found)
    return found
  }
  has = (post: { id: string }, key: MetricKey): boolean => this.of(key).has(post.id) || (key === 'interactions' && this.of('likes').has(post.id))
  /** Numbers that follow from others: rates, and interactions when the network only gives likes, comments, shares and saves. */
  private derived(post: { id: string }, key: MetricKey, read: (key: MetricKey) => number | null): number | null | undefined {
    if (METRICS[key].parts) return ratio(key, Object.fromEntries(basics(key).map((k) => [k, read(k)])))
    if (key !== 'interactions' || this.of(key).has(post.id)) return undefined
    const parts = (['likes', 'comments', 'shares', 'saves'] as MetricKey[]).filter((k) => this.of(k).has(post.id)).map(read)
    return parts.length < 2 || !this.of('likes').has(post.id) || parts.includes(null) ? null : parts.reduce<number>((s, v) => s + v!, 0)
  }
  /** The value n days after the day of posting. Between two readings it is estimated; after the newest one it is unknown. */
  at(post: { id: string; start: number }, key: MetricKey, age: number): number | null {
    const derived = this.derived(post, key, (k) => this.at(post, k, age))
    if (derived !== undefined) return derived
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
    const derived = this.derived(post, key, (k) => this.newest(post, k))
    return derived !== undefined ? derived : (this.of(key).get(post.id)?.values.at(-1) ?? null)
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
      .filter((p) => p.id !== id && p.account === post.account && p.format === post.format && Math.abs(p.bornAt - post.bornAt) < 180 * 86_400_000)
      .map((p) => history.at(p, key, a))
      .filter((v): v is number => v !== null)
    const middle = median(peers)
    return peers.length >= ENOUGH.usual && middle ? { times: value / middle, median: middle, n: peers.length, age: a, value } : null
  }
  return null
}

/* ---- Lists ---- */

const inPeriod = (scope: Scope) => [at(scope.period.from), at(addDays(scope.period.to, 1))] as const

export type ContentAsk = Ask & { sort?: string; order?: 'up' | 'down'; q?: string; limit?: number }
/** Posts that went live in the period, with everything they collected until today. */
export function content(ctx: Ctx, ask: ContentAsk): { rows: ContentRow[]; total: number; shown: number } {
  guard(ctx, 'view', 'read')
  const scope = readScope(ctx, ask)
  const only = scope.posts && new Set(scope.posts)
  const q = (ask.q ?? '').trim().toLocaleLowerCase('id')
  const rows = ctx.db
    .all(POSTS + ' AND p.live_at>=? AND p.live_at<? ORDER BY p.live_at DESC', ctx.brand, ...inPeriod(scope))
    .filter((r) => scope.accounts.some((a) => a.id === r.account_id) && (!only || only.has(r.id)) && (!q || `${r.title} ${r.caption}`.toLocaleLowerCase('id').includes(q)))
  const values = postValues(ctx, rows.map((r) => r.id))
  const history = new History(ctx)
  const list = rows.map((r) => {
    const usual = usualOf(history, r.id, mainKey(r.platform))
    return toRow(r, values.get(r.id) ?? {}, usual && { times: usual.times, n: usual.n, age: usual.age })
  })
  const sort = ask.sort ?? 'views'
  check(sort === 'live' || sort === 'usual' || isMetric(sort), 'This number does not exist any more.')
  const of = (row: ContentRow) => (sort === 'live' ? row.liveAt : sort === 'usual' ? row.usual?.times : row.values[sort])
  const down = ask.order !== 'up'
  // Posts without the number stay at the end in both directions: unknown is neither small nor large.
  list.sort((a, b) => {
    const [x, y] = [of(a), of(b)]
    return x == null ? (y == null ? b.liveAt - a.liveAt : 1) : y == null ? -1 : (down ? y - x : x - y) || b.liveAt - a.liveAt
  })
  const limit = Math.min(ask.limit ?? 100, 500)
  return { rows: list.slice(0, limit), total: list.length, shown: Math.min(limit, list.length) }
}

/* ---- What works ---- */

const AGE = 7
const LOOK_BACK = 90
export const WORKS_KEYS: MetricKey[] = ['views', 'interactions', 'engagement', 'shares', 'saves', 'clicks', 'avg_watch_ms', 'completion', 'retention']

/**
 * Each post is first divided by the usual post of its own account, so a large account does not decide what "works". Then the middle
 * value of every group is shown, always with the number of posts behind it. Small groups get no value at all.
 */
export function works(ctx: Ctx, ask: Ask & { metric?: string }): Works {
  guard(ctx, 'view', 'read')
  const scope = readScope(ctx, ask)
  const metric = (ask.metric ?? 'views') as MetricKey
  check(WORKS_KEYS.includes(metric), 'This number cannot be compared post by post.')
  const history = new History(ctx)
  const today = dayOf(ctx.now)
  // A brand posts ten or twenty times a month, which is too little for a pattern. So this looks back at least 90 days and says so.
  const early = addDays(scope.period.to, 1 - LOOK_BACK)
  const period = { from: early < scope.period.from ? early : scope.period.from, to: scope.period.to }
  const [start, end] = inPeriod({ ...scope, period })
  const only = scope.posts && new Set(scope.posts)
  const old = history.posts.filter((p) => daysBetween(p.born, today) > AGE && scope.accounts.some((a) => a.id === p.account))
  let sameAge = true
  const scores: { times: number; format: string; bornAt: number; duration: number | null; platform: string }[] = []
  for (const account of new Set(old.map((p) => p.account))) {
    const mine = old.filter((p) => p.account === account)
    const week = mine.map((p) => history.at(p, metric, AGE))
    const now = mine.map((p) => history.newest(p, metric))
    // Values after exactly 7 days when nearly every post has them; otherwise what each post has collected by now.
    const same = week.filter((v) => v !== null).length >= now.filter((v) => v !== null).length * 0.8
    const values = same ? week : now
    const middle = median(values.filter((v): v is number => v !== null))
    if (!middle) continue
    if (!same) sameAge = false
    mine.forEach((p, i) => {
      if (values[i] === null || p.bornAt < start || p.bornAt >= end || (only && !only.has(p.id))) return
      scores.push({ times: values[i]! / middle, format: p.format, bornAt: p.bornAt, duration: p.duration, platform: p.platform })
    })
  }
  const group = (id: Works['sets'][number]['id'], title: string, keys: { key: string; label: string; vars?: WorksGroup['vars'] }[], of: (s: (typeof scores)[number]) => string | null): Works['sets'][number] => {
    const groups = keys
      .map(({ key, label, vars }): WorksGroup => {
        const times = scores.filter((s) => of(s) === key).map((s) => s.times)
        const enough = times.length >= ENOUGH.group && scores.length >= ENOUGH.total
        return { key, label, ...(vars ? { vars } : {}), n: times.length, times: enough ? median(times) : null, enough }
      })
      .filter((g) => g.n > 0)
    const sure = groups.filter((g) => g.enough).sort((a, b) => b.times! - a.times!)
    // A winner needs somebody to win against, and by more than chance.
    return { id, title, groups, best: sure.length > 1 && sure[0].times! >= 1.15 && sure[0].times! >= sure[1].times! * 1.1 ? sure[0].key : null }
  }
  const formats = [...new Set(scores.map((s) => s.format))].map((f) => ({ key: f, label: formatName(scores.find((s) => s.format === f)!.platform, f) }))
  return {
    metric,
    period,
    posts: scores.length,
    sameAge,
    need: { group: ENOUGH.group, total: ENOUGH.total },
    sets: [
      group('format', 'Format', formats, (s) => s.format),
      group('hour', 'Time of day', HOURS.map(({ key, label }) => ({ key, label })), (s) => hourPart(s.bornAt)),
      group('weekday', 'Weekday', weekdayNames('en', false).map((label, i) => ({ key: String(i), label })), (s) => String(weekday(dayOf(s.bornAt)))),
      group('length', 'Length of videos', LENGTHS.map(({ key, label }) => ({ key, label })), (s) => (s.duration ? lengthPart(s.duration) : null)),
    ].filter((s) => s.groups.length > 0) as Works['sets'],
  }
}
export const formatName = (platform: string, format: string): string => {
  try {
    return formatRule(platform as Platform, format as Format)?.label ?? format
  } catch {
    return format
  }
}

/* ---- Lives ---- */

/** Results of the lives in the period. What a network did not report stays empty. */
export function lives(ctx: Ctx, ask: Ask): { rows: LiveRow[]; totals: Partial<Record<string, number | null>>; best: { key: MetricKey; id: string; value: number } | null } {
  guard(ctx, 'view', 'read')
  const scope = readScope(ctx, ask)
  if (scope.formats.length) return { rows: [], totals: {}, best: null }
  const since = countedSince(ctx)
  const rows = ctx.db
    .all(
      `SELECT s.*, a.platform, a.handle, k.code AS campaign_code, k.name AS campaign_name FROM streams s JOIN accounts a ON a.id=s.account_id
       LEFT JOIN campaigns k ON k.id=s.campaign_id AND k.brand_id=s.brand_id
       WHERE s.brand_id=? AND s.state IN ('live','ended') AND coalesce(s.started_at, s.starts_at)>=? AND coalesce(s.started_at, s.starts_at)<? ORDER BY coalesce(s.started_at, s.starts_at) DESC`,
      ctx.brand, ...inPeriod(scope),
    )
    .filter((s) => scope.accounts.some((a) => a.id === s.account_id) && (!scope.campaign || s.campaign_id === scope.campaign.id))
    .map((s): LiveRow => {
      const start = s.started_at ?? s.starts_at
      const values: Values = {}
      for (const [key, found] of Object.entries(json<Record<string, { value?: unknown }>>(s.results, {}))) if (isMetric(key) && typeof found?.value === 'number') values[key] = found.value
      for (const p of ctx.db.all<{ metric: string; value: number }>("SELECT metric, value, max(day) FROM metric_points WHERE subject='stream' AND subject_id=? AND brand_id=? GROUP BY metric", s.id, ctx.brand)) if (isMetric(p.metric)) values[p.metric] = p.value
      if (values.live_minutes == null && s.started_at && s.ended_at) values.live_minutes = s.ended_at - s.started_at
      // What happened through the link of a live: on its day and the six days after it.
      const span = { from: dayOf(start), to: addDays(dayOf(start), 6) }
      const visits = s.link_id && since && since <= span.from ? (siteValues(ctx, span).byLink.get(s.link_id)?.visits ?? null) : null
      const orders = s.link_id ? (moneyByLink(ctx, span).get(s.link_id)?.orders ?? null) : null
      return {
        id: s.id,
        title: s.title,
        accountId: s.account_id,
        platform: s.platform,
        handle: s.handle,
        startedAt: start,
        minutes: values.live_minutes == null ? null : Math.round(values.live_minutes / 60_000),
        host: s.host,
        campaign: s.campaign_code ? { id: s.campaign_id, code: s.campaign_code, name: s.campaign_name } : null,
        values: Object.fromEntries(LIVE_KEYS.filter((k) => values[k] != null).map((k) => [k, values[k]])),
        visits,
        orders,
      }
    })
  const totals: Partial<Record<string, number | null>> = {}
  for (const key of [...LIVE_KEYS, 'visits', 'orders'] as MetricKey[]) {
    const known = rows.map((r) => (key === 'visits' ? r.visits : key === 'orders' ? r.orders : r.values[key])).filter((v): v is number => v != null)
    totals[key] = !known.length ? null : METRICS[key].sum === 'never' ? Math.max(...known) : known.reduce((s, v) => s + v, 0)
  }
  const top = [...rows].filter((r) => r.values.live_peak != null).sort((a, b) => b.values.live_peak! - a.values.live_peak!)[0]
  return { rows, totals, best: top ? { key: 'live_peak', id: top.id, value: top.values.live_peak! } : null }
}

/* ---- One post ---- */

const CURVE_DAYS = 60

/** One post from the day it went live, against the usual post of the same account and format. */
export function postReport(ctx: Ctx, id: string): PostReport {
  guard(ctx, 'view', 'read')
  const row = ctx.db.get(POSTS + ' AND p.id=?', ctx.brand, id) ?? fail(404, '{what} is not here any more.', { what: 'This post' }, 'missing')
  const history = new History(ctx, row.account_id)
  const values = postValues(ctx, [id]).get(id) ?? {}
  const post = history.posts.find((p) => p.id === id)!
  const age = daysBetween(post.born, dayOf(ctx.now))
  const peers = history.posts.filter((p) => p.id !== id && p.account === post.account && p.format === post.format)
  const curves: PostReport['curves'] = []
  const ages = Array.from({ length: Math.min(age, CURVE_DAYS) + 1 }, (_, i) => i)
  for (const key of POST_KEYS) {
    if (METRICS[key].sum === 'never' || !history.has(post, key)) continue
    const mine = ages.map((a) => history.at(post, key, a))
    let n = 0
    const usual = ages.map((a) => {
      const known = peers.map((p) => history.at(p, key, a)).filter((v): v is number => v !== null)
      n = Math.max(n, known.length)
      return known.length >= ENOUGH.usual ? median(known) : null
    })
    curves.push({ metric: key, ages, days: ages.map((a) => addDays(post.born, a)), values: mine, usual: usual.some((v) => v !== null) ? usual : null, n })
  }
  const usual: PostReport['usual'] = {}
  for (const key of [...POST_KEYS, 'engagement', 'ctr', 'avg_watch_ms', 'completion'] as MetricKey[]) {
    if (values[key] == null) continue
    const found = usualOf(history, id, key)
    usual[key] = found && { times: found.times, median: found.median, n: found.n, age: found.age }
  }
  const main = usualOf(history, id, mainKey(row.platform))
  return {
    post: toRow(row, values, main && { times: main.times, n: main.n, age: main.age }),
    curves,
    usual,
    silent: POST_KEYS.filter((k) => ['views', 'reach', 'saves', 'clicks', 'watch_ms', 'plays', 'completions', 'retention', 'shares'].includes(k) && values[k] == null && !reports(row.platform, k)),
    link: linkOf(ctx, row),
    campaign: campaignOf(ctx, row),
    source: ctx.db.get<{ source: string }>("SELECT source FROM metric_points WHERE subject='post' AND subject_id=? AND brand_id=? ORDER BY read_at DESC LIMIT 1", id, ctx.brand)?.source ?? '',
  }
}

/** What came through the link of this post since it went live. */
function linkOf(ctx: Ctx, row: Row): PostReport['link'] {
  const link = row.link_id && ctx.db.get<{ id: string; label: string; code: string; created_at: number }>('SELECT id, label, code, created_at FROM links WHERE id=? AND brand_id=?', row.link_id, ctx.brand)
  if (!link) return null
  const span = { from: dayOf(row.live_at), to: dayOf(ctx.now) }
  const since = countedSince(ctx)
  const money = moneyByLink(ctx, span).get(link.id)
  return {
    label: link.label,
    posts: ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM posts WHERE link_id=? AND brand_id=? AND delivery='live' AND deleted_at IS NULL", link.id, ctx.brand)!.n,
    visits: since && since <= span.from ? (siteValues(ctx, span).byLink.get(link.id)?.visits ?? null) : null,
    orders: money?.orders ?? null,
    net_sales: money?.net_sales ?? null,
  }
}

function campaignOf(ctx: Ctx, row: Row): PostReport['campaign'] {
  if (!row.campaign_id || !row.campaign_code) return null
  const span = { from: dayOf(row.live_at), to: dayOf(ctx.now) }
  const links = ctx.db.all<{ id: string }>('SELECT id FROM links WHERE campaign_id=? AND brand_id=?', row.campaign_id, ctx.brand)
  const since = countedSince(ctx)
  const byLink = siteValues(ctx, span).byLink
  const visits = since && since <= span.from && links.length ? links.reduce((s, l) => s + (byLink.get(l.id)?.visits ?? 0), 0) : null
  const money = allowed(ctx, moneyByCampaign(ctx, span).get(row.campaign_id)?.values ?? {})
  return { id: row.campaign_id, code: row.campaign_code, name: row.campaign_name, values: { ...completed({ ...money, visits }) }, links: links.length }
}
