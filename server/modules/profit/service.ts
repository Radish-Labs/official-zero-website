import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { can, stampOf } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { limit } from '../../core/limits.ts'
import { BRANDS, isBrand, type BrandId } from '../../../shared/brands.ts'
import {
  WEBSITE, executiveWords, wordVars,
  type CampaignResult, type CompanyMonth, type CostRow, type DayRow, type ExecutiveState, type OrderRow, type ProductRow, type ProfitPage, type RefundRow, type Remark, type Result, type SourceResult, type Span, type Unassigned,
} from '../../../shared/profit.ts'
import { comparison } from '../../../shared/analytics.ts'
import { addDays, dayOf, daysBetween, daysFrom, isDay, monthOf } from '../../../shared/time.ts'
import type { Stamp } from '../../../shared/types.ts'
import { add, advise, blindSpend, chargeParts, counts, entriesOf, group, refundParts, withoutCosts, type Entry, type OrderRecord, type Records } from './contribution.ts'
import { chargesFor, load, ordersById } from './records.ts'
import { STALE, coverage, creditOrders, freshnessOf, syncExecutive, PART_IDS } from './sync.ts'
import { linkOf, resolvePage } from './executive.ts'

/**
 * May this person or agent see costs and margins? An agent needs the permission of its person and the scope profit.read. Everybody
 * else still sees sales, orders, spend and ROAS.
 */
export const seesProfit = (ctx: Pick<Ctx, 'actor' | 'brand'>) => can(ctx.actor, ctx.brand, 'profit') && (ctx.actor.type !== 'agent' || ctx.actor.scopes.includes('profit.read'))

export function spanOf(input: { from?: string | null; to?: string | null }, now: number): Span {
  const to = input.to || dayOf(now)
  const from = input.from || addDays(to, -27)
  check(isDay(from) && isDay(to) && from <= to && daysBetween(from, to) <= 400, 'Choose a shorter period.')
  return { from, to }
}
/** The same rule as in Analytics and on the overview, so that three pages never show three different changes for the same days. */
export const spanBefore = (span: Span): Span => comparison(span, 'before')!

/** The entries of one brand, and those that belong to no brand at all. */
export type Book = { records: Records; mine: Entry[]; nobody: Entry[] }
export function bookOf(ctx: Pick<Ctx, 'db' | 'brand'>, span: Span): Book {
  const records = load(ctx.db, span, ctx.brand)
  const entries = entriesOf(records)
  return { records, mine: entries.filter((e) => e.brand === ctx.brand), nobody: entries.filter((e) => e.brand === '') }
}

/**
 * Marketplaces do not tell new customers from old ones, and their ads do not bring people to our website. For a whole brand the cost of
 * a new customer is therefore worked out from the campaigns alone.
 */
export function brandResult(entries: Entry[]): Result {
  const result = add(entries)
  return { ...result, cac: add(entries.filter((e) => e.place === 'campaign')).cac }
}

const cut = (result: Result, sees: boolean) => (sees ? result : withoutCosts(result))

/* ---- The page ---- */

export function profitPage(ctx: Ctx, input: { from?: string | null; to?: string | null }): ProfitPage {
  guard(ctx, 'view', 'read')
  const span = spanOf(input, ctx.now)
  const sees = seesProfit(ctx)
  const fresh = freshnessOf(ctx.app)
  const beforeSpan = spanBefore(span)
  const compare = fresh.from !== null && beforeSpan.from >= fresh.from
  const book = bookOf(ctx, span)
  const old = compare ? bookOf(ctx, beforeSpan) : null
  const result = brandResult(book.mine)
  const remarks = remarksOf(ctx, span, book, result, sees)
  return {
    span,
    beforeSpan: compare ? beforeSpan : null,
    sees,
    fresh,
    result: cut(result, sees),
    before: old ? cut(brandResult(old.mine), sees) : null,
    complete: !remarks.some((r) => r.level === 'missing'),
    remarks,
    campaigns: campaignResults(ctx, book, old, sees),
    sources: sourceResults(book.mine, sees),
    unassigned: unassignedOf(book),
    committed: committedOf(ctx),
    deposits: totals(book.records.charges.filter((c) => c.kind === 'deposit' && c.brand === ctx.brand && c.state !== 'void').map((c) => c.amount)),
    company: companyMonths(ctx),
    executive: resolvePage(ctx.app),
  }
}
const totals = (amounts: number[]) => ({ amount: amounts.reduce((a, b) => a + b, 0), count: amounts.length })

