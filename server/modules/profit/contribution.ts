import type { BrandId } from '../../../shared/brands.ts'
import type { Advice, CampaignSum, Result, Span } from '../../../shared/profit.ts'
import { FEW_ORDERS, LITTLE_SPEND, WEBSITE, spentOf } from '../../../shared/profit.ts'
import type { Day } from '../../../shared/time.ts'
import { divide, placeOf, type Place } from './attribution.ts'

/**
 * From Executive's records to what is left. Every record becomes one or more entries, and each entry has exactly one brand (or none).
 * Every number on the page is a sum of entries. That is why the brands and “not assigned to a brand” always add up to the total, and
 * why every number can show the records behind it.
 */
export type OrderLine = { brand: BrandId | ''; sku: string; name: string; quantity: number; net: number; cost: number | null; packing: number | null; variable: number | null }
export type OrderRecord = {
  id: string
  day: Day
  customer: 'new' | 'repeat' | 'unknown'
  matchedBy: string
  affiliate: boolean
  /** Who gets the credit, see attribution.ts. */
  campaign: { id: string; brand: BrandId } | null
  linkId: string | null
  /** The brands whose team decided where it belongs, or that it belongs to no campaign. */
  decided: BrandId[]
  lines: OrderLine[]
}
export type RefundRecord = { id: string; orderId: string; brand: BrandId | ''; day: Day; amount: number; label: string }
export type SaleRecord = { day: Day; brand: BrandId | ''; channel: string; orders: number | null; units: number; net: number; cost: number | null; packing: number | null; variable: number | null; unitsWithoutCost: number }
export type ChargeRecord = {
  id: string
  brand: BrandId | ''
  /** When it counts. `paid` is the day on which the money left. */
  day: Day
  paid: Day
  kind: string
  channel: string
  label: string
  amount: number
  /** What Executive says: a wallet top-up, a void and the payment of a bill are shown, but they are not a cost. */
  counted: boolean
  why: string
  state: string
  source: string
  /** Somebody said in Executive that the rest belongs to no campaign. */
  settled: boolean
  given: { code: string; brand: BrandId | ''; campaignId: string | null; amount: number }[]
}
export type Records = {
  orders: OrderRecord[]
  /** Orders that a refund in this period belongs to, also when they were paid earlier. */
  refunded: Map<string, OrderRecord>
  refunds: RefundRecord[]
  sales: SaleRecord[]
  charges: ChargeRecord[]
}

export type Entry = {
  source: 'order' | 'refund' | 'sales' | 'charge'
  id: string
  day: Day
  brand: BrandId | ''
  channel: string
  /** For a charge: where the money went, such as meta or shopee. */
  paidTo: string
  place: Place
  campaignId: string | null
  /** For products of another brand: the campaign that brought the order. */
  via: string | null
  linkId: string | null
  /** No campaign carries it, and nobody has looked at it yet. */
  open: boolean
  sold: number
  refunds: number
  ad_spend: number
  campaign_costs: number
  /** null: not known. */
  product_cost: number | null
  packing: number | null
  variable_costs: number | null
  units: number
  noCost: { units: number; net: number }
  /** The order behind it, to count orders and customers once. */
  order: OrderRecord | null
  /** How many orders a channel reports for this row. */
  orders: number | null
}

const empty = { linkId: null, via: null, open: false, paidTo: '', sold: 0, refunds: 0, ad_spend: 0, campaign_costs: 0, product_cost: 0, packing: 0, variable_costs: 0, units: 0, noCost: { units: 0, net: 0 }, order: null, orders: 0 }

/** A refund belongs to the brands of its order, in proportion to what was paid for them, unless Executive names the brand. */
export function refundParts(refund: RefundRecord, order: OrderRecord | undefined): { brand: BrandId | ''; amount: number }[] {
  if (refund.brand) return [{ brand: refund.brand, amount: refund.amount }]
  if (!order) return [{ brand: '', amount: refund.amount }]
  const brands = [...new Set(order.lines.map((l) => l.brand))]
  const parts = divide(refund.amount, brands.map((b) => order.lines.reduce((sum, l) => sum + (l.brand === b ? l.net : 0), 0)))
  return brands.map((brand, i) => ({ brand, amount: parts[i] })).filter((p) => p.amount !== 0)
}

