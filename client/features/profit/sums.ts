import type { ProfitPage } from '../../../shared/profit.ts'

/** What a website order brings on average in this period, as a start for the calculator. */
export function averageOrder(page: ProfitPage): { price: number | null; cost: number | null; spend: number | null } {
  let net = 0
  let costs = 0
  let orders = 0
  let known = true
  for (const { key, result: r } of page.sources) {
    if (key !== 'campaigns' && key !== 'website') continue
    net += r.sold
    orders += r.orders
    if (r.product_cost == null) known = known && !r.sold
    costs += (r.product_cost ?? 0) + (r.packing ?? 0) + (r.variable_costs ?? 0)
  }
  const spend = page.campaigns.reduce((sum, c) => sum + c.result.ad_spend + c.result.campaign_costs, 0)
  // Round numbers are easier to change, and this is an average anyway.
  const round = (value: number) => Math.round(value / 100) * 100
  return { price: orders ? round(net / orders) : null, cost: orders && known ? round(costs / orders) : null, spend: spend ? Math.round(spend / 1000) * 1000 : null }
}

export function breakEven(price: number | null, cost: number | null, spend: number | null, orders: number | null) {
  const left = price != null && cost != null ? price - cost : null
  return {
    left,
    need: left != null && left > 0 && spend != null ? Math.ceil(spend / left) : null,
    roas: left != null && left > 0 && price ? price / left : null,
    result: left != null && orders != null ? left * orders - (spend ?? 0) : null,
  }
}
