/**
 * Every number the dashboard knows, with its meaning and how it may be added up. Screens, exports, custom formulas and the tools for
 * Claude and ChatGPT all read this one list, so a word means the same thing everywhere.
 */
export type Unit = 'number' | 'percent' | 'idr' | 'ms' | 'times'
export type MetricSource = 'platform' | 'site' | 'executive' | 'derived'

export type MetricDef = {
  label: string
  /** One plain sentence. It shows when somebody asks what the word means. */
  about: string
  unit: Unit
  /**
   * add   – may be summed over days, posts and accounts
   * last  – a level, such as followers: the newest value counts
   * never – unique people. Two values cannot be added, because the same person can be in both
   * ratio – is worked out again from its parts, never averaged
   */
  sum: 'add' | 'last' | 'never' | 'ratio'
  good?: 'up' | 'down'
  from: MetricSource
  /** For ratios: what goes above and below the line. */
  parts?: { top: MetricKey[]; bottom: MetricKey; scale?: number }
  /** Shows product cost or margins, so it needs the profit permission. */
  profit?: boolean
  /** The networks count this themselves, each with its own rule. */
  estimate?: boolean
}

const defs = {
  views: { label: 'Views', about: 'How often a post was played or shown. The same person can count more than once, and each network counts in its own way.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  impressions: { label: 'Impressions', about: 'How often something appeared on a screen. Ads and YouTube still report this. Instagram and Facebook replaced it with views.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  reach: { label: 'Reach', about: 'How many different people saw it at least once. The network estimates this. Reach of two posts, days or networks cannot be added, because the same person can be in both.', unit: 'number', sum: 'never', good: 'up', from: 'platform' },
  likes: { label: 'Likes', about: 'Likes and other reactions.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  comments: { label: 'Comments', about: 'Comments and replies.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  shares: { label: 'Shares', about: 'How often people passed it on, including reposts and quotes.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  saves: { label: 'Saves', about: 'How often people saved it for later. Only Instagram and TikTok report this.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  interactions: { label: 'Interactions', about: 'Likes, comments, shares and saves together, as far as the network reports them.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  clicks: { label: 'Link clicks', about: 'Taps on a link, as the network counts them.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  watch_ms: { label: 'Watch time', about: 'All the time that people spent watching, added together. Repeats usually count.', unit: 'ms', sum: 'add', good: 'up', from: 'platform' },
  plays: { label: 'Plays', about: 'How often a video started. Used to work out the average watch time.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  completions: { label: 'Watched to the end', about: 'Plays that reached the end of the video.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  retention: { label: 'Average share watched', about: 'The part of a video that people watched on average. Short videos score higher. Above 100% means that people watched again.', unit: 'percent', sum: 'never', good: 'up', from: 'platform' },
  followers: { label: 'Followers', about: 'Followers on the last day that was read. Followers of two networks are not different people.', unit: 'number', sum: 'last', good: 'up', from: 'platform' },
  follows: { label: 'New followers', about: 'People who started to follow.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  unfollows: { label: 'Unfollowed', about: 'People who stopped following.', unit: 'number', sum: 'add', good: 'down', from: 'platform' },
  growth: { label: 'Follower growth', about: 'New followers minus the people who left. When a network gives no daily numbers, this is the difference between two daily readings.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  profile_visits: { label: 'Profile visits', about: 'How often people opened the profile.', unit: 'number', sum: 'add', good: 'up', from: 'platform' },
  live_viewers: { label: 'Live viewers', about: 'How many different people watched a live. The same person can watch two of them, so for several lives this is the highest one.', unit: 'number', sum: 'never', good: 'up', from: 'platform' },
  live_peak: { label: 'Most viewers at once', about: 'The highest number of people watching at the same time. For several lives, the highest of them all.', unit: 'number', sum: 'never', good: 'up', from: 'platform' },
  live_minutes: { label: 'Time on air', about: 'How long a live was on air. Several lives are added together.', unit: 'ms', sum: 'add', from: 'platform' },
  est_orders: { label: 'Orders, says the platform', about: 'Orders that a platform gives itself credit for. It can include unpaid or cancelled orders, and two platforms can claim the same one. In Analytics these come from lives; what ads claim stands on the page of their campaign.', unit: 'number', sum: 'add', good: 'up', from: 'platform', estimate: true },
  est_sales: { label: 'Sales, says the platform', about: 'The value of the orders that a platform gives itself credit for. This is not confirmed money. In Analytics it comes from lives; what ads claim stands on the page of their campaign.', unit: 'idr', sum: 'add', good: 'up', from: 'platform', estimate: true },

  visits: { label: 'Visits', about: 'Visits to our own website, with or without one of our links. One visit counts once per tab. For a campaign or an account, only visits through its links count.', unit: 'number', sum: 'add', good: 'up', from: 'site' },
  carts: { label: 'Added to cart', about: 'Visits in which somebody put something in the cart.', unit: 'number', sum: 'add', good: 'up', from: 'site' },
  checkouts: { label: 'Checkouts', about: 'Visits in which somebody finished the checkout form and an order was made. It is not paid yet.', unit: 'number', sum: 'add', good: 'up', from: 'site' },
  handoffs: { label: 'Handed over', about: 'Clicks that left for a marketplace or WhatsApp. What people buy there cannot be traced back to the click, so this is never a sale.', unit: 'number', sum: 'add', good: 'up', from: 'site' },

  orders: { label: 'Paid orders', about: 'Website orders that are paid, confirmed by Executive. An order with products of two brands counts for both, so brands cannot be added up.', unit: 'number', sum: 'add', good: 'up', from: 'executive' },
  new_customers: { label: 'New customers', about: 'Paid orders that were the first of that customer. Website orders have no phone number, so most are matched by name and this is an estimate.', unit: 'number', sum: 'add', good: 'up', from: 'executive' },
  repeat_customers: { label: 'Repeat orders', about: 'Paid orders of somebody who bought before, matched by phone or by name.', unit: 'number', sum: 'add', good: 'up', from: 'executive' },
  net_sales: { label: 'Net sales', about: 'What we receive for the products after discounts, vouchers, marketplace fees and refunds, without shipping. A brand counts every channel, a campaign or an account only the orders that it brought.', unit: 'idr', sum: 'add', good: 'up', from: 'executive' },
  refunds: { label: 'Refunds', about: 'Money that went back to customers, on the day it was booked in Executive.', unit: 'idr', sum: 'add', good: 'down', from: 'executive' },
  ad_spend: { label: 'Ad spend', about: 'Money spent on ads and the tax on them, as booked in Executive. Topping up a wallet is not spending.', unit: 'idr', sum: 'add', from: 'executive' },
  campaign_costs: { label: 'Other campaign costs', about: 'Creators, samples, printing and other marketing costs that are not ads. A brand also counts those that no campaign has.', unit: 'idr', sum: 'add', from: 'executive' },
  product_cost: { label: 'Product cost', about: 'What the sold products cost to make or buy, as Executive uses it in Profit and Loss.', unit: 'idr', sum: 'add', from: 'executive', profit: true },
  packing: { label: 'Packing', about: 'Packing cost of the sold products, with the same rule as Profit and Loss in Executive.', unit: 'idr', sum: 'add', from: 'executive', profit: true },
  variable_costs: { label: 'Other costs per order', about: 'Payment fees and other costs that grow with each order, when Executive has them. Marketplace fees are already taken off net sales, so they are never taken off twice.', unit: 'idr', sum: 'add', from: 'executive', profit: true },
  contribution: { label: 'Contribution', about: 'What is left of net sales after product cost, packing, other costs per order, ad spend and other campaign costs. Rent, salaries and other shared costs still have to be paid from it.', unit: 'idr', sum: 'add', good: 'up', from: 'derived', profit: true },

  engagement: { label: 'Interaction rate', about: 'Interactions divided by views, over the days and accounts that report both.', unit: 'percent', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['interactions'], bottom: 'views' } },
  ctr: { label: 'Click rate', about: 'Link clicks divided by impressions, over the days and accounts that report both. On YouTube it is how often people opened a video after they saw its picture, as YouTube Studio says.', unit: 'percent', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['clicks'], bottom: 'impressions' } },
  avg_watch_ms: { label: 'Average watch time', about: 'Watch time divided by plays, over the days and accounts that report both.', unit: 'ms', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['watch_ms'], bottom: 'plays' } },
  completion: { label: 'Share watched to the end', about: 'The share of plays that reached the end, over the days and accounts that report both.', unit: 'percent', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['completions'], bottom: 'plays' } },
  cart_rate: { label: 'Visit to cart', about: 'The share of visits in which something went into the cart.', unit: 'percent', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['carts'], bottom: 'visits' } },
  order_rate: { label: 'Visit to paid order', about: 'Paid orders divided by visits, over the days that both know.', unit: 'percent', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['orders'], bottom: 'visits' } },
  cost_per_order: { label: 'Cost per order', about: 'Ad spend and other campaign costs divided by all orders of the brand, on every channel. For one campaign, divided by its own paid orders.', unit: 'idr', sum: 'ratio', good: 'down', from: 'derived', parts: { top: ['ad_spend', 'campaign_costs'], bottom: 'orders' } },
  cac: { label: 'Cost per new customer', about: 'What campaigns cost, divided by the new customers they brought. Costs and orders without a campaign are not in it.', unit: 'idr', sum: 'ratio', good: 'down', from: 'derived', parts: { top: ['ad_spend', 'campaign_costs'], bottom: 'new_customers' } },
  roas: { label: 'ROAS', about: 'Net sales divided by ad spend. 3× means Rp3 of confirmed sales for each rupiah of ads.', unit: 'times', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['net_sales'], bottom: 'ad_spend' } },
  aov: { label: 'Value per order', about: 'Net sales of our own website divided by its paid orders.', unit: 'idr', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['net_sales'], bottom: 'orders' } },
  margin: { label: 'Contribution margin', about: 'Contribution divided by net sales.', unit: 'percent', sum: 'ratio', good: 'up', from: 'derived', parts: { top: ['contribution'], bottom: 'net_sales' }, profit: true },
} as const satisfies Record<string, Omit<MetricDef, 'parts'> & { parts?: { top: string[]; bottom: string; scale?: number } }>

