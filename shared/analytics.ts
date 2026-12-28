import { METRICS, type MetricKey, type Unit, type Values } from './metrics.ts'
import { addDays, addMonths, at, daysBetween, minutesOf, monthStart, type Day } from './time.ts'
import type { Platform } from './platforms.ts'
import type { Stamp } from './types.ts'

/** The words and rules of Analytics that the server and the page share. */
export type Period = { from: Day; to: Day }
export type Compare = 'before' | 'year' | 'none'
export const COMPARE: Compare[] = ['before', 'year', 'none']

export const lengthOf = ({ from, to }: Period) => daysBetween(from, to) + 1
const monthEnd = (day: Day): Day => addDays(addMonths(monthStart(day), 1), -1)

/**
 * The period to compare with.
 * – Whole months are compared with the whole months before them, also when those are longer or shorter.
 * – A month that is still running is compared with the same days of the month before.
 * – Everything else is compared with the same number of days right before it, and so are 28 days: four weeks have the same weekdays,
 *   and the last 28 days should not get another partner on the day on which they happen to begin with a month.
 */
export function comparison(period: Period, compare: Compare): Period | null {
  if (compare === 'none') return null
  const { from, to } = period
  const wholeMonths = from === monthStart(from) && to === monthEnd(to)
  if (compare === 'year') {
    const start = addMonths(from, -12)
    return { from: start, to: wholeMonths ? monthEnd(addMonths(monthStart(to), -12)) : addMonths(to, -12) }
  }
  if (wholeMonths) {
    const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1
    return { from: addMonths(from, -months), to: addDays(from, -1) }
  }
  if (from === monthStart(from) && monthStart(from) === monthStart(to) && lengthOf(period) !== 28) return { from: addMonths(from, -1), to: addMonths(to, -1) }
  return { from: addDays(from, -lengthOf(period)), to: addDays(from, -1) }
}

/**
 * The days of two periods that can be compared: like with like. `known` and `old` are the days of each period that have numbers. `open`
 * is the day that is not over yet, or that was read halfway: half a day would always look like a fall, so it is left out on both sides,
 * and so is every day that nobody has read yet. Null when the earlier period is not known from its first to its last day, because a
 * change since days that nobody counted would be made up, and when less than half of this period is left.
 */
export function pairOf(period: Period, before: Period, known: Period | null, old: Period | null, open: Day): { now: Period; before: Period; all: boolean } | null {
  if (!known || old?.from !== before.from || old.to !== before.to) return null
  const to = known.to < open ? known.to : addDays(open, -1)
  // Whole periods are compared as a whole, also when a month has more days than the one before.
  if (known.from === period.from && to === period.to) return { now: period, before, all: true }
  const now = { from: known.from, to }
  if (now.from > now.to || lengthOf(now) * 2 < lengthOf(period)) return null
  const from = addDays(before.from, daysBetween(period.from, now.from))
  const end = addDays(from, lengthOf(now) - 1)
  return from > before.to ? null : { now, before: { from, to: end < before.to ? end : before.to }, all: false }
}

/** The part of a period that lies between two days, or null when nothing is left. */
export function cutTo(period: Period, from: Day | null, to: Day | null): Period | null {
  if (!from || !to) return null
  const cut = { from: period.from < from ? from : period.from, to: period.to > to ? to : period.to }
  return cut.from <= cut.to ? cut : null
}

/** How a value over several days, posts or accounts came together. */
export type How =
  /** Added up. */
  | 'sum'
  /** The newest value of a level, such as followers. */
  | 'last'
  /** People who were counted by the network itself for the whole period. */
  | 'period'
  /** People cannot be added, so this is the highest single value: at least this many. */
  | 'best'
  /** The highest of several lives, and exactly that: nobody asked for a sum. */
  | 'top'
  /** Worked out again from its parts. */
  | 'ratio'