export function campaignResults(ctx: Ctx, book: Book, old: Book | null, sees: boolean): CampaignResult[] {
  const now = group(book.mine, (e) => e.campaignId)
  const was = old ? group(old.mine, (e) => e.campaignId) : null
  const promised = committedByCampaign(ctx)
  // What people bought from other brands after a click on one of our campaigns.
  const crossed = new Map<string, { sold: number; orders: Set<string> }>()
  for (const order of book.records.orders) {
    if (order.campaign?.brand !== ctx.brand) continue
    const sold = order.lines.filter((l) => l.brand !== ctx.brand).reduce((sum, l) => sum + l.net, 0)
    if (!sold) continue
    const one = crossed.get(order.campaign.id) ?? { sold: 0, orders: new Set<string>() }
    one.sold += sold
    one.orders.add(order.id)
    crossed.set(order.campaign.id, one)
  }
  const rows = ctx.db.all('SELECT id, code, name, status, archived_at FROM campaigns WHERE brand_id=?', ctx.brand)
  return rows
    .filter((c) => now.has(c.id) || was?.has(c.id) || crossed.has(c.id) || promised.has(c.code))
    .map((c) => {
      const status = c.archived_at ? 'ended' : c.status
      const entries = now.get(c.id) ?? []
      const result = add(entries)
      const cross = crossed.get(c.id)
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        status,
        result: cut(result, sees),
        before: was ? cut(add(was.get(c.id) ?? []), sees) : null,
        others: { sold: cross?.sold ?? 0, orders: cross?.orders.size ?? 0 },
        committed: promised.get(c.code) ?? 0,
        advice: sees ? advise(result, { status, blind: blindSpend(entries) }) : null,
      }
    })
    .sort((a, b) => (b.result.contribution ?? b.result.net_sales) - (a.result.contribution ?? a.result.net_sales))
}

/** Every entry of the brand is in exactly one row, so the rows add up to the result. */
export function sourceResults(entries: Entry[], sees: boolean): SourceResult[] {
  const keyOf = (e: Entry) => (e.campaignId ? 'campaigns' : e.source === 'charge' ? 'spend' : e.source === 'sales' ? e.channel : e.channel === WEBSITE ? 'website' : 'refunds')
  const rank = (key: string) => (key === 'campaigns' ? 0 : key === 'website' ? 1 : key === 'refunds' ? 3 : key === 'spend' ? 4 : 2)
  return [...group(entries, keyOf)]
    .map(([key, list]) => ({ key, result: add(list) }))
    .sort((a, b) => rank(a.key) - rank(b.key) || b.result.net_sales - a.result.net_sales)
    .map((row) => ({ key: row.key, result: cut(row.result, sees) }))
}

export function unassignedOf(book: Book): Unassigned {
  const distinct = (list: Entry[]) => new Set(list.map((e) => e.id)).size
  const spent = (list: Entry[]) => ({ amount: list.reduce((sum, e) => sum + e.ad_spend + e.campaign_costs, 0), count: distinct(list) })
  const sold = (list: Entry[]) => ({ count: distinct(list), sold: list.reduce((sum, e) => sum + e.sold, 0) })
  const back = (list: Entry[]) => ({ count: distinct(list), amount: list.reduce((sum, e) => sum + e.refunds, 0) })
  const of = (list: Entry[], source: Entry['source']) => list.filter((e) => e.source === source)
  const unknown = book.nobody.filter((e) => e.source === 'order' || e.source === 'sales')
  return {
    spend: spent(of(book.mine, 'charge').filter((e) => e.open)),
    orders: sold(of(book.mine, 'order').filter((e) => e.open)),
    refunds: back(of(book.mine, 'refund').filter((e) => e.open)),
    others: sold(of(book.mine, 'order').filter((e) => e.place === 'cross')),
    nobody: {
      spend: spent(of(book.nobody, 'charge')),
      refunds: back(of(book.nobody, 'refund')),
      products: { units: unknown.reduce((sum, e) => sum + e.units, 0), sold: unknown.reduce((sum, e) => sum + e.sold, 0) },
    },
  }
}

function committedOf(ctx: Pick<Ctx, 'db' | 'brand'>) {
  let amount = 0
  let count = 0
  for (const c of ctx.db.all('SELECT * FROM ex_committed')) {
    const { parts, left } = chargeParts({ amount: c.amount, brand: isBrand(c.brand_id) ? c.brand_id : '', given: given(c) })
    const mine = parts.reduce((sum, p) => sum + (p.brand === ctx.brand ? p.amount : 0), 0) + (c.brand_id === ctx.brand ? left : 0)
    if (!mine) continue
    amount += mine
    count++
  }
  return { amount, count }
}
const given = (c: Row) => json<{ campaign: string; brand: string; amount: number }[]>(c.allocations, []).map((a) => ({ code: a.campaign, brand: (isBrand(a.brand) ? a.brand : '') as BrandId | '', campaignId: null, amount: a.amount }))
function committedByCampaign(ctx: Pick<Ctx, 'db'>) {
  const out = new Map<string, number>()
  for (const c of ctx.db.all('SELECT * FROM ex_committed')) for (const g of given(c)) out.set(g.code, (out.get(g.code) ?? 0) + g.amount)
  return out
}

/**
 * Profit and Loss of the whole company, newest month first. Only the owner sees it, and only in the dashboard: the profit permission is
 * given for one brand, and this is about every brand and about salaries.
 */
function companyMonths(ctx: Ctx): CompanyMonth[] | null {
  if (ctx.actor.type !== 'user' || !ctx.actor.owner) return null
  return ctx.db.all('SELECT * FROM ex_months ORDER BY month DESC LIMIT 6').map((m) => {
    const d = json<Record<string, number | null>>(m.data, {})
    return {
      month: m.month,
      complete: !!m.complete,
      why: m.why,
      revenue: d.revenue ?? null,
      product_cost: d.product_cost ?? null,
      packing: d.packing ?? null,
      gross_profit: d.gross_profit ?? null,
      ads: d.ads ?? null,
      other_marketing: d.other_marketing ?? null,
      payroll: d.payroll ?? null,
      operations: d.operations ?? null,
      fees: d.fees ?? null,
      net_profit: d.net_profit ?? null,
    }
  })
}

