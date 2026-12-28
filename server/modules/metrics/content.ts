import { guard, type Ctx } from '../../core/ctx.ts'
import { check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { METRICS, isMetric, isTyped, type MetricKey } from '../../../shared/metrics.ts'
import type { LiveResults } from '../../../shared/live.ts'
import type { Stamp } from '../../../shared/types.ts'
import { ENOUGH, HOURS, LENGTHS, LIVE_KEYS, POST_KEYS, cutTo, hourPart, lengthPart, median, type ContentRow, type LiveRow, type Period, type PostReport, type Works, type WorksGroup } from '../../../shared/analytics.ts'
import { addDays, at, dayOf, daysBetween, weekday, weekdayNames } from '../../../shared/time.ts'
import { formatRule, type Format, type Platform } from '../../../shared/platforms.ts'
import { NO_CAMPAIGN } from '../../../shared/profit.ts'
import { knownDays, moneyByCampaign, moneyByLink } from '../profit/facade.ts'
import { completed, countedSince, postResults, siteValues } from './facade.ts'
import { reports } from './grid.ts'
import { allowed, readScope, type Ask, type Scope } from './scope.ts'
import { History, mainKey, usualOf } from './usual.ts'
import { cut } from '../../../shared/text.ts'

const POSTS = `
SELECT p.id, p.title, p.caption, p.account_id, p.format, p.live_at, p.live_url, p.campaign_id, p.link_id, a.platform, a.handle,
  (SELECT count(*) FROM post_media m WHERE m.post_id=p.id) AS media_count,
  (SELECT max(v.duration_ms) FROM post_media m JOIN assets v ON v.id=m.asset_id WHERE m.post_id=p.id AND v.kind='video') AS duration_ms,
  c.id AS cover_id, c.kind AS cover_kind, c.thumb AS cover_thumb, k.code AS campaign_code, k.name AS campaign_name,
  (SELECT max(read_at) FROM metric_points r WHERE r.subject='post' AND r.subject_id=p.id AND r.source NOT IN ('person','assistant')) AS read_at
FROM posts p JOIN accounts a ON a.id=p.account_id
LEFT JOIN post_media f ON f.post_id=p.id AND f.position=0
LEFT JOIN assets c ON c.id=f.asset_id
LEFT JOIN campaigns k ON k.id=p.campaign_id AND k.brand_id=p.brand_id
WHERE p.brand_id=? AND p.delivery='live' AND p.live_at IS NOT NULL AND p.deleted_at IS NULL`

const excerptOf = (row: Row) => {
  const text = String(row.caption).replace(/\s+/g, ' ').trim()
  return text.length > 140 ? cut(text, 139).trimEnd() + '…' : text
}
const toRow = (row: Row, results: Pick<ContentRow, 'values' | 'typed'> = { values: {}, typed: {} }, usual: ContentRow['usual']): ContentRow => ({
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
  ...results,
  usual,
  readAt: row.read_at,
})

/* ---- Lists ---- */

const inPeriod = (scope: Scope) => [at(scope.period.from), at(addDays(scope.period.to, 1))] as const

export type ContentAsk = Ask & { sort?: string; order?: 'up' | 'down'; q?: string; limit?: number }
/** Posts that went live in the period, with everything they collected until today. The first 100, unless somebody asks for another number. */
export function content(ctx: Ctx, ask: ContentAsk): { rows: ContentRow[]; total: number; shown: number } {
  guard(ctx, 'view', 'read')
  const scope = readScope(ctx, ask)
  const only = scope.choice?.ids
  const q = (ask.q ?? '').trim().toLocaleLowerCase('id')
  const rows = ctx.db
    .all(POSTS + ' AND p.live_at>=? AND p.live_at<? ORDER BY p.live_at DESC', ctx.brand, ...inPeriod(scope))
    .filter((r) => scope.accounts.some((a) => a.id === r.account_id) && (!only || only.has(r.id)) && (!q || `${r.title} ${r.caption}`.toLocaleLowerCase('id').includes(q)))
  const results = postResults(ctx, rows.map((r) => r.id))
  const history = new History(ctx, { from: rows.at(-1)?.live_at ?? ctx.now, to: rows[0]?.live_at ?? ctx.now })
  const list = rows.map((r) => {
    const usual = usualOf(history, r.id, mainKey(r.platform))
    return toRow(r, results.get(r.id), usual && { times: usual.times, n: usual.n, age: usual.age })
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
  const limit = ask.limit ?? 100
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
  const today = dayOf(ctx.now)
  // A brand posts ten or twenty times a month, which is too little for a pattern. So this looks back at least 90 days and says so.
  const early = addDays(scope.period.to, 1 - LOOK_BACK)
  const period = { from: early < scope.period.from ? early : scope.period.from, to: scope.period.to }
  const [start, end] = inPeriod({ ...scope, period })
  const history = new History(ctx, { from: start, to: end })
  const only = scope.choice?.ids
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
  const rows = ctx.db
    .all(
      `SELECT s.*, a.platform, a.handle, k.code AS campaign_code, k.name AS campaign_name FROM streams s JOIN accounts a ON a.id=s.account_id
       LEFT JOIN campaigns k ON k.id=s.campaign_id AND k.brand_id=s.brand_id
       WHERE s.brand_id=? AND s.state IN ('live','ended') AND coalesce(s.started_at, s.starts_at)>=? AND coalesce(s.started_at, s.starts_at)<? ORDER BY coalesce(s.started_at, s.starts_at) DESC`,
      ctx.brand, ...inPeriod(scope),
    )
    .filter((s) => scope.accounts.some((a) => a.id === s.account_id) && (!scope.campaign || (s.campaign_id ?? NO_CAMPAIGN) === scope.campaign.id))
    .map((s): LiveRow => {
      const start = s.started_at ?? s.starts_at
      const results = json<LiveResults>(s.results, {})
      const values: LiveRow['values'] = {}
      const typed: LiveRow['typed'] = {}
      for (const [key, found] of Object.entries(results)) {
        values[key] = found.value
        // A length that came from the two buttons was measured, not typed.
        if (isTyped(found.source) && found.by && found.how !== 'clock') typed[key] = found.by
      }
      if (values.live_minutes == null && s.started_at && s.ended_at) values.live_minutes = s.ended_at - s.started_at
      // What happened through the link of a live: on its day and the six days after it, or until the next live takes the link over.
      const link = s.link_id && ctx.db.get<{ placement: string; posts: number; next: number | null }>(
        `SELECT placement, (SELECT count(*) FROM posts p WHERE p.link_id=l.id AND p.delivery='live' AND p.deleted_at IS NULL) AS posts,
           (SELECT min(coalesce(n.started_at, n.starts_at)) FROM streams n WHERE n.link_id=l.id AND n.state IN ('live','ended') AND coalesce(n.started_at, n.starts_at)>?) AS next
         FROM links l WHERE l.id=? AND l.brand_id=?`,
        start, s.link_id, ctx.brand,
      )
      const week = { from: dayOf(start), to: addDays(dayOf(start), 6) }
      const span = link && cutTo(week, week.from, link.next ? addDays(dayOf(link.next), -1) : week.to)
      const { visits, handoffs, orders } = span ? throughLink(ctx, s.link_id, span) : { visits: null, handoffs: null, orders: null }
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
        typed,
        visits,
        handoffs,
        orders,
        shared: !!link && (link.placement !== 'live' || link.posts > 0),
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

/** What came through one link. Unknown when the counting, or Executive, only began after the first of these days. */
function throughLink(ctx: Ctx, id: string, span: Period): Record<'visits' | 'handoffs' | 'orders' | 'net_sales', number | null> {
  const since = countedSince(ctx)
  const site = since && since <= span.from ? siteValues(ctx, span).byLink.get(id) : undefined
  const money = knownFrom(ctx, span) ? moneyByLink(ctx, span).get(id) : undefined
  const visits = site?.visits ?? null
  return { visits, handoffs: visits === null ? (site?.handoffs ?? null) : null, orders: money?.orders ?? null, net_sales: money?.net_sales ?? null }
}
const knownFrom = (ctx: Ctx, span: Period) => knownDays(ctx, span)?.from === span.from

/* ---- One post ---- */

const CURVE_DAYS = 60

/** One post from the day it went live, against the usual post of the same account and format. */
export function postReport(ctx: Ctx, id: string): PostReport {
  guard(ctx, 'view', 'read')
  const row = ctx.db.get(POSTS + ' AND p.id=?', ctx.brand, id) ?? fail(404, 'This post is not here any more.', {}, 'missing')
  const history = new History(ctx, { from: row.live_at, to: row.live_at, account: row.account_id })
  const results = postResults(ctx, [id]).get(id)
  const values = results?.values ?? {}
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
    post: toRow(row, results, main && { times: main.times, n: main.n, age: main.age }),
    curves,
    usual,
    silent: POST_KEYS.filter((k) => ['views', 'reach', 'saves', 'clicks', 'watch_ms', 'plays', 'completions', 'retention', 'shares'].includes(k) && values[k] == null && !reports(row.platform, k)),
    link: linkOf(ctx, row),
    campaign: campaignOf(ctx, row),
    typed: ctx.db
      .all<{ run: number; at: number; day: string; by: string; keys: string }>(
        `SELECT p.run, r.started_at AS at, p.day, json_extract(r.counts, '$.by') AS by, group_concat(p.metric) AS keys FROM metric_points p JOIN sync_runs r ON r.id=p.run
         WHERE p.subject='post' AND p.subject_id=? AND p.brand_id=? AND r.source='typed' GROUP BY p.run, p.day ORDER BY p.run DESC`,
        id, ctx.brand,
      )
      .map((r) => ({ run: r.run, at: r.at, day: r.day, by: json<Stamp>(r.by, { type: 'system', id: '', name: '' }), keys: POST_KEYS.filter((k) => r.keys.split(',').includes(k)) })),
  }
}

/** What came through the link of this post since it went live. */
function linkOf(ctx: Ctx, row: Row): PostReport['link'] {
  const link = row.link_id && ctx.db.get<{ id: string; label: string; code: string; created_at: number }>('SELECT id, label, code, created_at FROM links WHERE id=? AND brand_id=?', row.link_id, ctx.brand)
  if (!link) return null
  return {
    label: link.label,
    posts: ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM posts WHERE link_id=? AND brand_id=? AND delivery='live' AND deleted_at IS NULL", link.id, ctx.brand)!.n,
    ...throughLink(ctx, link.id, { from: dayOf(row.live_at), to: dayOf(ctx.now) }),
  }
}

function campaignOf(ctx: Ctx, row: Row): PostReport['campaign'] {
  if (!row.campaign_id || !row.campaign_code) return null
  const span = { from: dayOf(row.live_at), to: dayOf(ctx.now) }
  const links = ctx.db.all<{ id: string }>('SELECT id FROM links WHERE campaign_id=? AND brand_id=?', row.campaign_id, ctx.brand)
  const since = countedSince(ctx)
  const byLink = siteValues(ctx, span).byLink
  const visits = since && since <= span.from && links.length ? links.reduce((s, l) => s + (byLink.get(l.id)?.visits ?? 0), 0) : null
  const money = knownFrom(ctx, span) ? allowed(ctx, moneyByCampaign(ctx, span).get(row.campaign_id)!.values) : {}
  return { id: row.campaign_id, code: row.campaign_code, name: row.campaign_name, values: { ...completed({ ...money, visits }) }, links: links.length }
}