/**
 * Who carries a charge. The parts always add up to the charge. What nobody took stays with the brand of the charge, or with no brand.
 * When more was given away than the charge itself, each part shrinks in proportion, so the total is still what was really paid.
 */
export function chargeParts(charge: Pick<ChargeRecord, 'amount' | 'brand' | 'given'>): { parts: { brand: BrandId | ''; campaignId: string | null; code: string; amount: number }[]; left: number; over: boolean } {
  const given = charge.given.filter((g) => g.amount > 0)
  const sum = given.reduce((total, g) => total + g.amount, 0)
  const over = given.length > 0 && sum > charge.amount
  const amounts = over ? divide(Math.max(0, charge.amount), given.map((g) => g.amount)) : given.map((g) => g.amount)
  const parts = given.map((g, i) => ({ brand: g.brand || charge.brand, campaignId: g.campaignId, code: g.code, amount: amounts[i] }))
  return { parts, left: over ? 0 : charge.amount - sum, over }
}

/** Only this decides whether something is a cost. */
export const counts = (charge: Pick<ChargeRecord, 'counted' | 'state' | 'kind'>) => charge.counted && charge.state === 'posted' && charge.kind !== 'deposit'

export function entriesOf(records: Records): Entry[] {
  const out: Entry[] = []
  for (const order of records.orders) {
    for (const line of order.lines) {
      const place = placeOf(line.brand, order.campaign)
      out.push({
        ...empty,
        source: 'order',
        id: order.id,
        day: order.day,
        brand: line.brand,
        channel: WEBSITE,
        place,
        campaignId: place === 'campaign' ? order.campaign!.id : null,
        via: place === 'cross' ? order.campaign!.id : null,
        linkId: order.linkId,
        open: place === 'none' && !order.decided.some((brand) => brand === line.brand),
        sold: line.net,
        product_cost: line.cost,
        packing: line.packing,
        variable_costs: line.variable,
        units: line.quantity,
        noCost: line.cost === null ? { units: line.quantity, net: line.net } : empty.noCost,
        order,
      })
    }
  }
  for (const refund of records.refunds) {
    const order = refund.orderId ? records.refunded.get(refund.orderId) : undefined
    for (const part of refundParts(refund, order)) {
      const place = placeOf(part.brand, order?.campaign ?? null)
      out.push({
        ...empty,
        source: 'refund',
        id: refund.id,
        day: refund.day,
        brand: part.brand,
        channel: order ? WEBSITE : '',
        place,
        campaignId: place === 'campaign' ? order!.campaign!.id : null,
        via: place === 'cross' ? order!.campaign!.id : null,
        linkId: order?.linkId ?? null,
        open: !refund.orderId,
        refunds: part.amount,
      })
    }
  }
  for (const sale of records.sales) {
    // Our own website comes order by order. Its daily total would count it twice.
    if (sale.channel === WEBSITE) continue
    const missing = sale.cost === null ? sale.units : Math.min(sale.units, sale.unitsWithoutCost)
    out.push({
      ...empty,
      source: 'sales',
      id: `${sale.day}:${sale.channel}`,
      day: sale.day,
      brand: sale.brand,
      channel: sale.channel,
      place: 'channel',
      campaignId: null,
      sold: sale.net,
      product_cost: sale.cost,
      packing: sale.packing,
      variable_costs: sale.variable,
      units: sale.units,
      noCost: missing ? { units: missing, net: sale.units ? Math.round((sale.net * missing) / sale.units) : 0 } : empty.noCost,
      orders: sale.orders,
    })
  }
  for (const charge of records.charges) {
    if (!counts(charge)) continue
    const { parts, left } = chargeParts(charge)
    const field = charge.kind === 'campaign_cost' ? 'campaign_costs' : 'ad_spend'
    const base = { ...empty, source: 'charge' as const, id: charge.id, day: charge.day, channel: '', paidTo: charge.channel }
    for (const part of parts) out.push({ ...base, brand: part.brand, place: part.campaignId ? 'campaign' : 'none', campaignId: part.campaignId, open: !part.campaignId, [field]: part.amount })
    if (left !== 0) out.push({ ...base, brand: charge.brand, place: 'none', campaignId: null, open: !charge.settled, [field]: left })
  }
  return out
}