/**
 * What Executive says is missing, as one sentence that can be translated as a whole, for the reminders and the other pages. The
 * profit page itself shows what Executive wrote.
 */
export function gapSentence(id: string, gap: { source: string; month?: string; note: string }): { text: string; vars: Record<string, string> } {
  if (!id.startsWith('wallet:') || !gap.month) return executiveWords(gap.note)
  const vars = wordVars({ month: gap.month })
  if (/shopee/i.test(gap.source)) return { text: 'The Shopee wallet of {month} is not complete in Executive, so ad costs can be missing.', vars }
  return { text: 'A wallet of {month} is not complete in Executive, so ad costs can be missing.', vars }
}

/** Everything that somebody should know before they trust the number. */
export function remarksOf(ctx: Ctx, span: Span, book: Book, result: Result, sees: boolean): Remark[] {
  const out: Remark[] = []
  const fresh = freshnessOf(ctx.app)
  const today = dayOf(ctx.now)
  if (fresh.from === null) {
    out.push({ key: 'never', level: 'missing', text: 'Nothing was read from Executive yet.', open: 'connection' })
    return out
  }
  if (span.from < fresh.from) out.push({ key: 'from', level: 'missing', text: 'Sales and costs are only known from {day} on.', vars: { day: fresh.from } })
  if (fresh.state === 'failed') out.push({ key: 'failed', level: 'missing', text: 'The last refresh did not work, so the newest orders and costs are missing.', open: 'connection' })
  else if (fresh.state === 'part') out.push({ key: 'part', level: 'missing', text: 'Some parts could not be refreshed. Their older numbers are still used.', open: 'connection' })
  else if (fresh.state === 'off') out.push({ key: 'off', level: 'missing', text: 'Executive is not connected any more. These are the last numbers that arrived.', open: 'connection' })
  else if (fresh.at !== null && ctx.now - fresh.at > STALE) out.push({ key: 'old', level: 'missing', text: 'The numbers are older than 6 hours.', open: 'connection' })
  if (sees && result.no_cost?.units) out.push({ key: 'cost', level: 'missing', text: 'Product cost is missing for {units} sold products ({net}). The real result is lower.', vars: { units: result.no_cost.units, net: result.no_cost.net }, open: 'products' })
  // What Executive itself says is missing. A gap without a month is there all the time, so it is only a note. Two of them are said more
  // exactly for this period: the day on which the sales start (above) and the payment fees (below).
  const gaps = ctx.db.all("SELECT * FROM ex_gaps WHERE (month = '' OR (month >= ? AND month <= ?)) AND brand_id IN (?, '') AND id NOT IN ('sales-history', 'payment-fees') ORDER BY month DESC, id", monthOf(span.from), monthOf(span.to), ctx.brand)
  for (const g of gaps) {
    const wallet = (g.id as string).startsWith('wallet')
    out.push({ key: `gap:${g.id}`, level: g.month || wallet ? 'missing' : 'note', text: g.month ? '{source}, {month}: {note}' : wallet ? '{source}: {note}' : '{note}', vars: { source: g.source, ...(g.month ? { month: g.month } : {}), note: g.note }, ...(wallet ? { open: 'costs' as const } : {}) })
  }
  const over = book.records.charges.filter((c) => counts(c) && chargeParts(c).over)
  if (over.length) out.push({ key: 'over', level: 'missing', text: over.length === 1 ? 'More of a charge was given to campaigns than was paid. Correct it in Executive.' : 'More was given to campaigns than was paid for {n} charges. Correct them in Executive.', vars: { n: over.length }, open: 'costs' })
  const waiting = book.records.charges.filter((c) => c.state === 'pending' && c.kind !== 'deposit' && (c.brand === ctx.brand || c.given.some((g) => g.brand === ctx.brand)))
  if (waiting.length) out.push({ key: 'pending', level: 'missing', text: waiting.length === 1 ? 'One charge ({amount}) waits for approval in Executive and is not counted yet.' : '{n} charges ({amount}) wait for approval in Executive and are not counted yet.', vars: { n: waiting.length, amount: waiting.reduce((sum, c) => sum + c.amount, 0) }, open: 'costs' })
  const shop = websiteGap(ctx, span, book)
  if (shop) out.push({ key: 'website', level: 'missing', text: 'The order list and the daily sales of the website differ by {amount} in Executive.', vars: { amount: shop }, open: 'orders' })
  const fees = sees ? (result.unknown_fees ?? 0) : 0
  if (fees) out.push({ key: 'fees', level: 'note', text: fees === 1 ? 'The payment fee of one order is not known yet, so it is not in the costs.' : 'The payment fee of {n} orders is not known yet, so it is not in the costs.', vars: { n: fees } })
  if (span.to >= today) out.push({ key: 'today', level: 'note', text: 'Today is not over yet.' })
  const old = spanBefore(span)
  if (old.from >= fresh.from) {
    const shared = monthOf(span.from)
    const gap = ctx.db.get("SELECT month FROM ex_gaps WHERE id LIKE 'wallet%' AND month >= ? AND month <= ? AND month < ? AND brand_id IN (?, '') ORDER BY month LIMIT 1", monthOf(old.from), monthOf(old.to), shared, ctx.brand)
    if (gap) out.push({ key: 'before', level: 'note', text: 'In the period before, {month} is not complete in Executive, so its costs look too low.', vars: { month: gap.month } })
  }
  return out
}

