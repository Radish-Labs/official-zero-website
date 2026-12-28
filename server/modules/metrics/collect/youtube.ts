import { addDays, dayOf, daysFrom, type Day } from '../../../../shared/time.ts'
import { dayIn } from '../../../../shared/csv.ts'
import { postKey } from '../match.ts'
import { Basket, Trouble, base, call, count, query, waitOf, type Collector, type Found, type Visit } from './net.ts'

/** YouTube has two services: one with totals for each video, and one with numbers per day. Days are the days in California. */
const PLACE = 'America/Los_Angeles' as const

async function google(visit: Visit, address: string, path: string, params: Record<string, string>): Promise<any> {
  const { status, headers, body } = await call(`${address}${path}?${query(params)}`, { headers: { Authorization: `Bearer ${visit.token}` } })
  if (status < 400) return body
  const reason = String(body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? '')
  const said = String(body?.error?.message ?? '').slice(0, 200)
  if (status === 401) throw new Trouble('key', said)
  if (status === 429 || /quota|rateLimit/i.test(reason)) throw new Trouble('busy', said, waitOf(headers, visit.now, /quota/i.test(reason) ? 6 * 3600_000 : 15 * 60_000))
  if (status === 403) throw new Trouble('rights', said)
  if (status === 404) throw new Trouble('gone', said)
  if (status === 400) throw new Trouble('refused', said)
  throw new Trouble('silent', said)
}
const data = (visit: Visit, what: string, params: Record<string, string>) => google(visit, base(visit.app, ['youtube'], 'https://youtube.googleapis.com'), '/youtube/v3/' + what, params)

/**
 * Rows by the name of their column, because the order of the columns is not promised. The totals of the videos come from the other
 * service, so a no from this one is written down and the visit goes on.
 */
async function analytics(visit: Visit, notes: string[], params: Record<string, string>): Promise<Record<string, unknown>[]> {
  const address = base(visit.app, ['youtube_analytics', 'youtube'], 'https://youtubeanalytics.googleapis.com')
  let body: any
  try {
    body = await google(visit, address, '/v2/reports', { ids: 'channel==' + visit.channel, ...params })
  } catch (error) {
    if (!(error instanceof Trouble) || !['refused', 'rights'].includes(error.why)) throw error
    const note = error.why === 'rights' ? 'This connection may not read numbers. Connect the account again and allow insights.' : 'YouTube gave no numbers per day. Only the totals of the posts were read.'
    if (!notes.includes(note)) notes.push(note)
    return []
  }
  const names: string[] = (body?.columnHeaders ?? []).map((h: any) => String(h?.name))
  return (body?.rows ?? []).map((row: unknown[]) => Object.fromEntries(names.map((n, i) => [n, row[i]])))
}

export const youtube: Collector = {
  id: 'youtube',
  provider: 'youtube',
  platforms: ['youtube'],
  source: 'youtube',
  again: 5,
  history: 365,
  stretch: 180,
  accounts: true,
  each: false,
  async read(visit): Promise<Found> {
    const basket = new Basket(visit)
    const notes: string[] = []
    const today = dayOf(visit.now)
    const channel = (await data(visit, 'channels', { part: 'statistics', mine: 'true' }))?.items?.[0]
    if (!channel) throw new Trouble('gone')
    // Rounded by YouTube to three digits. It shows the size; growth comes from the people won and lost.
    if (!channel.statistics?.hiddenSubscriberCount) basket.level('followers', today, channel.statistics?.subscriberCount)

    const days = new Set<Day>()
    const names: Record<string, string> = { views: 'views', engagedViews: 'plays', subscribersGained: 'follows', subscribersLost: 'unfollows', likes: 'likes', comments: 'comments', shares: 'shares' }
    const rows = await analytics(visit, notes, { startDate: visit.from, endDate: visit.to, metrics: [...Object.keys(names), 'estimatedMinutesWatched'].join(','), dimensions: 'day', sort: 'day' })
    for (const row of rows) {
      const day = String(row.day)
      if (day < visit.from || day > visit.to) continue
      for (const [name, metric] of Object.entries(names)) basket.day(metric, day, row[name])
      const minutes = count(row.estimatedMinutesWatched)
      if (minutes !== null) basket.day('watch_ms', day, minutes * 60_000)
      days.add(day)
    }
    if (!rows.length && !notes.length) notes.push('YouTube has no numbers for these days yet. They arrive two to three days later.')

    const ids = new Map(visit.posts.map((p) => [postKey(p.url) || p.externalId, p] as const).filter(([id]) => /^[\w-]{11}$/.test(id)))
    let read = 0
    const all = [...ids.keys()]
    for (let i = 0; i < all.length && visit.app.now() < visit.until; i += 50) {
      const part = all.slice(i, i + 50)
      const body = await data(visit, 'videos', { part: 'statistics', id: part.join(',') })
      for (const video of body?.items ?? []) {
        const post = ids.get(String(video.id))
        if (!post) continue
        // A missing count is hidden or switched off by the channel. It is not zero.
        basket.post(post.id, 'views', today, video.statistics?.viewCount)
        basket.post(post.id, 'likes', today, video.statistics?.likeCount)
        basket.post(post.id, 'comments', today, video.statistics?.commentCount)
        read++
      }
      const oldest = Math.min(...part.map((id) => ids.get(id)!.bornAt))
      const extra = await analytics(visit, notes, { startDate: addDays(dayIn(PLACE, oldest), -1), endDate: dayIn(PLACE, visit.now), metrics: 'engagedViews,estimatedMinutesWatched,averageViewPercentage,shares,subscribersGained', dimensions: 'video', filters: `video==${part.join(',')}`, maxResults: '200', sort: '-estimatedMinutesWatched' })
      for (const row of extra) {
        const post = ids.get(String(row.video))
        if (!post) continue
        basket.post(post.id, 'plays', today, row.engagedViews)
        basket.post(post.id, 'watch_ms', today, row.estimatedMinutesWatched, 60_000)
        basket.post(post.id, 'retention', today, row.averageViewPercentage, 0.01)
        basket.post(post.id, 'shares', today, row.shares)
        basket.post(post.id, 'follows', today, row.subscribersGained)
      }
    }
    const final = addDays(dayIn(PLACE, visit.now), -3)
    return { points: basket.points, days: daysFrom(visit.from, visit.to).filter((d) => days.has(d)).map((day) => ({ day, part: day > final })), notes, posts: { read, due: visit.posts.length } }
  },
}
