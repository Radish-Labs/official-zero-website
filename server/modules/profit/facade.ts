import type { Ctx } from '../../core/ctx.ts'
import { guard } from '../../core/ctx.ts'
import { BRAND_IDS } from '../../../shared/brands.ts'
import type { Values } from '../../../shared/metrics.ts'
import type { CampaignSum, Remark, Result } from '../../../shared/profit.ts'
import { NO_CAMPAIGN, WEBSITE, wordVars } from '../../../shared/profit.ts'
import { daysFrom, type Day } from '../../../shared/time.ts'
import { add, advise, adviseWithoutProfit, blindSpend, entriesOf, group, ofCampaign, type Entry } from './contribution.ts'
import { assignedKinds, load, soldForOthers } from './records.ts'
import { bookOf, brandResult, dayRemarks, gapSentence, missingAfter, profitDays, remarksOf, seesProfit, unassignedOf, withoutCost } from './service.ts'
import { comparable, freshnessOf, knownDays } from './sync.ts'

/** Which days of a period are known, and which day is only known until the last answer of Executive. */
export { knownDays, openDay } from './sync.ts'
export { sayFilled, seesProfit, unpaidBills } from './service.ts'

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
  /** Set when days are missing after this one. Then no campaign can be judged, because what happened since could turn everything around. */
  until: Day | null
  /** False when a part is missing, such as a product without a cost or a wallet month that was not imported. */
  complete: boolean
  /** What to know about the values, as sentences that are translation keys. */
  notes: { text: string; vars?: Record<string, string | number> }[]
  /**
   * Only for a campaign: what to do with it, in one sentence, the same as on the profit page. Without the profit permission it only says
   * whether the campaign reaches the ROAS that the team set as its goal, and it is missing when there is none.
   */
  advice?: { tone: 'red' | 'amber' | 'mint' | ''; text: string; vars: Record<string, string> }
  /** Only for a campaign: products of other brands that people bought after a click on it. They are in none of the values. */
  others?: { sold: number; orders: number }
}
export type Freshness = { at: number | null; state: 'ok' | 'part' | 'failed' | 'never'; note: string }

function valuesOf(r: CampaignSum, sees: boolean): Values {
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
    until: missingAfter(ctx, span, book.known),
    complete: !remarks.some((r) => r.level === 'missing'),
    notes: notesOf(remarks),
  }
}

/**
 * Several brands together, for the page that shows them side by side. An order with products of two brands counts for both of them, but it
 * is one order of one customer, so these numbers cannot be added up from those of the brands. `nobody` is what belongs to no brand, such
 * as a stand for all of them. Only somebody who sees every brand gets it, and then it is in the values too: the amounts of the brands and
 * of nobody add up to them.
 */
export function moneyTogether(all: Ctx[], span: Span): { values: Values; nobody: Values | null } {
  for (const ctx of all) guard(ctx, 'view', 'read')
  const known = all.length ? knownDays(all[0], span) : null
  if (!known) return { values: {}, nobody: null }
  const sees = all.every(seesProfit)
  const brands = new Set<string>(all.map((ctx) => ctx.brand))
  if (BRAND_IDS.every((id) => brands.has(id))) brands.add('')
  const entries = entriesOf(load(all[0].db, known, null)).filter((e) => brands.has(e.brand))
  const nobody = entries.filter((e) => e.brand === '')
  return { values: valuesOf(brandResult(entries), sees), nobody: nobody.length ? valuesOf(leftAnyway(brandResult(nobody)), sees) : null }
}
/**
 * A product without a brand usually has no product cost. The total counts what is left of it without that cost, so its own part says the
 * same: otherwise the parts would not add up to the total. That `product_cost` is null tells the page that the real result is lower.
 */
const leftAnyway = (r: Result): Result =>
  r.contribution === null ? { ...r, contribution: r.net_sales - (r.packing ?? 0) - (r.variable_costs ?? 0) - r.ad_spend - r.campaign_costs } : r