export type MetricKey = keyof typeof defs
export const METRICS = defs as unknown as Record<MetricKey, MetricDef>
export const METRIC_KEYS = Object.keys(defs) as MetricKey[]
export const isMetric = (value: unknown): value is MetricKey => typeof value === 'string' && Object.hasOwn(defs, value)
/** A number that a person or an app typed, as opposed to one that a network reported or a file of the network held. */
export const isTyped = (source: string) => source === 'person' || source === 'assistant'

/** A value, or null when nobody reported it. Zero means that it was counted and was zero. */
export type Values = Partial<Record<MetricKey, number | null>>

/** Works out a ratio from its parts. Null when a part is missing or the lower part is zero. */
export function ratio(key: MetricKey, values: Values): number | null {
  const parts = METRICS[key].parts
  if (!parts) return values[key] ?? null
  const bottom = values[parts.bottom]
  if (bottom == null || bottom === 0) return null
  const tops = parts.top.map((k) => values[k])
  // At least one part must be known. An unknown extra cost must not turn a known cost into nothing.
  if (tops.every((v) => v == null)) return null
  return tops.reduce<number>((sum, v) => sum + (v ?? 0), 0) / bottom
}

/** Fills in every ratio that can be worked out. */
export function withRatios(values: Values): Values {
  const out = { ...values }
  for (const key of METRIC_KEYS) if (METRICS[key].sum === 'ratio' && out[key] == null) out[key] = ratio(key, values)
  return out
}

