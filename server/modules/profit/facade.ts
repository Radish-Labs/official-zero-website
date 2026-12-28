import type { Ctx } from '../../core/ctx.ts'
import { guard } from '../../core/ctx.ts'
import type { Values } from '../../../shared/metrics.ts'
import type { Remark, Result } from '../../../shared/profit.ts'
import { WEBSITE, wordVars } from '../../../shared/profit.ts'
import type { Day } from '../../../shared/time.ts'
import { add, advise, blindSpend, group, type Entry } from './contribution.ts'
import { bookOf, brandResult, dayRemarks, gapSentence, missingAfter, profitDays, remarksOf, seesProfit } from './service.ts'
import { freshnessOf } from './sync.ts'

/** Which days are known, and which days of two periods can be compared. The same answer as on the profit page. */
export { comparable, knownDays } from './sync.ts'

/** What the rest of the app may ask about money. Everything comes from the copy of Executive's records. */
export type Span = { from: Day; to: Day }
export type Money = {
  /**
   * orders, new_customers, repeat_customers, net_sales, refunds, ad_spend, campaign_costs, and for people with the profit permission
   * product_cost, packing, variable_costs, contribution.
   *
   * For a whole brand, sales and costs hold every channel, but orders and customers are only those of our own website, as the metric
   * says. The ratios that would mix the two (cost_per_order, cac, aov) are therefore worked out here and must not be divided again.
   */
  values: Values
  /** Only our own website, for example to compare orders with visits. Only for a whole brand. */
  website?: Values
  /** The days that the values are about. null: nothing is known, and there are no values. */
  known: Span | null
  /** False when a part is missing, such as a product without a cost or a wallet month that was not imported. */
  complete: boolean
  /** What to know about the values, as sentences that are translation keys. */
  notes: { text: string; vars?: Record<string, string | number> }[]
  /** Only for a campaign, and only for people who may see profit: what to do with it, in one sentence. */
  advice?: { tone: 'red' | 'amber' | 'mint' | ''; text: string; vars: Record<string, string> }
  /** Only for a campaign, and only for people who may see profit. */
  breakEvenRoas?: number | null
}
export type Freshness = { at: number | null; state: 'ok' | 'part' | 'failed' | 'never'; note: string }

function valuesOf(r: Result, sees: boolean): Values {
  return {
    orders: r.orders,
    new_customers: r.new_customers,
    repeat_customers: r.repeat_customers,
    net_sales: r.net_sales,
    refunds: r.refunds,
    ad_spend: r.ad_spend,
    campaign_costs: r.campaign_costs,
    roas: r.roas,
    cost_per_order: r.cost_per_order,
    cac: r.cac,
    aov: r.aov,
    ...(sees ? { product_cost: r.product_cost, packing: r.packing, variable_costs: r.variable_costs, contribution: r.contribution, margin: r.margin } : {}),
  }
}
const website = (entries: Entry[]) => entries.filter((e) => e.channel === WEBSITE)

/** The sentences of the profit page for the other pages. That today is not over is said there already. */
const notesOf = (remarks: Remark[]) =>
  remarks
    .filter((r) => r.level === 'missing' || r.key === 'fees' || r.key === 'before')
    .map(({ key, text, vars = {} }) => (key.startsWith('gap:') ? gapSentence(key.slice(4), { source: String(vars.source), month: vars.month as string | undefined, note: String(vars.note) }) : { text, vars: wordVars(vars) }))

/** `before` is the period that the page compares with, because what is missing there changes the comparison. */
export function moneyOfBrand(ctx: Ctx, span: Span, before: Span | null = null): Money {
  guard(ctx, 'view', 'read')
  const sees = seesProfit(ctx)
  const book = bookOf(ctx, span)
  const result = book.known && brandResult(book.mine)
  const remarks = remarksOf(ctx, span, book, result, sees, before)
  return {
    values: result ? valuesOf(result, sees) : {},
    ...(result ? { website: valuesOf(add(website(book.mine)), sees) } : {}),
    known: book.known,
    complete: !remarks.some((r) => r.level === 'missing'),
    notes: notesOf(remarks),
  }
}

/** By campaign id. Campaigns without any order or cost are not in the map. */
export function moneyByCampaign(ctx: Ctx, span: Span): Map<string, Money> {
  guard(ctx, 'view', 'read')
  const sees = seesProfit(ctx)
  const status = new Map(ctx.db.all('SELECT id, status, archived_at FROM campaigns WHERE brand_id=?', ctx.brand).map((c) => [c.id as string, (c.archived_at ? 'ended' : c.status) as string]))
  const { known, mine } = bookOf(ctx, span)
  const until = missingAfter(ctx, span, known)
  const days = notesOf(dayRemarks(ctx, span))
  const out = new Map<string, Money>()
  for (const [id, entries] of group(mine, (e) => e.campaignId)) {
    const result = add(entries)
    const missing = sees && result.no_cost!.units ? [{ text: 'Product cost is missing for {units} sold products ({net}). The real result is lower.', vars: wordVars(result.no_cost) }] : []
    const advice = sees ? advise(result, { status: status.get(id) ?? '', blind: blindSpend(entries), until }) : undefined
    const notes = [...days, ...missing]
    out.set(id, { values: valuesOf(result, sees), known, complete: !notes.length, notes, ...(advice ? { advice: { ...advice, vars: wordVars(advice.vars) }, breakEvenRoas: result.break_even_roas } : {}) })
  }
  return out
}

/** By link id: orders, net_sales, new_customers. Costs belong to campaigns, not to single links. */
export function moneyByLink(ctx: Ctx, span: Span): Map<string, Values> {
  guard(ctx, 'view', 'read')
  const out = new Map<string, Values>()
  // Only what counts for the campaign of the link. Products of another brand are shown with the campaign, as an extra.
  for (const [id, entries] of group(bookOf(ctx, span).mine, (e) => (e.place === 'campaign' && e.source !== 'charge' ? e.linkId : null))) {
    const r = add(entries)
    out.set(id, { orders: r.orders, net_sales: r.net_sales, new_customers: r.new_customers, repeat_customers: r.repeat_customers, refunds: r.refunds, aov: r.aov })
  }
  return out
}

/** One value per day, for charts. Days that were never read from Executive are not in the list. */
export function moneyByDay(ctx: Ctx, span: Span, campaignId?: string): { day: Day; values: Values }[] {
  const sees = seesProfit(ctx)
  return profitDays(ctx, { ...span, campaign: campaignId }).map((d) => ({ day: d.day, values: valuesOf(d.result, sees) }))
}

export function freshness(ctx: Pick<Ctx, 'app' | 'db'>): Freshness {
  const { at, state, note } = freshnessOf(ctx.app)
  return { at, state: state === 'off' ? 'never' : state, note }
}