/** The daily total of the website is not used for sums, but it has to agree with the orders. Half a percent is rounding and timing. */
function websiteGap(ctx: Pick<Ctx, 'db' | 'brand' | 'now'>, span: Span, book: Book): number {
  const last = addDays(dayOf(ctx.now), -1)
  const to = span.to < last ? span.to : last
  if (to < span.from) return 0
  const daily = ctx.db.get<{ net: number | null }>('SELECT sum(net) AS net FROM ex_sales WHERE brand_id=? AND channel=? AND day >= ? AND day <= ?', ctx.brand, WEBSITE, span.from, to)?.net
  if (daily == null) return 0
  const orders = book.mine.reduce((sum, e) => sum + (e.source === 'order' && e.day <= to ? e.sold : 0), 0)
  const gap = Math.abs(daily - orders)
  return gap > Math.max(1000, daily * 0.005) ? gap : 0
}

/* ---- The records behind the numbers ---- */

type OrderFilter = { from?: string | null; to?: string | null; campaign?: string | null; kind?: string | null; q?: string | null; limit?: number; offset?: number }

/** Website orders of a period with this brand's products. Never a name, a phone number or an address: Executive does not even send them. */
export function listOrders(ctx: Ctx, input: OrderFilter): { items: OrderRow[]; total: number; sold: number; sees: boolean } {
  guard(ctx, 'view', 'read')
  const span = spanOf(input, ctx.now)
  const sees = seesProfit(ctx)
  const records = load(ctx.db, span, ctx.brand)
  const rows = rowsFor(ctx, records.orders, sees)
  const q = input.q?.trim().toLowerCase()
  const kept = rows.filter((r) => {
    if (input.campaign && r.campaign?.id !== input.campaign) return false
    if (input.kind === 'open' && (r.campaign || r.decision)) return false
    if (input.kind === 'none' && r.campaign) return false
    if (input.kind === 'cross' && (!r.campaign || r.campaign.brand === ctx.brand)) return false
    if (input.kind === 'nocost' && !r.lines.some((l) => l.cost === null)) return false
    if (input.kind === 'unknown' && !r.lines.some((l) => l.brand === '')) return false
    if (q && !`${r.id} ${r.lines.map((l) => `${l.name} ${l.sku}`).join(' ')} ${r.campaign?.name ?? ''} ${r.campaign?.code ?? ''}`.toLowerCase().includes(q)) return false
    // An order in which only the brand of a product is unknown is shown on demand, not in the usual list.
    return input.kind === 'unknown' || r.lines.some((l) => l.brand === ctx.brand)
  })
  kept.sort((a, b) => b.at - a.at)
  const offset = Math.max(0, input.offset ?? 0)
  return { items: kept.slice(offset, offset + Math.min(500, input.limit ?? 50)), total: kept.length, sold: kept.reduce((sum, r) => sum + r.sold, 0), sees }
}

export function getOrder(ctx: Ctx, id: string): OrderRow & { sees: boolean } {
  guard(ctx, 'view', 'read')
  const order = ordersById(ctx.db, [id]).get(id)
  if (!order || !mayTouch(ctx, order)) fail(404, 'This order is not here any more.', {}, 'missing')
  const sees = seesProfit(ctx)
  return { ...rowsFor(ctx, [order], sees)[0], sees }
}
const mayTouch = (ctx: Pick<Ctx, 'db' | 'brand'>, order: OrderRecord) => order.lines.some((l) => l.brand === ctx.brand)