/**
 * Every ratio over several sets of numbers, such as the days of each ad network. A set only counts when it has all the parts of a ratio:
 * otherwise the clicks of one network would be divided by the impressions of another.
 */
export function ratiosOver(sets: Values[]): Values {
  const out: Values = {}
  for (const key of METRIC_KEYS) {
    const parts = METRICS[key].parts && [...METRICS[key].parts.top, METRICS[key].parts.bottom]
    if (!parts) continue
    const whole = sets.filter((set) => parts.every((k) => set[k] != null))
    out[key] = whole.length ? ratio(key, Object.fromEntries(parts.map((k) => [k, whole.reduce((sum, set) => sum + set[k]!, 0)]))) : null
  }
  return out
}

/** Which numbers each network can report at all. Everything else is “not reported by …”, never zero. */
export const REPORTED: Record<string, MetricKey[]> = {
  instagram: ['views', 'reach', 'likes', 'comments', 'shares', 'saves', 'interactions', 'watch_ms', 'followers', 'follows', 'unfollows', 'growth', 'profile_visits', 'clicks'],
  facebook: ['views', 'reach', 'likes', 'comments', 'shares', 'interactions', 'clicks', 'watch_ms', 'followers', 'follows', 'unfollows', 'growth'],
  threads: ['views', 'likes', 'comments', 'shares', 'interactions', 'followers', 'growth'],
  tiktok: ['views', 'likes', 'comments', 'shares', 'saves', 'interactions', 'followers', 'growth', 'reach', 'watch_ms', 'plays', 'completions'],
  youtube: ['views', 'impressions', 'likes', 'comments', 'shares', 'interactions', 'watch_ms', 'plays', 'retention', 'followers', 'follows', 'unfollows', 'growth', 'clicks'],
  x: ['views', 'impressions', 'likes', 'comments', 'shares', 'interactions', 'clicks'],
  linkedin: ['impressions', 'likes', 'comments', 'shares', 'interactions', 'clicks'],
  shopee: ['views', 'likes', 'comments', 'live_viewers', 'live_peak', 'est_orders', 'est_sales'],
}
