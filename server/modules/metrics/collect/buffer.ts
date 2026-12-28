import type { MetricKey } from '../../../../shared/metrics.ts'
import { DAY, HOUR, dayOf } from '../../../../shared/time.ts'
import { finder } from '../match.ts'
import { reports } from '../grid.ts'
import { Basket, Trouble, base, call, count, playsOf, waitOf, type Collector, type Visit } from './net.ts'

/**
 * Buffer passes on the numbers of single posts. It has no followers, no account numbers and no history, and it writes 0 both for
 * "none" and for "not reported". So a 0 only counts when the network reports this number and the post has other numbers.
 */
const QUERY = `query Posts($after: String, $input: PostsInput!) {
  posts(first: 20, after: $after, input: $input) {
    edges { node { id text dueAt channelId metrics { type name value unit } metricsUpdatedAt } }
    pageInfo { endCursor hasNextPage }
  }
}`
const NAMES: Record<string, MetricKey> = { reactions: 'likes', likes: 'likes', comments: 'comments', reach: 'reach', impressions: 'impressions', views: 'views', clicks: 'clicks', saves: 'saves', follows: 'follows' }
const PASSED_ON = ['shares', 'reposts', 'quotes']
const PAGES = 15

type Node = { id: string; text?: string; dueAt?: string; metrics?: { type: string; value: number; unit?: string }[]; metricsUpdatedAt?: string | null }

async function page(visit: Visit, organizationId: string, after: string | null): Promise<{ nodes: Node[]; next: string | null }> {
  const { status, headers, body } = await call(base(visit.app, 'buffer', 'https://api.buffer.com/graphql'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${visit.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { after, input: { organizationId, filter: { status: ['sent'], channelIds: [visit.channel] } } } }),
  })
  if (status === 401) throw new Trouble('key')
  if (status === 403) throw new Trouble('rights')
  if (status === 429) throw new Trouble('busy', '', waitOf(headers, visit.now))
  if (status >= 500) throw new Trouble('silent')
  const error = body?.errors?.[0]
  if (error) {
    const code = String(error.extensions?.code ?? '')
    throw new Trouble(/UNAUTH/i.test(code) ? 'key' : /FORBID/i.test(code) ? 'rights' : /RATE|THROTTL/i.test(code) ? 'busy' : 'refused', String(error.message ?? '').slice(0, 200))
  }
  const posts = body?.data?.posts
  if (!Array.isArray(posts?.edges)) throw new Trouble('silent', 'no posts in the answer')
  return { nodes: posts.edges.map((e: any) => e?.node).filter(Boolean), next: posts.pageInfo?.hasNextPage ? posts.pageInfo.endCursor : null }
}

/** One post of Buffer as our numbers. Unknown types are ignored, because Buffer adds and removes them. */
export function readMetrics(platform: string, metrics: { type: string; value: number }[]): Partial<Record<MetricKey, number>> {
  const raw = new Map(metrics.map((m) => [m.type, count(m.value)]))
  const known = [...raw].some(([type, value]) => value !== null && value > 0 && type !== 'engagementRate')
  if (!known) return {}
  const out: Partial<Record<MetricKey, number>> = {}
  const keep = (key: MetricKey, value: number | null | undefined) => {
    if (value == null || (value === 0 && !reports(platform, key))) return
    out[key] = value
  }
  for (const [type, value] of raw) {
    const key = NAMES[type]
    if (key && !(type === 'likes' && raw.has('reactions'))) keep(key, value)
  }
  const passed = PASSED_ON.map((t) => raw.get(t)).filter((v): v is number => v != null)
  if (passed.length) keep('shares', passed.reduce((s, v) => s + v, 0))
  // Minutes and seconds, as Buffer documents them.
  const total = raw.get('totalTimeWatched') ? raw.get('totalTimeWatched')! * 60_000 : null
  const average = raw.get('averageTimeWatched') ? raw.get('averageTimeWatched')! * 1000 : null
  if (total !== null) {
    out.watch_ms = total
    const plays = playsOf(total, average)
    if (plays !== null) out.plays = plays
  }
  return out
}

export const buffer: Collector = {
  id: 'buffer',
  provider: 'buffer',
  platforms: ['instagram', 'facebook', 'tiktok', 'youtube', 'threads', 'linkedin', 'x'],
  source: 'buffer',
  again: 1,
  history: 90,
  stretch: 90,
  accounts: false,
  each: false,
  async read(visit) {
    const channels: { id: string; organizationId?: string }[] = visit.info.channels ?? []
    const organizationId = channels.find((c) => c.id === visit.channel)?.organizationId ?? visit.info.organizations?.[0]?.id
    if (!organizationId) throw new Trouble('gone', 'channel without an organization')
    const basket = new Basket(visit)
    const find = finder(visit.posts)
    const oldest = visit.now - 90 * DAY
    const days = new Set<string>()
    let read = 0
    let old = 0
    let after: string | null = null
    for (let i = 0; i < PAGES && visit.app.now() < visit.until; i++) {
      const { nodes, next } = await page(visit, organizationId, after)
      let beyond = nodes.length > 0
      for (const node of nodes) {
        const at = node.dueAt ? Date.parse(node.dueAt) : NaN
        if (!Number.isFinite(at) || at >= oldest) beyond = false
        const post = find({ id: node.id, at: Number.isFinite(at) ? at : null, text: node.text })
        if (!post || !Array.isArray(node.metrics)) continue
        const seen = node.metricsUpdatedAt ? Date.parse(node.metricsUpdatedAt) : visit.now
        // A value belongs to the day on which Buffer read it, not to the day on which we asked Buffer.
        const day = dayOf(Number.isFinite(seen) ? Math.min(seen, visit.now) : visit.now)
        if (visit.now - seen > 36 * HOUR) old++
        const values = Object.entries(readMetrics(visit.account.platform, node.metrics))
        for (const [metric, value] of values) basket.post(post.id, metric, day, value)
        if (values.length) read++, days.add(day)
      }
      after = next
      if (!next || beyond) break
    }
    return {
      points: basket.points,
      days: [...days].sort().map((day) => ({ day, part: day >= dayOf(visit.now) })),
      notes: old && old >= read / 2 ? ['Buffer has not refreshed these numbers for more than a day.'] : [],
      posts: { read, due: visit.posts.length },
    }
  },
}