const plus = (sum: number | null, value: number | null) => (value === null ? sum : (sum ?? 0) + value)

/** Adds entries up. Unknown parts stay unknown: null when nothing is known, and `no_cost` says how much is missing. */
export function add(entries: Iterable<Entry>): Result {
  let sold = 0
  let refunds = 0
  let ad_spend = 0
  let campaign_costs = 0
  let units = 0
  let others: number | null = 0
  const cost = { product_cost: null as number | null, packing: null as number | null, variable_costs: null as number | null }
  const no_cost = { units: 0, net: 0 }
  const orders = new Map<string, OrderRecord>()
  /** Orders whose payment fee is not known: ours one by one, those of another channel as its number per day. */
  const feeless = new Set<string>()
  let feelessThere = 0
  let goods = false
  let website = 0
  for (const e of entries) {
    sold += e.sold
    refunds += e.refunds
    ad_spend += e.ad_spend
    campaign_costs += e.campaign_costs
    units += e.units
    no_cost.units += e.noCost.units
    no_cost.net += e.noCost.net
    if (e.source === 'order' || e.source === 'sales') {
      goods = true
      cost.product_cost = plus(cost.product_cost, e.product_cost)
      cost.packing = plus(cost.packing, e.packing)
      cost.variable_costs = plus(cost.variable_costs, e.variable_costs)
    }
    if (e.order) {
      orders.set(e.order.id, e.order)
      if (e.variable_costs === null) feeless.add(e.order.id)
    }
    if (e.channel === WEBSITE) website += e.sold - e.refunds
    if (e.source === 'sales') {
      others = others === null || e.orders === null ? null : others + e.orders
      if (e.variable_costs === null) feelessThere += e.orders ?? 1
    }
  }
  if (!goods) cost.product_cost = cost.packing = cost.variable_costs = 0
  const net_sales = sold - refunds
  const known = cost.product_cost !== null
  const earned = known ? net_sales - cost.product_cost! - (cost.packing ?? 0) - (cost.variable_costs ?? 0) : null
  const contribution = earned === null ? null : earned - ad_spend - campaign_costs
  const list = [...orders.values()]
  const count = (test: (o: OrderRecord) => boolean) => list.reduce((n, o) => n + (test(o) ? 1 : 0), 0)
  const fresh = count((o) => o.customer === 'new')
  const all = others === null ? null : list.length + others
  const marketing = ad_spend + campaign_costs
  const beforeAds = earned === null ? null : earned - campaign_costs
  const each = earned !== null && all ? earned / all : null
  return {
    sold,
    refunds,
    net_sales,
    ...cost,
    unknown_fees: feeless.size + feelessThere,
    earned,
    ad_spend,
    campaign_costs,
    contribution,
    orders: list.length,
    all_orders: all,
    units,
    new_customers: fresh,
    repeat_customers: count((o) => o.customer === 'repeat'),
    unknown_customers: count((o) => o.customer === 'unknown'),
    affiliate_orders: count((o) => o.affiliate),
    guessed_customers: count((o) => o.matchedBy !== 'phone'),
    roas: ad_spend > 0 ? net_sales / ad_spend : null,
    cost_per_order: marketing > 0 && all ? marketing / all : null,
    cac: marketing > 0 && fresh ? marketing / fresh : null,
    aov: list.length ? website / list.length : null,
    margin: contribution !== null && net_sales > 0 ? contribution / net_sales : null,
    break_even_roas: beforeAds !== null && beforeAds > 0 && net_sales > 0 ? net_sales / beforeAds : null,
    break_even_orders: marketing > 0 && each !== null && each > 0 ? Math.ceil(marketing / each) : null,
    no_cost,
  }
}

/**
 * A campaign to which nobody ever assigned a cost has costs that nobody knows, which is not zero, and so has every rate that needs them.
 * What it sold and what is left after the known costs stay. `kinds`: what was assigned to it in Executive, see assignedKinds.
 */