/**
 * Every campaign of the brand by its id, and under NO_CAMPAIGN what belongs to none, so that all of them together are the whole brand. On
 * known days a campaign without an order has zeros, and its costs are null until somebody assigns one to it. When no day is known it has no
 * values.
 */
export function moneyByCampaign(ctx: Ctx, span: Span): Map<string, Money> {
  guard(ctx, 'view', 'read')
  const sees = seesProfit(ctx)
  const { known, mine } = bookOf(ctx, span)
  const until = missingAfter(ctx, span, known)
  const days = notesOf(dayRemarks(ctx, span))
  const parts = group(mine, (e) => e.campaignId ?? NO_CAMPAIGN)
  const crossed = known ? soldForOthers(ctx.db, known, ctx.brand) : null
  const kinds = assignedKinds(ctx.db, ctx.brand)
  const money = (id: string, status: string, goal: number | null): Money => {
    const entries = parts.get(id) ?? []
    const result = id === NO_CAMPAIGN ? brandResult(entries) : ofCampaign(entries, kinds.get(id))
    const cost = sees && result.no_cost!.units ? withoutCost(result.no_cost!) : null
    const notes = cost ? [...days, { ...cost, vars: wordVars(cost.vars) }] : days
    const out: Money = { values: known ? valuesOf(result, sees) : {}, known, until, complete: !notes.length, notes }
    if (!known) return out
    if (id === NO_CAMPAIGN) return { ...out, website: valuesOf(add(website(entries)), sees) }
    const others = crossed!.get(id)
    const about = { status, blind: blindSpend(entries), until, others: others?.sold }
    const advice = sees ? advise(result, about) : adviseWithoutProfit(result, about, goal)
    return { ...out, ...(advice ? { advice: { ...advice, vars: wordVars(advice.vars) } } : {}), ...(others ? { others } : {}) }
  }
  const campaigns = ctx.db.all<{ id: string; status: string; target_roas: number | null; archived_at: number | null }>('SELECT id, status, target_roas, archived_at FROM campaigns WHERE brand_id=?', ctx.brand)
  return new Map([...campaigns.map((c) => [c.id, money(c.id, c.archived_at ? 'ended' : c.status, c.target_roas)] as const), [NO_CAMPAIGN, money(NO_CAMPAIGN, '', null)]])
}

/** The link that something came through. Only what counts for the campaign of the link: products of another brand are shown with the campaign, as an extra. */
const linkOf = (e: Entry) => (e.place === 'campaign' && e.source !== 'charge' ? e.linkId : null)
const soldThrough = (entries: Entry[]): Values => {
  const r = add(entries)
  return { orders: r.orders, net_sales: r.net_sales, new_customers: r.new_customers, repeat_customers: r.repeat_customers, refunds: r.refunds, aov: r.aov }
}
/**
 * By link id: orders and their sales. Costs belong to campaigns, not to single links. A link to our own website that brought nothing has
 * zeros. What is bought behind a link to a marketplace or a chat is never known, so such a link is not in the map.
 */
export function moneyByLink(ctx: Ctx, span: Span): Map<string, Values> {
  guard(ctx, 'view', 'read')
  const { known, mine } = bookOf(ctx, span)
  if (!known) return new Map()
  const parts = group(mine, linkOf)
  const own = ctx.db.all<{ id: string }>("SELECT id FROM links WHERE brand_id=? AND dest_kind IN ('page', 'url')", ctx.brand).map((l) => l.id)
  return new Map([...new Set([...own, ...parts.keys()])].map((id) => [id, soldThrough(parts.get(id) ?? [])]))
}
/** The same for some links together, one value per day. Days that were never read from Executive are not in the list. */
export function linksByDay(ctx: Ctx, span: Span, links: ReadonlySet<string>): { day: Day; values: Values }[] {
  guard(ctx, 'view', 'read')
  const { known, mine } = bookOf(ctx, span)
  if (!known) return []
  const days = group(mine.filter((e) => links.has(linkOf(e) ?? '')), (e) => e.day)
  return daysFrom(known.from, known.to).map((day) => ({ day, values: soldThrough(days.get(day) ?? []) }))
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