function rowsFor(ctx: Ctx, orders: OrderRecord[], sees: boolean): OrderRow[] {
  if (!orders.length) return []
  const campaigns = new Map(ctx.db.all('SELECT id, code, name, brand_id FROM campaigns').map((c) => [c.id, c]))
  const links = new Map(ctx.db.all('SELECT id, label FROM links WHERE brand_id=?', ctx.brand).map((l) => [l.id, l.label as string]))
  const decisions = new Map(ctx.db.all('SELECT * FROM order_credits WHERE brand_id=?', ctx.brand).map((d) => [d.order_id, d]))
  const refunds = group2(ctx.db.all("SELECT order_id, brand_id, day, amount FROM ex_refunds WHERE order_id <> '' ORDER BY day"), (r) => r.order_id as string)
  const raw = new Map<string, Row>()
  for (let i = 0; i < orders.length; i += 400) {
    const ids = orders.slice(i, i + 400).map((o) => o.id)
    for (const r of ctx.db.all(`SELECT order_id, platform, paid_at, credit, credit_note, returned_units FROM ex_orders WHERE order_id IN (${ids.map(() => '?').join(',')})`, ...ids)) raw.set(r.order_id, r)
  }
  return orders.map((o) => {
    const row = raw.get(o.id)!
    const mine = o.lines.filter((l) => l.brand === ctx.brand)
    const sum = (list: (number | null)[]) => (list.every((v) => v === null) ? null : list.reduce<number>((total, v) => total + (v ?? 0), 0))
    const sold = mine.reduce((total, l) => total + l.net, 0)
    const cost = sum(mine.map((l) => l.cost))
    const packing = sum(mine.map((l) => l.packing))
    const variable = sum(mine.map((l) => l.variable))
    const others = group2(o.lines.filter((l) => l.brand && l.brand !== ctx.brand), (l) => l.brand as BrandId)
    const campaign = o.campaign ? campaigns.get(o.campaign.id) : undefined
    const decision = decisions.get(o.id)
    const own = campaign?.brand_id === ctx.brand
    return {
      id: o.id,
      at: row.paid_at,
      day: o.day,
      website: row.platform === 'jenang_gemi_website' ? 'jenanggemi.com' : 'zerofoods.id',
      sold,
      ...(sees ? { product_cost: cost, packing, variable_costs: variable, earned: cost === null ? null : sold - cost - (packing ?? 0) - (variable ?? 0) } : {}),
      // Of the other brands only the amount shows, because the team of this brand may not have them.
      lines: o.lines.filter((l) => l.brand === ctx.brand || l.brand === '').map((l) => ({ name: l.name, sku: l.sku, quantity: l.quantity, net: l.net, brand: l.brand, ...(sees && l.brand === ctx.brand ? { cost: l.cost } : {}) })),
      others: [...others].map(([brand, list]) => ({ brand, net: list.reduce((total, l) => total + l.net, 0) })),
      campaign: campaign ? { id: own ? campaign.id : '', code: own ? campaign.code : '', name: own ? campaign.name : '', brand: campaign.brand_id } : null,
      link: o.linkId && links.has(o.linkId) ? { id: o.linkId, label: links.get(o.linkId)! } : null,
      credit: row.credit,
      reason: row.credit_note,
      decision: decision && (own || !campaign) ? { note: decision.note, by: json<Stamp>(decision.by, { type: 'system', id: '', name: '' }), at: decision.at, campaign: !!decision.campaign_id } : null,
      customer: o.customer,
      matchedBy: o.matchedBy,
      affiliate: o.affiliate,
      returned: row.returned_units,
      refunds: (refunds.get(o.id) ?? []).flatMap((r) => refundParts({ id: '', orderId: o.id, brand: isBrand(r.brand_id) ? r.brand_id : '', day: r.day, amount: r.amount, label: '' }, o).filter((p) => p.brand === ctx.brand).map((p) => ({ day: r.day as string, amount: p.amount }))),
    } satisfies OrderRow
  })
}
function group2<T, K>(list: T[], key: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const item of list) {
    const k = key(item)
    const had = out.get(k)
    if (had) had.push(item)
    else out.set(k, [item])
  }
  return out
}

/** Charges of a period: what they were for, who carries them, and why some do not count. */
export function listCosts(ctx: Ctx, input: { from?: string | null; to?: string | null; kind?: string | null; campaign?: string | null }): { items: CostRow[]; counted: number; left: number; shared: number; committed: { id: string; label: string; amount: number; due: string }[]; executive: string | null } {
  guard(ctx, 'view', 'read')
  const span = spanOf(input, ctx.now)
  const names = new Map(ctx.db.all('SELECT id, code, name FROM campaigns WHERE brand_id=?', ctx.brand).map((c) => [c.code as string, c]))
  const items = chargesFor(ctx.db, span, ctx.brand).flatMap((c): CostRow[] => {
    const { parts, left, over } = chargeParts(c)
    const own = parts.filter((p) => p.brand === ctx.brand)
    const ours = own.reduce((sum, p) => sum + p.amount, 0) + (c.brand === ctx.brand ? left : 0)
    const row: CostRow = {
      id: c.id,
      day: c.paid,
      month: monthOf(c.day),
      kind: c.kind as CostRow['kind'],
      channel: c.channel,
      label: c.label,
      amount: c.amount,
      mine: ours,
      counted: counts(c),
      why: c.why,
      state: c.state,
      source: c.source,
      given: own.map((p) => ({ campaignId: p.campaignId, code: p.code, name: names.get(p.code)?.name ?? '', amount: p.amount })),
      others: parts.filter((p) => p.brand !== ctx.brand).reduce((sum, p) => sum + p.amount, 0),
      left,
      settled: c.settled,
      over,
      shared: c.brand === '',
    }
    if (input.campaign && !row.given.some((g) => g.campaignId === input.campaign)) return []
    if (input.kind === 'ads' && row.kind === 'campaign_cost') return []
    if (input.kind === 'campaign_cost' && row.kind !== 'campaign_cost') return []
    if (input.kind === 'open' && !(row.counted && ((row.left !== 0 && !row.settled) || row.given.some((g) => !g.campaignId)))) return []
    return [row]
  })
  const counted = items.filter((r) => r.counted)
  const committed = ctx.db.all('SELECT * FROM ex_committed ORDER BY due, id').flatMap((c) => {
    const split = chargeParts({ amount: c.amount, brand: isBrand(c.brand_id) ? c.brand_id : '', given: given(c) })
    const mine = split.parts.reduce((sum, p) => sum + (p.brand === ctx.brand ? p.amount : 0), 0) + (c.brand_id === ctx.brand ? split.left : 0)
    if (!mine || (input.campaign && !split.parts.some((p) => names.get(p.code)?.id === input.campaign))) return []
    return [{ id: c.id as string, label: c.label as string, amount: mine, due: c.due as string }]
  })
  return {
    items,
    counted: counted.reduce((sum, r) => sum + r.mine, 0),
    left: counted.filter((r) => !r.shared).reduce((sum, r) => sum + r.left, 0),
    shared: counted.filter((r) => r.shared).reduce((sum, r) => sum + r.left, 0),
    committed,
    executive: resolvePage(ctx.app),
  }
}

