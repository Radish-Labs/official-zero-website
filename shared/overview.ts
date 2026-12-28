import type { Attention } from './types.ts'
import type { BrandId } from './brands.ts'
import type { PostCard } from './posts.ts'
import type { Values } from './metrics.ts'
import type { Day } from './time.ts'

export type Note = { text: string; vars?: Record<string, string | number> }

/* ---- Does a campaign earn or lose money? ---- */

/** Fewer than this says nothing yet: one lucky or unlucky order would decide. */
export const ENOUGH_ORDERS = 5
export const ENOUGH_SPEND = 100_000

export type Judgement = {
  verdict: 'earns' | 'loses' | 'below' | 'early' | 'unknown'
  /** What it brought or lost, in rupiah. Null for people who may not see margins. */
  amount: number | null
  roas: number | null
  /** The ROAS at which it neither earns nor loses. */
  breakEven: number | null
}

/**
 * Needs the campaign's own numbers from Executive. With the profit permission the answer is its contribution. Without it, only the
 * comparison with the ROAS that the team set as its goal, because a margin must not leak through a sentence.
 */
export function judge(values: Values, complete: boolean, targetRoas: number | null): Judgement {
  const { net_sales = null, contribution = null, orders = null } = values
  const costs = (values.ad_spend ?? 0) + (values.campaign_costs ?? 0)
  const roas = net_sales != null && values.ad_spend ? net_sales / values.ad_spend : null
  const kept = contribution == null ? null : contribution + costs
  const breakEven = net_sales != null && kept != null && kept > 0 ? net_sales / kept : null
  const base = { amount: contribution, roas, breakEven }
  if (!costs && !orders) return { ...base, verdict: 'unknown' }
  // Money that is gone without a single order is a clear answer, also early on.
  const enough = (orders ?? 0) >= ENOUGH_ORDERS || costs >= ENOUGH_SPEND
  if (!enough) return { ...base, verdict: 'early' }
  if (contribution != null) {
    // A missing cost can only make the result worse. A loss stays a loss, but a gain is not certain.
    if (contribution < 0) return { ...base, verdict: 'loses' }
    return { ...base, verdict: complete ? 'earns' : 'unknown' }
  }
  if (roas != null && targetRoas) return { ...base, verdict: roas < targetRoas ? 'below' : 'earns' }
  return { ...base, verdict: 'unknown' }
}

/* ---- Which posts did better than usual? ---- */

/** Compared with the middle of at least this many posts of the same account and format. */
export const ENOUGH_POSTS = 5

export const median = (values: number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** How many times the usual result, or null when there is not enough to compare with. */
export function timesUsual(value: number | null | undefined, others: (number | null | undefined)[]): { times: number; usual: number; sample: number } | null {
  if (value == null) return null
  const known = others.filter((v): v is number => v != null)
  if (known.length < ENOUGH_POSTS) return null
  const usual = median(known)!
  return usual > 0 ? { times: value / usual, usual, sample: known.length } : null
}

/* ---- What the page shows ---- */

export type CampaignResult = { id: string; code: string; name: string; values: Values; complete: boolean; judged: Judgement }
export type PostResult = { post: PostCard; value: number; times: number; usual: number; sample: number }
export type DayPlan = { day: Day; posts: PostCard[]; lives: { id: string; title: string; at: number }[] }

export type Overview = {
  now: number
  from: Day
  to: Day
  before: { from: Day; to: Day }
  money: { now: Values; before: Values; complete: boolean; notes: Note[] }
  social: { now: Values; before: Values }
  site: { now: Values; before: Values }
  days: { day: Day; values: Values }[]
  todo: Attention[]
  review: { count: number; first: string | null }
  week: DayPlan[]
  worked: { posts: PostResult[]; campaigns: CampaignResult[] }
  lost: CampaignResult[]
  fresh: { at: number | null; state: 'ok' | 'part' | 'failed' | 'never'; note: string }
}

export type Together = {
  now: number
  from: Day
  to: Day
  before: { from: Day; to: Day }
  brands: {
    id: BrandId
    name: string
    profit: boolean
    now: Values
    before: Values
    complete: boolean
    days: { day: Day; values: Values }[]
    review: { count: number; first: string | null }
    red: number
    todo: Attention[]
    planned: number
    nextPost: PostCard | null
  }[]
}