export type Cell = {
  /** null: nobody reported it. Never zero. */
  value: number | null
  how: How
  /** The value of the whole period to compare with. */
  before: number | null
  /** Like with like: only the days and accounts that both periods know. This is what the change is worked out from. */
  fair: { now: number; before: number; days: number; all: boolean } | null
  /** Days of all accounts together that are in the value, and how many there could be. Both are zero for a number that comes from lives. */
  days: number
  of: number
  /** For a number that comes from lives: how many of them have it, and how many could. */
  lives?: { known: number; all: number }
  /** The accounts that are in the value. */
  from: string[]
  /** Accounts whose network does not report this at all. */
  silent: string[]
  /** For the highest value: which account and which day, or how many days in a row until that day. */
  best?: { account: string; day: Day; days?: number; until?: Day }
  /** True when this comes from the posts, because the network gives no number for the whole account. */
  posts?: boolean
  /** Accounts of which somebody typed at least one of the numbers in it. */
  typed?: string[]
  /** It has no value because nobody assigned a cost to the chosen campaign in Executive yet. */
  unassigned?: string
}
export const emptyCell = (how: How = 'sum'): Cell => ({ value: null, how, before: null, fair: null, days: 0, of: 0, from: [], silent: [] })

/** `sources`: the list of accounts and files says more, and typed numbers can be taken back there. */
export type Note = { text: string; vars?: Record<string, string | number>; level?: 'info' | 'amber'; sources?: boolean }

export type ReportAccount = {
  id: string
  platform: Platform
  handle: string
  /** The place in the list of the brand. It decides the colour, so a colour never moves to another account. */
  place: number
  archived: boolean
  provider: string | null
  /** 'ok', 'trouble', 'off' or '' when nothing is connected. */
  connection: string
  /** Days of the period with numbers. */
  known: number
  of: number
  newest: Day | null
  readAt: number | null
  sources: string[]
  /** null, and no cells: the filters leave this account out, so nobody counted. */
  posts: number | null
  cells: Partial<Record<string, Cell>>
}

export type CustomMetric = {
  id: string
  name: string
  formula: string
  unit: Unit
  good: 'up' | 'down' | ''
  note: string
  archived: boolean
  profit: boolean
  /** It mixes sales with visits, orders or customers, so its sales are only those of our own website. */
  website: boolean
  /** What to be careful about. */
  notes: string[]
  by: string
  updatedAt: number
  version: number
}

export type Report = {
  period: Period
  before: Period | null
  days: number
  today: Day
  accounts: ReportAccount[]
  totals: Record<string, Cell>
  custom: CustomMetric[]
  /** Posts that went live in the period and match the filters. */
  posts: number
  /** Numbers of whole accounts, or only of the chosen posts. */
  basis: 'accounts' | 'posts'
  /** What the filters leave over, however old it is. null when nothing limits it. */
  chosen: { posts: number | null; links: number | null }
  notes: Note[]
  strip: string[]
  readAt: number | null
  money: { at: number | null; state: 'ok' | 'part' | 'failed' | 'never'; note: string; complete: boolean; notes: Note[] }
  /** `steps`: from a visit to a paid order, all of them over the same days. */
  site: { counted: boolean; steps: { days: Period | null; values: Values } }
  options: { formats: string[]; campaigns: { id: string; code: string; name: string; archived: boolean }[] }
  /** Why there is nothing to see. */
  empty: 'accounts' | 'numbers' | null
}

export type SeriesLine = { account: string | null; values: (number | null)[]; openFrom: number | null }
export type SeriesReport = {
  metric: string
  unit: Unit
  days: Day[]
  accounts: SeriesLine[]
  together: SeriesLine | null
  before: { days: Day[]; values: (number | null)[] } | null
  /** Days on which some accounts are missing, with their names. */
  missing: Record<Day, string[]>
  /** Days on which a network changed the way it counts, and days whose numbers somebody typed. */
  marks: { day: Day; to?: Day; platform: Platform; text: string; vars?: Record<string, string | number> }[]
}

