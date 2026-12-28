import { DAY, addDays, dayOf, daysFrom, type Day } from '../../../../shared/time.ts'
import { dayIn } from '../../../../shared/csv.ts'
import { assign } from '../match.ts'
import { Basket, Trouble, base, call, count, playsOf, query, waitOf, type Collector, type Found, type Visit } from './net.ts'

/** TikTok's Accounts API. Mistakes arrive as a normal answer with a code. Days are UTC days. */
async function tiktok(visit: Visit, path: string, params: Record<string, string | number | undefined>): Promise<any> {
  const { status, headers, body } = await call(`${base(visit.app, ['tiktok'], 'https://business-api.tiktok.com/open_api/v1.3')}${path}?${query({ business_id: visit.channel, ...params })}`, { headers: { 'Access-Token': visit.token } })
  if (status === 429) throw new Trouble('busy', '', waitOf(headers, visit.now))
  if (status >= 500 || !body) throw new Trouble('silent')
  const code = Number(body.code)
  if (code === 0) return body.data ?? {}
  const said = String(body.message ?? '').slice(0, 200)
  if (code === 40105 || code === 40102 || code === 40104 || status === 401) throw new Trouble('key', said)
  if (code === 40100 || code === 40133) throw new Trouble('busy', said, waitOf(headers, visit.now))
  if (code === 40001) throw new Trouble('rights', said)
  if (code >= 50000) throw new Trouble('silent', said)
  throw new Trouble('refused', said)
}

const DAILY: Record<string, string> = { video_views: 'views', unique_video_views: 'reach', profile_views: 'profile_visits', likes: 'likes', comments: 'comments', shares: 'shares', daily_new_followers: 'follows', daily_lost_followers: 'unfollows' }
const BASIC = ['item_id', 'create_time', 'share_url', 'caption', 'video_views', 'likes', 'comments', 'shares', 'favorites']
const WATCH = ['reach', 'total_time_watched', 'average_time_watched', 'full_video_watched_rate']

export const tiktokAccounts: Collector = {
  id: 'tiktok',
  provider: 'tiktok',
  platforms: ['tiktok'],
  source: 'tiktok',
  again: 4,
  history: 59,
  // Today and the 59 days before it: everything that TikTok remembers fits into one visit.
  stretch: 60,
  accounts: true,
  each: false,
  async read(visit): Promise<Found> {
    const basket = new Basket(visit)
    const notes: string[] = []
    const today = dayOf(visit.now)
    const profile = await tiktok(visit, '/business/get/', { fields: JSON.stringify(['followers_count', ...Object.keys(DAILY)]), start_date: visit.from, end_date: visit.to })
    basket.level('followers', today, profile.followers_count)
    const days = new Set<Day>()
    for (const row of profile.metrics ?? []) {
      const day = String(row.date ?? '').slice(0, 10)
      if (day < visit.from || day > visit.to) continue
      let any = false
      for (const [name, metric] of Object.entries(DAILY)) if (count(row[name]) !== null) basket.day(metric, day, row[name]), (any = true)
      if (any) days.add(day)
    }

    const oldest = visit.posts.length ? Math.min(...visit.posts.map((p) => p.bornAt)) - DAY : Infinity
    let fields = [...BASIC, ...WATCH]
    let cursor: number | undefined
    const all: any[] = []
    for (let i = 0; i < 20 && visit.posts.length && visit.app.now() < visit.until; i++) {
      let page: any
      try {
        page = await tiktok(visit, '/business/video/list/', { fields: JSON.stringify(fields), max_count: 20, cursor })
      } catch (error) {
        // Without the permission for watch time the whole question is refused. The other numbers are still welcome.
        if (!(error instanceof Trouble) || !['refused', 'rights'].includes(error.why) || fields.length === BASIC.length) throw error
        fields = BASIC
        notes.push('TikTok does not allow this connection to read watch time and reach of videos.')
        page = await tiktok(visit, '/business/video/list/', { fields: JSON.stringify(fields), max_count: 20, cursor })
      }
      const videos: any[] = page.videos ?? []
      all.push(...videos)
      cursor = page.cursor
      if (!page.has_more || !videos.length || Number(videos.at(-1)?.create_time) * 1000 < oldest) break
    }
    let read = 0
    assign(visit.posts, all.map((v) => ({ url: v.share_url, id: String(v.item_id ?? ''), at: Number(v.create_time) * 1000 || null, text: v.caption }))).forEach(({ post }, i) => {
      if (!post) return
      const v = all[i]
      for (const [name, metric] of [['video_views', 'views'], ['likes', 'likes'], ['comments', 'comments'], ['shares', 'shares'], ['favorites', 'saves'], ['reach', 'reach']] as const) basket.post(post.id, metric, today, v[name])
      const [total, average, rate] = [count(v.total_time_watched), count(v.average_time_watched), count(v.full_video_watched_rate)]
      const plays = playsOf(total, average)
      basket.post(post.id, 'watch_ms', today, total, 1000)
      basket.post(post.id, 'plays', today, plays)
      // Nobody has confirmed the scale of this rate, so anything above 1 is left out.
      if (plays !== null && rate !== null && rate >= 0 && rate <= 1) basket.post(post.id, 'completions', today, Math.round(plays * rate))
      read++
    })
    const final = addDays(dayIn('UTC', visit.now), -2)
    return { points: basket.points, days: daysFrom(visit.from, visit.to).filter((d) => days.has(d)).map((day) => ({ day, part: day > final })), notes, posts: { read, due: visit.posts.length } }
  },
}
