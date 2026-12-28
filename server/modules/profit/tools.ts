import type { App } from '../../core/app.ts'
import { wib } from '../../core/tools.ts'
import { s } from '../../../shared/schema.ts'
import type { Advice, Remark } from '../../../shared/profit.ts'
import * as profit from './service.ts'

/**
 * What Claude and ChatGPT can ask about money. Without the scope profit.read, or when the person behind the connection may not see
 * profit, the same tools answer without costs, margins and contribution, and say so.
 */
const RULES = [
  'Money rules: Executive is the authority for accounting, and this is a copy of it, so never correct a number here.',
  'null means unknown, which is not zero: do not add it up and do not call a result complete when `complete` is false.',
  'A bill counts once, when it is paid. Never add a bill and its payments. Topping up an ad wallet is not spend. Voids do not count.',
  'Net sales are already after marketplace fees and discounts, without shipping. Contribution is what is left for salaries, rent and other shared costs. It is not net profit.',
].join(' ')

const period = {
  from: s.day('First day, Jakarta, YYYY-MM-DD. Without it: the last 28 days'),
  to: s.day('Last day, Jakarta, YYYY-MM-DD. Without it: today'),
}
const sayRemark = (r: Remark) => profit.sayFilled(r.text, r.vars)
const sayAdvice = (a: Advice | null) => (a ? profit.sayFilled(a.text, a.vars) : undefined)
const DAYS = 'All numbers are about known_days, the part of the period that was read; null means that nothing is known.'
const HIDDEN = 'Costs, margins and contribution are left out: this connection or its person may not see profit.'