export function listRefunds(ctx: Ctx, input: { from?: string | null; to?: string | null; campaign?: string | null; kind?: string | null }): { items: RefundRow[]; total: number } {
  guard(ctx, 'view', 'read')
  const span = spanOf(input, ctx.now)
  const records = load(ctx.db, span, ctx.brand)
  const names = new Map(ctx.db.all('SELECT id, name FROM campaigns WHERE brand_id=?', ctx.brand).map((c) => [c.id as string, c.name as string]))
  const items = records.refunds.flatMap((r): RefundRow[] => {
    const order = records.refunded.get(r.orderId)
    const part = refundParts(r, order).find((p) => p.brand === ctx.brand || p.brand === '')
    if (!part) return []
    const campaign = order?.campaign && names.has(order.campaign.id) ? { id: order.campaign.id, name: names.get(order.campaign.id)! } : null
    const mine = part.brand === ctx.brand
    if (input.campaign && campaign?.id !== input.campaign) return []
    if (input.kind === 'open' && (r.orderId || !mine)) return []
    if (input.kind === 'shared' ? mine : input.kind && !mine) return []
    return [{ id: r.id, day: r.day, amount: part.amount, label: r.label, order: r.orderId, website: !!order, orderDay: order?.day ?? null, mine, campaign }]
  })
  items.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
  // The sum is the one in the result of the brand. What belongs to no brand is in the list, but not in it.
  return { items, total: items.reduce((sum, r) => sum + (r.mine || input.kind === 'shared' ? r.amount : 0), 0) }
}

/** What was sold: website products one by one, every other channel as one row, because that is all it reports. */
export function listProducts(ctx: Ctx, input: { from?: string | null; to?: string | null; campaign?: string | null }): { items: ProductRow[]; sees: boolean } {
  guard(ctx, 'view', 'read')
  const span = spanOf(input, ctx.now)
  const sees = seesProfit(ctx)
  const records = load(ctx.db, span, ctx.brand)
  const rows = new Map<string, ProductRow & { cost: number | null; other: number }>()
  const put = (key: string, start: Pick<ProductRow, 'name' | 'sku' | 'channel'>, units: number, net: number, cost: number | null, other: number, missing: number) => {
    const row = rows.get(key) ?? { key, ...start, units: 0, net: 0, cost: null, missing: 0, other: 0 }
    row.units += units
    row.net += net
    row.missing += missing
    row.other += other
    if (cost !== null) row.cost = (row.cost ?? 0) + cost
    rows.set(key, row)
  }
  for (const o of records.orders) {
    if (input.campaign && o.campaign?.id !== input.campaign) continue
    for (const l of o.lines) if (l.brand === ctx.brand) put(`p:${l.sku || l.name}`, { name: l.name, sku: l.sku, channel: WEBSITE }, l.quantity, l.net, l.cost, (l.packing ?? 0) + (l.variable ?? 0), l.cost === null ? l.quantity : 0)
  }
  if (!input.campaign)
    for (const s of records.sales) if (s.brand === ctx.brand) put(`c:${s.channel}`, { name: '', sku: '', channel: s.channel }, s.units, s.net, s.cost, (s.packing ?? 0) + (s.variable ?? 0), s.cost === null ? s.units : Math.min(s.units, s.unitsWithoutCost))
  const items = [...rows.values()].map(({ other, cost, ...r }) => (sees ? { ...r, cost, before_marketing: cost === null ? null : r.net - cost - other } : { ...r, missing: 0 }))
  return { items: items.sort((a, b) => b.net - a.net), sees }
}

/** One value per day, for the chart and for exports. */
export function profitDays(ctx: Ctx, input: { from?: string | null; to?: string | null; campaign?: string | null }): DayRow[] {
  guard(ctx, 'view', 'read')
  const span = spanOf(input, ctx.now)
  const sees = seesProfit(ctx)
  const from = freshnessOf(ctx.app).from
  if (!from) return []
  const { mine } = bookOf(ctx, span)
  const days = group(input.campaign ? mine.filter((e) => e.campaignId === input.campaign) : mine, (e) => e.day)
  const today = dayOf(ctx.now)
  // A day that was never read is left out. It is not a day without sales.
  return daysFrom(span.from < from ? from : span.from, span.to > today ? today : span.to).map((day) => ({ day, result: cut(input.campaign ? add(days.get(day) ?? []) : brandResult(days.get(day) ?? []), sees) }))
}

export function campaignProfit(ctx: Ctx, id: string, input: { from?: string | null; to?: string | null }) {
  guard(ctx, 'view', 'read')
  const page = profitPage(ctx, input)
  const row = ctx.db.get('SELECT id, code, name, status, budget, target_roas, archived_at FROM campaigns WHERE id=? AND brand_id=?', id, ctx.brand) ?? fail(404, 'This campaign is not here any more.', {}, 'missing')
  const found = page.campaigns.find((c) => c.id === id)
  const status = row.archived_at ? 'ended' : row.status
  const nothing = add([])
  return {
    span: page.span,
    sees: page.sees,
    executive: page.executive,
    budget: row.budget as number | null,
    targetRoas: row.target_roas as number | null,
    campaign: found ?? { id: row.id as string, code: row.code as string, name: row.name as string, status: status as string, result: cut(nothing, page.sees), before: null, others: { sold: 0, orders: 0 }, committed: 0, advice: page.sees ? advise(nothing, { status }) : null },
  }
}

/* ---- Giving an order to a campaign ---- */

