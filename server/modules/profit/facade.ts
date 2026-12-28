import type { Ctx } from '../../core/ctx.ts'
import type { Values } from '../../../shared/metrics.ts'
import type { Day } from '../../../shared/time.ts'

/** What the rest of the app may ask about money. Everything comes from the copy of Executive's records. */
export type Span = { from: Day; to: Day }
export type Money = {
  /** orders, new_customers, repeat_customers, net_sales, refunds, ad_spend, campaign_costs, and for people with the profit permission product_cost, packing, variable_costs, contribution. */
  values: Values
  /** False when a part is missing, such as a product without a cost or a wallet month that was not imported. */
  complete: boolean
  /** Why, as sentences that are translation keys. */
  notes: { text: string; vars?: Record<string, string | number> }[]
}
export type Freshness = { at: number | null; state: 'ok' | 'part' | 'failed' | 'never'; note: string }

export function moneyOfBrand(ctx: Ctx, span: Span): Money {
  void ctx
  void span
  return { values: {}, complete: false, notes: [] }
}
/** By campaign id. Campaigns without any order or cost are not in the map. */
export function moneyByCampaign(ctx: Ctx, span: Span): Map<string, Money> {
  void ctx
  void span
  return new Map()
}
/** By link id: orders, net_sales, new_customers. Costs belong to campaigns, not to single links. */
export function moneyByLink(ctx: Ctx, span: Span): Map<string, Values> {
  void ctx
  void span
  return new Map()
}
/** One value per day, for charts. */
export function moneyByDay(ctx: Ctx, span: Span, campaignId?: string): { day: Day; values: Values }[] {
  void ctx
  void span
  void campaignId
  return []
}
export function freshness(ctx: Pick<Ctx, 'db'>): Freshness {
  void ctx
  return { at: null, state: 'never', note: '' }
}