export type ContentRow = {
  id: string
  title: string
  excerpt: string
  accountId: string
  platform: Platform
  handle: string
  format: string
  liveAt: number
  liveUrl: string
  cover: { assetId: string; kind: 'image' | 'video' | 'document'; thumb: boolean } | null
  mediaCount: number
  durationMs: number | null
  campaign: { id: string; code: string; name: string } | null
  values: Partial<Record<string, number | null>>
  /** Who typed a number that no network reported. */
  typed: Partial<Record<string, Stamp>>
  /** Compared with the median of the same account and format at the same age. */
  usual: { times: number; n: number; age: number } | null
  readAt: number | null
}

export type WorksGroup = { key: string; label: string; vars?: Record<string, string | number>; n: number; times: number | null; enough: boolean }
export type Works = {
  metric: string
  period: Period
  posts: number
  /** False when some accounts only know totals of today, for example after an import. Older posts then had more time. */
  sameAge: boolean
  need: { group: number; total: number }
  sets: { id: 'format' | 'hour' | 'weekday' | 'length'; title: string; groups: WorksGroup[]; best: string | null }[]
}

export type LiveRow = {
  id: string
  title: string
  accountId: string
  platform: Platform
  handle: string
  startedAt: number
  minutes: number | null
  host: string
  campaign: { id: string; code: string; name: string } | null
  values: Partial<Record<string, number | null>>
  typed: Partial<Record<string, Stamp>>
  visits: number | null
  /** Clicks, for a link that goes to a marketplace or WhatsApp. Visits and orders are not known for those. */
  handoffs: number | null
  orders: number | null
  /** The link of this live is also used elsewhere, for example as the link in bio. Then visits and orders are at most these. */
  shared: boolean
}

export type PostReport = {
  post: ContentRow
  /** Days since posting, one value per day. */
  curves: { metric: string; ages: number[]; days: Day[]; values: (number | null)[]; usual: (number | null)[] | null; n: number }[]
  usual: Record<string, { times: number; median: number; n: number; age: number } | null>
  silent: string[]
  /** What came through the link of this post since it went live. `posts` counts the posts that share it. */
  link: { label: string; posts: number; visits: number | null; handoffs: number | null; orders: number | null; net_sales: number | null } | null
  campaign: { id: string; code: string; name: string; values: Partial<Record<string, number | null>>; links: number } | null
  /** What was typed for this post and still counts, the newest first. Each set can be taken back. */
  typed: { run: number; at: number; day: Day; by: Stamp; keys: MetricKey[] }[]
}

/* ---- Small calculations ---- */

export function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Fewer posts than this say nothing about a group. */
export const ENOUGH = { group: 5, total: 12, usual: 5 }

export type Part = { key: string; label: string; vars?: Record<string, string | number> }
/** Parts of the day in Jakarta. */
export const HOURS: (Part & { from: number; to: number })[] = [
  { key: 'morning', label: 'Morning, 05–10', from: 5, to: 10 },
  { key: 'noon', label: 'Midday, 10–14', from: 10, to: 14 },
  { key: 'afternoon', label: 'Afternoon, 14–18', from: 14, to: 18 },
  { key: 'evening', label: 'Evening, 18–22', from: 18, to: 22 },
  { key: 'night', label: 'Night, 22–05', from: 22, to: 29 },
]
export function hourPart(ms: number): string {
  const hour = minutesOf(ms) / 60
  return HOURS.find((p) => (hour >= p.from && hour < p.to) || (hour + 24 >= p.from && hour + 24 < p.to))!.key
}
export const LENGTHS: (Part & { to: number })[] = [
  { key: 'tiny', label: 'Up to 15 seconds', to: 15_500 },
  { key: 'short', label: '15 to 30 seconds', to: 30_500 },
  { key: 'middle', label: '30 to 60 seconds', to: 60_500 },
  { key: 'long', label: 'More than 1 minute', to: Infinity },
]
export const lengthPart = (ms: number) => LENGTHS.find((p) => ms <= p.to)!.key

/** A jump on these days is a new way of counting, not growth. */
export const COUNTING_CHANGES: { platform: Platform; day: Day; metrics: MetricKey[]; text: string }[] = [
  { platform: 'youtube', day: '2026-08-27', metrics: ['views', 'plays'], text: 'YouTube counts views from the first frame since 27 August 2026.' },
  { platform: 'youtube', day: '2026-11-16', metrics: ['views', 'plays', 'watch_ms'], text: 'YouTube also counts people who watch together since 16 November 2026.' },
]

