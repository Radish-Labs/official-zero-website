import { createHmac } from 'node:crypto'
import { addDays, dayOf, daysFrom, DAY, type Day } from '../../../../shared/time.ts'
import { dayIn, momentIn } from '../../../../shared/csv.ts'
import type { MetricKey } from '../../../../shared/metrics.ts'
import { assign, type Clue } from '../match.ts'
import { Basket, Trouble, base, call, count, playsOf, query, waitOf, type Collector, type Found, type Visit } from './net.ts'

/** Instagram and Facebook Pages, through Meta's Graph API. Days are the days in California, as Meta counts them. */
const VERSION = 'v27.0'
const PLACE = 'America/Los_Angeles' as const
const seconds = (day: Day) => Math.floor(momentIn(PLACE, day, '00:00') / 1000)
/** `end_time` is the moment at which a day ends, so the day is the one just before it. */
const dayBefore = (end: string) => dayIn(PLACE, Date.parse(end.replace(/\+0000$/, 'Z')) - 60_000)

const BUSY = new Set([4, 17, 32, 613])
/** Shows Meta that a question comes from our server and not from somebody who only has the key. An app can insist on it. */
function proofOf(visit: Visit) {
  const secret = (visit.app.config as { apps?: { facebook?: { secret?: string } } }).apps?.facebook?.secret
  return secret ? createHmac('sha256', secret).update(visit.token).digest('hex') : undefined
}
/** "Nothing to show" is an answer. It never becomes a zero. */
const NOTHING = Symbol('nothing')
async function graph(visit: Visit, path: string, params: Record<string, string | number | undefined>): Promise<any | typeof NOTHING> {
  const address = base(visit.app, ['facebook', 'meta'], 'https://graph.facebook.com')
  const { status, headers, body } = await call(`${address}/${VERSION}/${path}?${query({ ...params, appsecret_proof: proofOf(visit) })}`, { headers: { Authorization: `Bearer ${visit.token}` } })
  const error = body?.error
  if (!error) {
    if (status >= 400) throw new Trouble('silent')
    return body
  }
  const code = Number(error.code)
  const said = String(error.message ?? '').slice(0, 200)
  if (code === 190 || status === 401) throw new Trouble('key', said)
  if (BUSY.has(code) || (code >= 80000 && code <= 80014) || status === 429) throw new Trouble('busy', said, waitOf(headers, visit.now, 60 * 60_000))
  if (code === 10 && /not enough viewers/i.test(said)) return NOTHING
  if (code === 10 || code === 200 || code === 3) throw new Trouble('rights', said)
  if (code === 100 && Number(error.error_subcode) === 33) throw new Trouble('gone', said)
  if (code === 100) throw new Trouble('refused', said)
  throw new Trouble('silent', said)
}

type Item = { name: string; values?: { value: unknown; end_time?: string }[]; total_value?: { value: unknown } }
/**
 * One name that Meta does not know makes the whole question fail. So the names are asked together first, and one by one when that
 * is refused. What is refused then is simply not known.
 */
async function insights(visit: Visit, id: string, metrics: string[], params: Record<string, string | number | undefined>): Promise<Item[]> {
  try {
    const body = await graph(visit, `${id}/insights`, { metric: metrics.join(','), ...params })
    return body === NOTHING ? [] : (body.data ?? [])
  } catch (error) {
    if (!(error instanceof Trouble) || error.why !== 'refused' || metrics.length === 1) {
      if (error instanceof Trouble && error.why === 'refused') return []
      throw error
    }
    const out: Item[] = []
    for (const metric of metrics) out.push(...(await insights(visit, id, [metric], params)))
    return out
  }
}
const single = (items: Item[], name: string) => {
  const item = items.find((i) => i.name === name)
  return count(item?.values?.[0]?.value ?? item?.total_value?.value)
}

/** Which post of the network is which post of ours. Asks for lists of 50 until the posts are older than ours. */
async function listed(visit: Visit, path: string, fields: string, read: (row: any) => { id: string; url: string; at: number; text: string; kind: string }) {
  const all: { id: string; url: string; at: number; text: string; kind: string }[] = []
  const oldest = Math.min(...visit.posts.map((p) => p.bornAt)) - DAY
  let after: string | undefined
  for (let i = 0; i < 12 && visit.posts.length && visit.app.now() < visit.until; i++) {
    const body = await graph(visit, path, { fields, limit: 50, after })
    if (body === NOTHING) break
    const rows = (body.data ?? []).map(read)
    all.push(...rows)
    after = body.paging?.next ? body.paging?.cursors?.after : undefined
    if (!after || !rows.length || rows.at(-1)!.at < oldest) break
  }
  return assign(visit.posts, all.map(({ url, id, at, text }): Clue => ({ url, id, at, text }))).flatMap(({ post }, i) => (post ? [{ post, id: all[i].id, kind: all[i].kind }] : []))
}

