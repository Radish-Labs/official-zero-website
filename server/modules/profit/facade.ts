import type { Ctx } from '../../core/ctx.ts'
import { guard } from '../../core/ctx.ts'
import type { Values } from '../../../shared/metrics.ts'
import type { Remark, Result } from '../../../shared/profit.ts'
import { NO_CAMPAIGN, WEBSITE, wordVars } from '../../../shared/profit.ts'
import type { Day } from '../../../shared/time.ts'
import { add, advise, blindSpend, group, type Entry } from './contribution.ts'
import { bookOf, brandResult, dayRemarks, gapSentence, missingAfter, profitDays, remarksOf, seesProfit, unassignedOf } from './service.ts'
import { comparable, freshnessOf } from './sync.ts'

/** Which days of a period are known, and which day is only known until the last answer of Executive. */
export { knownDays, openDay } from './sync.ts'
export { sayFilled, unpaidBills } from './service.ts'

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
  /** Only our own website, for example to compare orders with visits. For a whole brand and for its part without a campaign. */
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

/** `before` is the period that a page compares with, because what is missing there changes the comparison. */
export function moneyOfBrand(ctx: Ctx, span: Span, before: Span | null = null): Money {
  guard(ctx, 'view', 'read')
  const sees = seesProfit(ctx)
  const book = bookOf(ctx, span)
  const result = book.known && brandResult(book.mine)
  const remarks = remarksOf(ctx, span, book, result, sees, before && comparable(ctx, span, before)?.before)
  return {
    values: result ? valuesOf(result, sees) : {},
    ...(result ? { website: valuesOf(add(website(book.mine)), sees) } : {}),
    known: book.known,
    complete: !remarks.some((r) => r.level === 'missing'),
    notes: notesOf(remarks),
  }
}

/**
 * Every campaign of the brand by its id, and under NO_CAMPAIGN what belongs to none, so that all of them together are the whole brand. On
 * known days a campaign without an order or a cost has zeros; when no day is known it has no values.
 */
export function moneyByCampaign(ctx: Ctx, span: Span): Map<string, Money> {
  guard(ctx, 'view', 'read')
  const sees = seesProfit(ctx)
  const { known, mine } = bookOf(ctx, span)
  const until = missingAfter(ctx, span, known)
  const days = notesOf(dayRemarks(ctx, span))
  const parts = group(mine, (e) => e.campaignId ?? NO_CAMPAIGN)
  const money = (id: string, status: string): Money => {
    const entries = parts.get(id) ?? []
    const result = id === NO_CAMPAIGN ? brandResult(entries) : add(entries)
    const notes = [...days, ...(sees && result.no_cost!.units ? [{ text: 'Product cost is missing for {units} sold products ({net}). The real result is lower.', vars: wordVars(result.no_cost) }] : [])]
    const out: Money = { values: known ? valuesOf(result, sees) : {}, known, complete: !notes.length, notes }
    if (!known) return out
    if (id === NO_CAMPAIGN) return { ...out, website: valuesOf(add(website(entries)), sees) }
    const advice = sees && advise(result, { status, blind: blindSpend(entries), until })
    return advice ? { ...out, advice: { ...advice, vars: wordVars(advice.vars) }, breakEvenRoas: result.break_even_roas } : out
  }
  const campaigns = ctx.db.all<{ id: string; status: string; archived_at: number | null }>('SELECT id, status, archived_at FROM campaigns WHERE brand_id=?', ctx.brand)
  return new Map([...campaigns.map((c) => [c.id, money(c.id, c.archived_at ? 'ended' : c.status)] as const), [NO_CAMPAIGN, money(NO_CAMPAIGN, '')]])
}

/**
 * By link id: orders and their sales. Costs belong to campaigns, not to single links. A link to our own website that brought nothing has
 * zeros. What is bought behind a link to a marketplace or a chat is never known, so such a link is not in the map.
 */
export function moneyByLink(ctx: Ctx, span: Span): Map<string, Values> {
  guard(ctx, 'view', 'read')
  const { known, mine } = bookOf(ctx, span)
  if (!known) return new Map()
  // Only what counts for the campaign of the link. Products of another brand are shown with the campaign, as an extra.
  const parts = group(mine, (e) => (e.place === 'campaign' && e.source !== 'charge' ? e.linkId : null))
  const own = ctx.db.all<{ id: string }>("SELECT id FROM links WHERE brand_id=? AND dest_kind IN ('page', 'url')", ctx.brand).map((l) => l.id)
  return new Map([...new Set([...own, ...parts.keys()])].map((id) => {
    const r = add(parts.get(id) ?? [])
    return [id, { orders: r.orders, net_sales: r.net_sales, new_customers: r.new_customers, repeat_customers: r.repeat_customers, refunds: r.refunds, aov: r.aov }]
  }))
}

/** One value per day, for charts, also for one campaign or for NO_CAMPAIGN. Days that were never read from Executive are not in the list. */
export function moneyByDay(ctx: Ctx, span: Span, campaignId?: string): { day: Day; values: Values }[] {
  const sees = seesProfit(ctx)
  return profitDays(ctx, { ...span, campaign: campaignId }).map((d) => ({ day: d.day, values: valuesOf(d.result, sees) }))
}

/** Why sales and costs are not known for some days, as sentences for a page that shows more than one campaign. */
export const dayNotes = (ctx: Ctx, span: Span): Money['notes'] => notesOf(dayRemarks(ctx, span))

/** Costs of the brand that belong to no campaign yet: the same number as on the profit page. null: these days are not known. */
export function openCosts(ctx: Ctx, span: Span): number | null {
  guard(ctx, 'view', 'read')
  const book = bookOf(ctx, span)
  return book.known && unassignedOf(book).spend.amount
}

export function freshness(ctx: Pick<Ctx, 'app' | 'db'>): Freshness {
  const { at, state, note } = freshnessOf(ctx.app)
  if (state !== 'off') return { at, state, note }
  // When somebody took the connection away, the pages still show what had arrived. Then they must not say that nothing ever came.
  return at === null ? { at, state: 'never', note } : { at, state: 'failed', note: 'Executive is not connected any more. These are the last numbers that arrived.' }
}