export function known<T extends Partial<CampaignSum>>(values: T, kinds: ReadonlySet<string> | undefined): T {
  const out: Partial<CampaignSum> = { ...values }
  if (!out.ad_spend && !kinds?.has('ads') && !kinds?.has('tax')) out.ad_spend = out.roas = null
  if (!out.campaign_costs && !kinds?.has('campaign_cost')) out.campaign_costs = null
  if (spentOf(out) === null) {
    out.cost_per_order = out.cac = null
    // Nothing was sold and nothing was assigned: there is no result yet, which is not the same as a result of zero.
    if (out.contribution === 0 && !out.orders) out.contribution = null
  }
  return out as T
}
/** The entries of one campaign, added up. Every place that shows a single campaign gets its numbers from here. */
export const ofCampaign = (entries: Iterable<Entry>, kinds: ReadonlySet<string> | undefined): CampaignSum => known<CampaignSum>(add(entries), kinds)

export function group<K>(entries: Iterable<Entry>, key: (entry: Entry) => K | null): Map<K, Entry[]> {
  const out = new Map<K, Entry[]>()
  for (const entry of entries) {
    const k = key(entry)
    if (k === null) continue
    const list = out.get(k)
    if (list) list.push(entry)
    else out.set(k, [entry])
  }
  return out
}

/** Takes away everything that shows a margin. The break-even ROAS is the margin in another form, so it goes too. */
export function withoutCosts<T extends CampaignSum>(result: T): T {
  const { product_cost: _1, packing: _2, variable_costs: _3, earned: _4, contribution: _5, margin: _6, break_even_roas: _7, break_even_orders: _8, no_cost: _9, unknown_fees: _10, ...rest } = result
  return rest as T
}

/** Ads on a marketplace bring orders on that marketplace, and those cannot be traced to a campaign. */
const BLIND = ['shopee', 'tokopedia', 'lazada']
export const blindSpend = (entries: Iterable<Entry>) => {
  let sum = 0
  for (const e of entries) if (BLIND.includes(e.paidTo)) sum += e.ad_spend + e.campaign_costs
  return sum
}

/** `blind`: see blindSpend. `until`: sales and costs are only known until this day, although the period goes on. `others`: what it sold for other brands. */
type Judged = { status: string; blind?: number; until?: Day | null; others?: number }
const say = (tone: Advice['tone'], text: string, vars: Advice['vars'] = {}): Advice => ({ tone, text, vars })

/** What can be said about a campaign without its margin, or null when its sales decide. `short`: as far as anybody can see, they are not enough. */
function beforeSales(result: CampaignSum, { status, blind = 0, until, others = 0 }: Judged, short: boolean): Advice | null {
  const cost = spentOf(result)
  const spent = cost ?? 0
  if (until) return say('amber', 'Not judged: sales and costs are only known until {day}.', { day: until })
  // Telling somebody to stop would be wrong when most of what the campaign sells is invisible here.
  if (short && spent && blind * 2 >= spent) return say('amber', 'Cannot be judged here: {blind} went to marketplace ads, and orders there cannot be traced.', { blind })
  // What it is worth can only be said when somebody has said what it cost. A loss is one without that already.
  if (result.orders && cost === null && !(result.contribution! < 0)) return say('', 'Sells {sold}. No cost has been assigned to it yet.', { sold: result.net_sales })
  if (result.orders) return null
  if (!spent) return say('', others ? 'It sold only products of other brands: {sold}.' : result.refunds ? 'Only refunds in this period.' : cost === null ? 'Nothing sold, and no cost has been assigned to it yet.' : 'Nothing sold and nothing spent.', { sold: others })
  // It did bring buyers, only not for this brand. Somebody has to see that before the campaign is stopped.
  if (others) return say(others < spent && (status === 'ended' || spent >= LITTLE_SPEND) ? 'red' : 'amber', 'No order for this brand. It cost {spent} and sold {sold} for other brands.', { spent, sold: others })
  if (status === 'ended') return say('red', 'Ended without an order. It cost {spent}.', { spent })
  return spent < LITTLE_SPEND ? say('amber', 'Too early to say. {spent} spent, no order yet.', { spent }) : say('red', 'Stop or change: {spent} spent and no order.', { spent })
}