const seriesOf = (basket: Basket, items: Item[], names: Record<string, MetricKey>, from: Day, to: Day, levels: MetricKey[] = []) => {
  const days = new Set<Day>()
  for (const item of items) {
    const metric = names[item.name]
    if (!metric) continue
    for (const { value, end_time } of item.values ?? []) {
      const day = end_time ? dayBefore(end_time) : null
      if (!day || day < from || day > to || count(value) === null) continue
      levels.includes(metric) ? basket.level(metric, day, value) : basket.day(metric, day, value)
      days.add(day)
    }
  }
  return days
}
const finish = (visit: Visit, days: Set<Day>, again: number) => [...days].sort().map((day) => ({ day, part: day > addDays(dayIn(PLACE, visit.now), -again) }))

export const instagram: Collector = {
  id: 'instagram',
  provider: 'instagram',
  platforms: ['instagram'],
  source: 'meta',
  again: 3,
  history: 88,
  stretch: 28,
  accounts: true,
  each: true,
  async read(visit): Promise<Found> {
    const basket = new Basket(visit)
    const notes: string[] = []
    const today = dayOf(visit.now)
    const me = await graph(visit, visit.channel, { fields: 'followers_count,username' })
    if (me !== NOTHING) basket.level('followers', today, me.followers_count)

    const range = { since: seconds(visit.from), until: seconds(addDays(visit.to, 1)) }
    const days = seriesOf(basket, await insights(visit, visit.channel, ['reach'], { period: 'day', ...range }), { reach: 'reach' }, visit.from, visit.to)
    // New followers per day only exist for the last 30 days, and only above 100 followers.
    if (visit.from >= addDays(dayIn(PLACE, visit.now), -29)) seriesOf(basket, await insights(visit, visit.channel, ['follower_count'], { period: 'day', ...range }), { follower_count: 'follows' }, visit.from, visit.to)
    // Meta only gives these as one total, so every day is one question.
    const names: Record<string, MetricKey> = { views: 'views', likes: 'likes', comments: 'comments', shares: 'shares', saves: 'saves', total_interactions: 'interactions', profile_views: 'profile_visits', website_clicks: 'clicks' }
    let names2 = Object.keys(names)
    for (const day of daysFrom(visit.from, visit.to).reverse()) {
      if (visit.app.now() > visit.until) break
      const items = await insights(visit, visit.channel, names2, { metric_type: 'total_value', period: 'day', since: seconds(day), until: seconds(addDays(day, 1)) })
      // What Meta refused once today it refuses for every other day as well.
      if (items.length) names2 = names2.filter((n) => items.some((i) => i.name === n))
      for (const item of items) {
        const value = count(item.total_value?.value ?? item.values?.[0]?.value)
        if (names[item.name] && value !== null) basket.day(names[item.name], day, value), days.add(day)
      }
    }
    // The people of 7 and of 28 days, counted by Meta itself.
    for (const [period, size] of [['week', 7], ['days_28', 28]] as const) {
      const items = await insights(visit, visit.channel, ['reach'], { period, since: seconds(addDays(visit.to, -2)), until: seconds(addDays(visit.to, 1)) })
      for (const { value, end_time } of items.find((i) => i.name === 'reach')?.values ?? []) if (end_time) basket.day(`reach:${size}`, dayBefore(end_time), value)
    }
    if (!days.size) notes.push('Instagram gave no daily numbers. It needs a business or creator account, and some numbers need 100 followers.')

    const found = await listed(visit, `${visit.channel}/media`, 'id,permalink,timestamp,caption,media_product_type', (r) => ({ id: String(r.id), url: r.permalink ?? '', at: Date.parse(r.timestamp), text: r.caption ?? '', kind: r.media_product_type ?? '' }))
    let read = 0
    for (const { post, id, kind } of found) {
      if (visit.app.now() > visit.until) break
      const items = await insights(visit, id, kind === 'STORY' ? ['views', 'reach', 'shares', 'total_interactions'] : ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions'], {})
      const map: Record<string, MetricKey> = { views: 'views', reach: 'reach', likes: 'likes', comments: 'comments', saved: 'saves', shares: 'shares', total_interactions: 'interactions' }
      for (const [name, metric] of Object.entries(map)) basket.post(post.id, metric, today, single(items, name))
      if (kind === 'REELS') {
        const watch = await insights(visit, id, ['ig_reels_avg_watch_time', 'ig_reels_video_view_total_time'], {})
        const total = single(watch, 'ig_reels_video_view_total_time')
        basket.post(post.id, 'watch_ms', today, total)
        basket.post(post.id, 'plays', today, playsOf(total, single(watch, 'ig_reels_avg_watch_time')))
      }
      if (items.length) read++
    }
    return { points: basket.points, days: finish(visit, days, 2), notes, posts: { read, due: visit.posts.length } }
  },
}

export const facebook: Collector = {
  id: 'facebook',
  provider: 'facebook',
  platforms: ['facebook'],
  source: 'meta',
  again: 3,
  history: 360,
  stretch: 88,
  accounts: true,
  each: true,
  async read(visit): Promise<Found> {
    const basket = new Basket(visit)
    const notes: string[] = []
    const today = dayOf(visit.now)
    const page = await graph(visit, visit.channel, { fields: 'followers_count' })
    if (page !== NOTHING) basket.level('followers', today, page.followers_count)
    const range = { period: 'day', since: visit.from, until: addDays(visit.to, 1) }
    const items = await insights(visit, visit.channel, ['page_media_view', 'page_total_media_view_unique', 'page_post_engagements', 'page_follows', 'page_daily_follows_unique', 'page_daily_unfollows_unique', 'page_views_total'], range)
    const days = seriesOf(basket, items, { page_media_view: 'views', page_total_media_view_unique: 'reach', page_post_engagements: 'interactions', page_follows: 'followers', page_daily_follows_unique: 'follows', page_daily_unfollows_unique: 'unfollows', page_views_total: 'profile_visits' }, visit.from, visit.to, ['followers'])
    for (const [period, size] of [['week', 7], ['days_28', 28]] as const) {
      const whole = await insights(visit, visit.channel, ['page_total_media_view_unique'], { period, since: addDays(visit.to, -2), until: addDays(visit.to, 1) })
      for (const { value, end_time } of whole[0]?.values ?? []) if (end_time) basket.day(`reach:${size}`, dayBefore(end_time), value)
    }
    if (!days.size) notes.push('Facebook gave no daily numbers. It only shows them for Pages with at least 100 likes.')

    const found = await listed(visit, `${visit.channel}/published_posts`, 'id,permalink_url,created_time,message', (r) => ({ id: String(r.id), url: r.permalink_url ?? '', at: Date.parse(r.created_time), text: r.message ?? '', kind: '' }))
    let read = 0
    for (const { post, id } of found) {
      if (visit.app.now() > visit.until) break
      const list = await insights(visit, id, ['post_media_view', 'post_total_media_view_unique', 'post_clicks_by_type', 'post_reactions_by_type_total', 'post_video_view_time', 'post_video_avg_time_watched'], {})
      const clicks = list.find((i) => i.name === 'post_clicks_by_type')?.values?.[0]?.value as Record<string, unknown> | undefined
      const total = single(list, 'post_video_view_time')
      basket.post(post.id, 'views', today, single(list, 'post_media_view'))
      basket.post(post.id, 'reach', today, single(list, 'post_total_media_view_unique'))
      basket.post(post.id, 'likes', today, single(list, 'post_reactions_by_type_total'))
      basket.post(post.id, 'clicks', today, clicks && typeof clicks === 'object' ? clicks['link clicks'] : null)
      // A post without a video says 0 here, which only means that there is no video.
      if (total) basket.post(post.id, 'watch_ms', today, total), basket.post(post.id, 'plays', today, playsOf(total, single(list, 'post_video_avg_time_watched')))
      const fields = await graph(visit, id, { fields: 'shares,comments.summary(true).limit(0)' })
      if (fields !== NOTHING) {
        basket.post(post.id, 'comments', today, fields.comments?.summary?.total_count)
        // The field is missing when nobody shared it, and only then.
        basket.post(post.id, 'shares', today, fields.shares?.count ?? 0)
      }
      if (list.length) read++
    }
    return { points: basket.points, days: finish(visit, days, 2), notes, posts: { read, due: visit.posts.length } }
  },
}