export function profitTools(app: App) {
  app.tools.add(
    {
      name: 'profit_brand',
      title: 'Result of a brand',
      description: `What a brand sold, spent and kept in a period: net sales over all channels, refunds, product cost, packing, other costs per order, ad spend, other campaign costs, contribution, margin, ROAS against break-even, cost per order and per new customer, compared over days that both periods know. ${DAYS} where_it_comes_from splits it into website orders of campaigns, other website orders, each other channel, refunds without an order and spend without a campaign; its rows add up. The net profit of the company is not in here: only the owner sees it, in the dashboard. ${RULES}`,
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object(period),
      readOnly: true,
      run(ctx, args) {
        const page = profit.profitPage(ctx, args)
        return {
          period: page.span,
          known_days: page.known,
          read_from_executive_at: wib(page.fresh.at),
          known_since: page.fresh.from,
          complete: page.complete,
          to_know: page.remarks.map(sayRemark),
          result: page.result,
          compared: page.compared && { days: page.compared.span, result: page.compared.now, days_before: page.compared.beforeSpan, result_before: page.compared.before },
          where_it_comes_from: page.sources,
          not_paid_yet: page.committed,
          wallet_top_ups_not_counted: page.deposits,
          ...(page.sees ? {} : { hidden: HIDDEN }),
        }
      },
    },
    {
      name: 'profit_campaigns',
      title: 'Result of each campaign',
      description: `Every campaign of a brand with orders or costs in a period: net sales, refunds, ad spend, other campaign costs, contribution, ROAS and break-even ROAS, cost per order, new customers and a recommendation. A campaign gets an order when its link was the last one clicked in the 30 days before, and only for products of its own brand. \`others\` is what people bought from other brands after such a click and counts there. New customers are mostly matched by name, so their cost is an estimate. A null cost is unknown, not free: nobody assigned it in Executive yet. ${DAYS} ${RULES}`,
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object(period),
      readOnly: true,
      run(ctx, args) {
        const page = profit.profitPage(ctx, args)
        return {
          period: page.span,
          known_days: page.known,
          complete: page.complete,
          to_know: page.remarks.map(sayRemark),
          compared: page.compared && { days: page.compared.span, days_before: page.compared.beforeSpan },
          campaigns: page.known && page.campaigns.map(({ advice, compared, ...c }) => ({ ...c, compared: compared && { contribution: compared.now.contribution, contribution_before: compared.before.contribution, net_sales: compared.now.net_sales, net_sales_before: compared.before.net_sales }, recommendation: sayAdvice(advice) })),
          ...(page.sees ? {} : { hidden: HIDDEN }),
        }
      },
    },
    {
      name: 'profit_unassigned',
      title: 'What no campaign carries',
      description: `Money and orders of a brand that belong to no campaign yet: charges without a campaign, spend that several brands share, website orders that came without a campaign link, refunds without an order, and sold products without a known brand. Use it to find what a person should sort out. A charge gets its campaign in Executive (the address is in the answer), which only a person can do. An order can get one with orders_assign_campaign when there is a good reason. ${DAYS} ${RULES}`,
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({ ...period, limit: s.int(1, 100, 'How many charges and orders to list. Default 25') }),
      readOnly: true,
      run(ctx, args) {
        const limit = args.limit ?? 25
        const page = profit.profitPage(ctx, args)
        const costs = profit.listCosts(ctx, { ...args, kind: 'open' })
        const orders = profit.listOrders(ctx, { ...args, kind: 'open', limit })
        return {
          period: page.span,
          known_days: page.known,
          to_know: page.remarks.map(sayRemark),
          totals: page.unassigned,
          charges: costs.items.slice(0, limit).map((c) => ({ id: c.id, day: c.day, kind: c.kind, channel: c.channel, label: c.label, amount: c.amount, without_campaign: c.left, shared_by_brands: c.shared })),
          resolve_charges_at: costs.executive,
          orders: orders.items.map((o) => ({ id: o.id, day: o.day, sold: o.sold, products: o.lines.map((l) => `${l.quantity} × ${l.name}`), why: o.reason === 'late' ? 'The click was more than 30 days before the order' : o.reason === 'unknown' ? 'The link is not known here' : 'It came without a campaign link' })),
          orders_in_total: orders.total,
          refunds: profit.listRefunds(ctx, { ...args, kind: 'open' }).items.slice(0, limit),
        }
      },
    },
    {
      name: 'orders_list',
      title: 'Paid website orders',
      description: `Paid website orders of a brand in a period, newest first: order number, day, products of this brand, what they sold for, the campaign and link that got the credit and why, new or repeat customer, affiliate, refunds, and how much of the same order went to other brands. sold is before refunds. net_sales is sold minus what went back for these orders until today; the other tools take a refund off on the day it was booked. There is never a name, phone number or address. Marketplace orders are not in here: marketplaces only report totals. When total is null, nothing is known about this period, and to_know says why. ${RULES}`,
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({
        ...period,
        campaign: s.text(40, 'Only orders of this campaign: its id or its code, for example ZERO-0012'),
        kind: s.pick(['open', 'none', 'cross', 'nocost'], 'open: no campaign and nobody looked at it. none: no campaign. cross: brought by a campaign of another brand. nocost: a product has no cost'),
        search: s.text(80, 'Order number, product or campaign'),
        limit: s.int(1, 100, 'Default 25'),
        offset: s.int(0, 100_000, 'Skip this many, to read on'),
      }),
      readOnly: true,
      run(ctx, { search, ...args }) {
        const { items, total, sold, refunded, sees, remarks } = profit.listOrders(ctx, { ...args, q: search, limit: args.limit ?? 25 })
        return { to_know: remarks.map(sayRemark), total, sold, refunds: refunded, net_sales: sold === null || refunded === null ? null : sold - refunded, orders: items.map((o) => ({ ...o, at: wib(o.at), decision: o.decision && { ...o.decision, at: wib(o.decision.at) } })), ...(sees ? {} : { hidden: HIDDEN }) }
      },
    },
    {
      name: 'orders_assign_campaign',
      title: 'Give an order to a campaign',
      description:
        'Gives one paid website order that came without a campaign link to a campaign of the same brand, or says that it belongs to no campaign (campaign_id null). Only do this when the person asked for it or gave the reason, for example an order after a chat or a live; never guess to make a campaign look better. The reason is kept and shown to the team. An order that came through a tracked link cannot be changed, because that is a fact. It can be taken back at any time with undo: true, and everything is in the activity log.',
      scope: 'campaigns.write',
      need: 'create',
      brand: 'one',
      input: s.object(
        {
          order_id: s.text(160, 'The order number, from orders_list'),
          campaign_id: s.orNull(s.text(40, 'The id or the code of the campaign, for example ZERO-0012, or null for “no campaign”')),
          reason: s.text(300, 'Why, in one sentence. Needed unless you undo'),
          undo: s.bool('Take an earlier decision back'),
        },
        ['order_id'],
      ),
      readOnly: false,
      run(ctx, args) {
        const row = args.undo ? profit.releaseOrder(ctx, args.order_id) : profit.assignOrder(ctx, args.order_id, { campaignId: args.campaign_id ?? null, note: args.reason ?? '' })
        return { order: row.id, campaign: row.campaign, credit: row.credit, reason: row.decision?.note ?? null }
      },
    },
  )
}