/**
 * For an order that came without a link, for example after a chat or a live. A tracked link always wins over this, because it is a
 * fact. The decision survives every refresh, can be taken back, and stays in the activity log. It is the decision of one brand: when an
 * order also holds products of another one, that team neither reads the reason nor takes it back.
 */
export function assignOrder(ctx: Ctx, orderId: string, input: { campaignId: string | null; note: string }): OrderRow {
  guard(ctx, 'create', 'campaigns.write')
  const note = input.note.normalize('NFC').trim()
  check([...note].length >= 3, 'Say why, in a few words. It helps whoever looks at this later.')
  check([...note].length <= 300, 'This note is too long. {max} characters is the limit.', 400, { max: 300 })
  const order = ordersById(ctx.db, [orderId]).get(orderId)
  if (!order || !mayTouch(ctx, order)) fail(404, 'This order is not here any more.', {}, 'missing')
  const row = ctx.db.get('SELECT credit, campaign_id FROM ex_orders WHERE order_id=?', orderId)!
  check(row.credit !== 'link' && row.credit !== 'campaign', 'This order came through a campaign link. That is a fact and cannot be changed by hand.', 409, {}, 'tracked')
  const campaign = input.campaignId ? ctx.db.get('SELECT id, name FROM campaigns WHERE id=? AND brand_id=?', input.campaignId, ctx.brand) : null
  if (input.campaignId && !campaign) fail(404, 'This campaign is not here any more.', {}, 'missing')
  if (order.campaign && order.campaign.brand !== ctx.brand) fail(409, 'The team of {brand} already gave this order to one of its campaigns.', { brand: BRANDS[order.campaign.brand].name }, 'other-brand')
  const before = ctx.db.get('SELECT campaign_id, note FROM order_credits WHERE order_id=? AND brand_id=?', orderId, ctx.brand)
  ctx.db.tx(() => {
    ctx.db.run(
      'INSERT INTO order_credits (order_id, brand_id, campaign_id, note, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (order_id, brand_id) DO UPDATE SET campaign_id=excluded.campaign_id, note=excluded.note, by=excluded.by, at=excluded.at',
      orderId, ctx.brand, campaign?.id ?? null, note, JSON.stringify(stampOf(ctx.actor)), ctx.now,
    )
    creditOrders(ctx.db, orderId)
    audit(ctx, 'order.credit', { type: 'order', id: orderId, name: orderId }, note, { campaign: campaign?.id ?? null, before: before ?? null })
    touch(ctx, 'profit')
  })
  return getOrder(ctx, orderId)
}

export function releaseOrder(ctx: Ctx, orderId: string): OrderRow {
  guard(ctx, 'create', 'campaigns.write')
  const order = ordersById(ctx.db, [orderId]).get(orderId)
  if (!order || !mayTouch(ctx, order)) fail(404, 'This order is not here any more.', {}, 'missing')
  const before = ctx.db.get('SELECT campaign_id, note, by FROM order_credits WHERE order_id=? AND brand_id=?', orderId, ctx.brand)
  if (order.campaign && order.campaign.brand !== ctx.brand) fail(409, 'The team of {brand} already gave this order to one of its campaigns.', { brand: BRANDS[order.campaign.brand].name }, 'other-brand')
  if (before)
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM order_credits WHERE order_id=? AND brand_id=?', orderId, ctx.brand)
      creditOrders(ctx.db, orderId)
      audit(ctx, 'order.credit-undo', { type: 'order', id: orderId, name: orderId }, before.note, { before })
      touch(ctx, 'profit')
    })
  return getOrder(ctx, orderId)
}

/** The campaigns that somebody can choose, the running ones first. */
export function campaignChoices(ctx: Ctx) {
  guard(ctx, 'view', 'read')
  return ctx.db
    .all("SELECT id, code, name, status FROM campaigns WHERE brand_id=? AND archived_at IS NULL AND status <> 'draft' ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, seq DESC", ctx.brand)
    .map((c) => ({ id: c.id as string, code: c.code as string, name: c.name as string, status: c.status as string }))
}

/* ---- The link to Executive ---- */

export function executiveState(ctx: Ctx): ExecutiveState {
  guard(ctx, 'view', 'read')
  const { db, app } = ctx
  const link = linkOf(app)
  const last = db.get("SELECT counts FROM sync_runs WHERE source='executive' AND state<>'running' ORDER BY id DESC LIMIT 1")
  const parts = json<Record<string, { ok: boolean; count: number; note: string }>>(last?.counts, {})
  const covered = coverage(db)
  const sent = db.get('SELECT count(*) AS n, coalesce(sum(shared_version >= version), 0) AS shared FROM campaigns WHERE brand_id=?', ctx.brand)!
  return {
    ...freshnessOf(app),
    linked: !!link,
    sends: !!link?.write,
    host: link ? new URL(link.url).host : '',
    parts: PART_IDS.map((id) => ({ id, ok: parts[id]?.ok ?? false, at: covered[id]?.at ?? null, count: parts[id]?.count ?? null, note: parts[id]?.note ?? '' })),
    gaps: db.all("SELECT * FROM ex_gaps WHERE brand_id IN (?, '') ORDER BY month DESC, id", ctx.brand).map((g) => ({ id: g.id, brand: g.brand_id, source: g.source, month: g.month, note: g.note })),
    campaigns: { all: sent.n, shared: sent.shared },
    page: resolvePage(app),
  }
}