/** Numbers that only lives have. They come from the lives of a period and never from the days of an account. */
export const STREAM_KEYS: MetricKey[] = ['live_viewers', 'live_peak', 'live_minutes', 'est_orders', 'est_sales']
export const isStreamKey = (key: string) => (STREAM_KEYS as string[]).includes(key)
/** Only a single post has these, and nothing puts the ones of two posts together. So they are no number of a period. */
export const SINGLE_KEYS: MetricKey[] = ['retention']
/** Costs, and what is worked out from them, belong to campaigns. A link brings visits, orders and sales, and it has no costs of its own. */
export const COST_KEYS: MetricKey[] = ['ad_spend', 'campaign_costs', 'product_cost', 'packing', 'variable_costs', 'contribution', 'cost_per_order', 'cac', 'roas', 'margin']

/** The numbers in the order in which people look for them. */
export const GROUPS: { id: string; label: string; keys: MetricKey[] }[] = [
  { id: 'people', label: 'People', keys: ['reach', 'followers', 'growth', 'follows', 'unfollows', 'profile_visits'] },
  { id: 'content', label: 'Content', keys: ['views', 'impressions', 'interactions', 'engagement', 'likes', 'comments', 'shares', 'saves', 'clicks', 'ctr'] },
  { id: 'video', label: 'Video', keys: ['watch_ms', 'avg_watch_ms', 'plays', 'completion', 'completions', 'retention'] },
  { id: 'live', label: 'Live streams', keys: STREAM_KEYS },
  { id: 'site', label: 'Website', keys: ['visits', 'carts', 'checkouts', 'handoffs', 'cart_rate', 'order_rate'] },
  { id: 'money', label: 'Orders and money', keys: ['orders', 'new_customers', 'repeat_customers', 'net_sales', 'aov', 'refunds', 'ad_spend', 'campaign_costs', 'cost_per_order', 'cac', 'roas', 'product_cost', 'packing', 'variable_costs', 'contribution', 'margin'] },
]
export const DEFAULT_STRIP: string[] = ['views', 'reach', 'interactions', 'growth', 'visits', 'orders', 'net_sales']
export const STRIP_MAX = 8

/** A page with more posts than this is slow on a phone. The file for Excel holds all of them. */
export const POSTS_SHOWN = 500
/** Numbers that a single post can have. */
export const POST_KEYS: MetricKey[] = ['views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves', 'interactions', 'clicks', 'watch_ms', 'plays', 'completions', 'retention', 'follows', 'profile_visits']
/** What is worked out from them, for a post as well as for an account. */
export const POST_RATES: MetricKey[] = ['engagement', 'ctr', 'avg_watch_ms', 'completion']
/** Numbers of a whole account. */
export const ACCOUNT_KEYS: MetricKey[] = ['views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves', 'interactions', 'clicks', 'watch_ms', 'plays', 'completions', 'followers', 'follows', 'unfollows', 'growth', 'profile_visits']
export const SITE_KEYS: MetricKey[] = ['visits', 'carts', 'checkouts', 'handoffs']
export const MONEY_KEYS: MetricKey[] = ['orders', 'new_customers', 'repeat_customers', 'net_sales', 'refunds', 'ad_spend', 'campaign_costs', 'product_cost', 'packing', 'variable_costs', 'contribution']
export const LIVE_KEYS: MetricKey[] = ['live_viewers', 'live_peak', 'live_minutes', 'views', 'likes', 'comments', 'shares', 'follows', 'est_orders', 'est_sales']

export const isProfitKey = (key: string) => !!METRICS[key as MetricKey]?.profit

/** What a share of the step before looks like as a change: 0.12 means 12% more. */
export const changeOf = (now: number | null | undefined, before: number | null | undefined) => (now == null || before == null || before === 0 ? null : (now - before) / Math.abs(before))

/** The moment at which a day in Jakarta is over. */
export const endOf = (day: Day) => at(addDays(day, 1))