/** One plain recommendation for a campaign. The words are translation keys; the page formats the numbers. */
export function advise(result: CampaignSum, campaign: Judged): Advice {
  const { contribution, roas, break_even_roas: need, no_cost } = result
  const spent = spentOf(result)
  const ended = campaign.status === 'ended'
  const first = beforeSales(result, campaign, contribution == null || contribution < 0)
  if (first) return first
  if (contribution == null) return say('amber', 'Cannot be judged: its products have no cost in Executive.')
  const part = result.sold > 0 && no_cost ? no_cost.net / result.sold : 0
  if (contribution < 0) {
    const loss = -contribution
    if (ended) return say('red', 'Ended with a loss of {loss}. Change it before you repeat it.', { loss })
    if (result.orders < FEW_ORDERS) return say('amber', 'Too early to say: {n} orders so far, {loss} short.', { n: result.orders, loss })
    if (need == null || roas == null) return say('red', 'Stop or change: loses {loss}. The sales do not even pay for the products and the campaign costs.', { loss })
    return say('red', 'Stop or change: loses {loss}. Break-even needs ROAS {need}, it has {roas}.', { loss, need, roas })
  }
  if (part > 0.2) return say('amber', 'Looks good, but {net} of its sales have no product cost. The real result is lower.', { net: no_cost!.net })
  if (ended) return say('mint', 'Ended with {kept} left. Worth repeating.', { kept: contribution })
  if (!spent) return say('mint', 'Earns {kept} without any spend.', { kept: contribution })
  if (result.orders < FEW_ORDERS) return say('amber', 'Good start, but only {n} orders so far.', { n: result.orders })
  if (roas != null && need != null) {
    if (roas >= need * 1.3) return say('mint', 'Can carry more budget: ROAS {roas}, and {need} is enough.', { roas, need })
    return say('amber', 'Just above break-even: ROAS {roas}, it needs {need}. Watch it closely.', { roas, need })
  }
  return say('mint', 'Keeps {kept} after all its costs.', { kept: contribution })
}

/**
 * The same for somebody who may not see margins. A campaign can miss the goal of the team and still keep money. “Below its goal” would
 * then say the opposite of what the others read, so it says nothing, and whoever sees the profit judges it.
 */
export function adviseWithoutProfit(result: CampaignSum, campaign: Judged, goal: number | null): Advice | null {
  const advice = againstGoal(withoutCosts(result), campaign, goal)
  return advice?.tone === 'red' && result.contribution != null && result.contribution >= 0 ? null : advice
}

/**
 * Only what sales and ads say for themselves, and the ROAS that the team set as its goal, because a margin must not leak through a
 * sentence. null: neither of them says anything.
 */
function againstGoal(result: CampaignSum, campaign: Judged, goal: number | null): Advice | null {
  const { roas, orders } = result
  const first = beforeSales(result, campaign, roas == null || !goal || roas < goal)
  if (first) return first
  if (roas == null) return null
  // Sales that do not even pay for their ads are a loss with every margin.
  if (roas < 1 && campaign.status === 'ended') return say('red', 'Ended with ROAS {roas}, so the ads cost more than they sold. Change it before you repeat it.', { roas })
  if (roas < 1 && orders >= FEW_ORDERS) return say('red', 'The ads cost more than they sell: ROAS {roas}. Change it or stop it.', { roas })
  if (!goal) return roas < 1 ? say('amber', 'Too early to say. Paid orders so far: {n}.', { n: orders }) : null
  const words = { roas, need: goal }
  if (campaign.status === 'ended') return roas < goal ? say('red', 'Ended with ROAS {roas}. Its goal was {need}.', words) : say('mint', 'Ended with ROAS {roas}, and its goal was {need}. Worth repeating.', words)
  if (orders < FEW_ORDERS) return say('amber', 'Too early to say. Paid orders so far: {n}.', { n: orders })
  return roas < goal ? say('red', 'Below its goal: ROAS {roas}, the goal is {need}. Change it or stop it.', words) : say('mint', 'Reaches its goal: ROAS {roas}, the goal is {need}.', words)
}

export const inSpan = (day: Day, span: Span) => day >= span.from && day <= span.to