/** A person asked for it. It works in the background when Executive is slow, and the page then waits for the next pulse. */
export async function refreshNow(ctx: Ctx): Promise<ExecutiveState> {
  guard(ctx, 'profit', 'profit.read')
  check(linkOf(ctx.app), 'Executive is not connected yet.', 409, {}, 'off')
  limit(ctx.db, ctx.now, 'executive-refresh', 'all', 12, 10 * 60_000)
  const run = syncExecutive(ctx.app)
  await Promise.race([run, new Promise((done) => setTimeout(done, 20_000).unref?.())])
  return executiveState({ ...ctx, now: ctx.app.now() })
}

/* ---- Files ---- */

const cell = (value: string | number | null | undefined) => {
  if (value == null) return ''
  if (typeof value === 'number') return String(Math.round(value * 10_000) / 10_000).replace('.', ',')
  // A cell that starts like a formula would run in Excel.
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
/** Semicolons and decimal commas, because that is what Excel and Sheets expect in Indonesia. The mark in front keeps the letters right. */
export const csv = (head: string[], rows: (string | number | null | undefined)[][]) => '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n'

export const EXPORTS = ['campaigns', 'days', 'orders', 'costs'] as const
export function exportCsv(ctx: Ctx, kind: string, input: { from?: string | null; to?: string | null }): { name: string; text: string } {
  guard(ctx, 'view', 'read')
  check((EXPORTS as readonly string[]).includes(kind), 'There is no such file.', 404)
  const span = spanOf(input, ctx.now)
  const sees = seesProfit(ctx)
  audit(ctx, 'profit.exported', { type: 'brand', id: ctx.brand, name: BRANDS[ctx.brand].name }, `${kind} ${span.from} – ${span.to}`)
  const name = `${ctx.brand}-${kind}-${span.from}-${span.to}.csv`
  const own = (r: Result) => (sees ? [r.product_cost, r.packing, r.variable_costs] : [])
  const head = ['Sold', 'Refunds', 'Net sales', ...(sees ? ['Product cost', 'Packing', 'Other costs per order'] : []), 'Ad spend', 'Other campaign costs', ...(sees ? ['Contribution', 'Margin', 'Break-even ROAS'] : []), 'ROAS', 'Website orders', 'New customers', 'Cost per order', 'Cost per new customer', ...(sees ? ['Products without cost'] : [])]
  const line = (r: Result) => [r.sold, r.refunds, r.net_sales, ...own(r), r.ad_spend, r.campaign_costs, ...(sees ? [r.contribution, r.margin, r.break_even_roas] : []), r.roas, r.orders, r.new_customers, r.cost_per_order, r.cac, ...(sees ? [r.no_cost?.units ?? 0] : [])]
  if (kind === 'campaigns') {
    const page = profitPage(ctx, input)
    const none = { ...add([]), ad_spend: page.unassigned.spend.amount, sold: page.unassigned.orders.sold, net_sales: page.unassigned.orders.sold, orders: page.unassigned.orders.count }
    return {
      name,
      text: csv(['Code', 'Campaign', 'Status', ...head], [
        ...page.campaigns.map((c) => [c.code, c.name, c.status, ...line(c.result)]),
        ['', 'Without a campaign: website orders and spend', '', ...head.map((h) => (h === 'Sold' || h === 'Net sales' ? none.sold : h === 'Ad spend' ? none.ad_spend : h === 'Website orders' ? none.orders : null))],
        ['', `${BRANDS[ctx.brand].name}, all channels`, '', ...line(page.result)],
      ]),
    }
  }
  if (kind === 'days') return { name, text: csv(['Day', ...head], profitDays(ctx, input).map((d) => [d.day, ...line(d.result)])) }
  if (kind === 'orders') {
    const { items } = listOrders(ctx, { ...input, limit: 500 })
    const all = [...items]
    for (let offset = 500; all.length === offset; offset += 500) all.push(...listOrders(ctx, { ...input, limit: 500, offset }).items)
    return {
      name,
      text: csv(['Order', 'Day', 'Website', 'Products', 'Net sales', ...(sees ? ['Product cost', 'Packing', 'Other costs per order'] : []), 'Campaign code', 'Campaign', 'Credit', 'Customer', 'Affiliate', 'Refunded', 'Other brands'], all.map((o) => [
        o.id, o.day, o.website, o.lines.map((l) => `${l.quantity} × ${l.name}`).join(', '), o.sold, ...(sees ? [o.product_cost, o.packing, o.variable_costs] : []), o.campaign?.code ?? '', o.campaign?.name ?? '', o.credit, o.customer, o.affiliate ? 'yes' : '', o.refunds.reduce((sum, r) => sum + r.amount, 0), o.others.map((x) => `${BRANDS[x.brand].name} ${x.net}`).join(', '),
      ])),
    }
  }
  return {
    name,
    text: csv(['Id', 'Day', 'Kind', 'Channel', 'Label', 'Amount', `Carried by ${BRANDS[ctx.brand].name}`, 'Counted', 'Why', 'State', 'Campaigns', 'Without a campaign'], listCosts(ctx, input).items.map((c) => [
      c.id, c.day, c.kind, c.channel, c.label, c.amount, c.mine, c.counted ? 'yes' : 'no', c.why, c.state, c.given.map((g) => `${g.code} ${g.amount}`).join(', '), c.counted ? c.left : null,
    ])),
  }
}

