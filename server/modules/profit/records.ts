import type { Db, Row } from '../../core/db.ts'
import { isBrand, type BrandId } from '../../../shared/brands.ts'
import { WEBSITE, type Span } from '../../../shared/profit.ts'
import type { ChargeRecord, OrderRecord, Records } from './contribution.ts'

/** Reads the copy of Executive's records into the plain shapes that contribution.ts works with. */

/** Which website sells which brands. An order line without a brand shows up at the brands of its website. */
const WEBSITES: Record<BrandId, string> = { zero: 'zero_website', zfit: 'zero_website', 'jenang-gemi': 'jenang_gemi_website' }

const brandOr = (value: string): BrandId | '' => (isBrand(value) ? value : '')

function toOrders(rows: Row[], lines: Row[], campaignBrand: Map<string, BrandId>): OrderRecord[] {
  const byOrder = new Map<string, Row[]>()
  for (const line of lines) {
    const list = byOrder.get(line.order_id)
    if (list) list.push(line)
    else byOrder.set(line.order_id, [line])
  }
  return rows.map((o) => {
    const brand = o.campaign_id ? campaignBrand.get(o.campaign_id) : undefined
    return {
      id: o.order_id,
      day: o.day,
      customer: o.customer,
      matchedBy: o.matched_by,
      affiliate: !!o.affiliate,
      campaign: brand ? { id: o.campaign_id, brand } : null,
      linkId: o.link_id,
      decided: o.decided ? o.decided.split(',') : [],
      lines: (byOrder.get(o.order_id) ?? []).map((l) => ({ brand: brandOr(l.brand_id), sku: l.sku, name: l.name, quantity: l.quantity, net: l.net, cost: l.cost, packing: l.packing, variable: l.variable })),
    }
  })
}

export const campaignBrands = (db: Db) => new Map(db.all<{ id: string; brand_id: BrandId }>('SELECT id, brand_id FROM campaigns').map((c) => [c.id, c.brand_id]))

const marks = (list: unknown[]) => list.map(() => '?').join(',')
function inBlocks<T>(ids: string[], read: (ids: string[]) => T[]): T[] {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 400) out.push(...read(ids.slice(i, i + 400)))
  return out
}

const DECIDED = '(SELECT group_concat(d.brand_id) FROM order_credits d WHERE d.order_id = o.order_id) AS decided'
/** The orders with these numbers, with every line. Orders that Executive no longer lists are left out. */
export function ordersById(db: Db, ids: string[]): Map<string, OrderRecord> {
  const unique = [...new Set(ids)].filter(Boolean)
  if (!unique.length) return new Map()
  const rows = inBlocks(unique, (part) => db.all(`SELECT o.*, ${DECIDED} FROM ex_orders o WHERE o.gone_at IS NULL AND o.order_id IN (${marks(part)})`, ...part))
  const lines = inBlocks(unique, (part) => db.all(`SELECT * FROM ex_lines WHERE order_id IN (${marks(part)}) ORDER BY order_id, line`, ...part))
  return new Map(toOrders(rows, lines, campaignBrands(db)).map((o) => [o.id, o]))
}

/**
 * What somebody assigned to each campaign in Executive, by campaign id and whatever the period: `ads`, `tax`, `campaign_cost`. A campaign
 * that is not in it has costs that nobody knows. A bill that nobody paid yet is not a cost, and neither is a charge that still waits for
 * somebody in Executive or that Executive does not count, so they are not in it either: see `counts`.
 */
export function assignedKinds(db: Db, brand: BrandId): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const rows = db.all<{ id: string; kind: string }>(
    "SELECT DISTINCT a.campaign_id AS id, s.kind FROM ex_allocations a JOIN ex_spend s ON s.id=a.spend_id WHERE a.brand_id=? AND a.campaign_id IS NOT NULL AND s.gone_at IS NULL AND s.state='posted' AND s.counted=1",
    brand,
  )
  for (const { id, kind } of rows) out.set(id, (out.get(id) ?? new Set()).add(kind))
  return out
}

/**
 * What people bought from other brands after a click on a campaign of this one, by campaign. An order can hold nothing of this brand at
 * all, and then it is in none of its records, so these are read on their own. A product whose brand nobody knows is not one of them.
 */
export function soldForOthers(db: Db, span: Span, brand: BrandId): Map<string, { sold: number; orders: number }> {
  const rows = db.all<{ id: string; sold: number; orders: number }>(
    `SELECT o.campaign_id AS id, sum(l.net) AS sold, count(DISTINCT o.order_id) AS orders FROM ex_orders o
       JOIN campaigns c ON c.id = o.campaign_id JOIN ex_lines l ON l.order_id = o.order_id
     WHERE c.brand_id = ? AND l.brand_id NOT IN (?, '') AND l.net <> 0 AND o.gone_at IS NULL AND o.day >= ? AND o.day <= ? GROUP BY o.campaign_id`,
    brand, brand, span.from, span.to,
  )
  return new Map(rows.map(({ id, sold, orders }) => [id, { sold, orders }]))
}

export function chargesFor(db: Db, span: Span, brand: BrandId | null): ChargeRecord[] {
  const mine = brand ? " AND (s.brand_id IN (?, '') OR EXISTS (SELECT 1 FROM ex_allocations a WHERE a.spend_id = s.id AND a.brand_id = ?))" : ''
  const rows = db.all(`SELECT s.* FROM ex_spend s WHERE s.gone_at IS NULL AND s.counts_on >= ? AND s.counts_on <= ?${mine} ORDER BY s.day DESC, s.id`, span.from, span.to, ...(brand ? [brand, brand] : []))
  if (!rows.length) return []
  const given = new Map<string, ChargeRecord['given']>()
  for (const a of inBlocks(rows.map((r) => r.id as string), (part) => db.all(`SELECT * FROM ex_allocations WHERE spend_id IN (${marks(part)}) ORDER BY spend_id, campaign_code`, ...part))) {
    const list = given.get(a.spend_id) ?? []
    list.push({ code: a.campaign_code, brand: brandOr(a.brand_id), campaignId: a.campaign_id, amount: a.amount })
    given.set(a.spend_id, list)
  }
  return rows.map((r) => ({ id: r.id, brand: brandOr(r.brand_id), day: r.counts_on, paid: r.day, kind: r.kind, channel: r.channel, label: r.label, amount: r.amount, counted: !!r.counted, why: r.why, state: r.state, source: r.source, settled: !!r.no_campaign, given: given.get(r.id) ?? [] }))
}

/**
 * Everything that touches one brand in a period, or everything at all when no brand is given. Orders come with all their lines, because
 * an order can hold two brands; the entries of the other brand are dropped later, by brand.
 */
export function load(db: Db, span: Span, brand: BrandId | null): Records {
  const brandOf = campaignBrands(db)
  const some = brand ? " AND EXISTS (SELECT 1 FROM ex_lines l WHERE l.order_id = o.order_id AND (l.brand_id = ? OR (o.platform = ? AND l.brand_id = '')))" : ''
  const values = brand ? [span.from, span.to, brand, WEBSITES[brand]] : [span.from, span.to]
  const rows = db.all(`SELECT o.*, ${DECIDED} FROM ex_orders o WHERE o.gone_at IS NULL AND o.day >= ? AND o.day <= ?${some} ORDER BY o.paid_at, o.order_id`, ...values)
  const lines = db.all(`SELECT l.* FROM ex_lines l JOIN ex_orders o ON o.order_id = l.order_id WHERE o.gone_at IS NULL AND o.day >= ? AND o.day <= ? ORDER BY l.order_id, l.line`, span.from, span.to)
  const refunds = db.all(`SELECT * FROM ex_refunds WHERE day >= ? AND day <= ?${brand ? " AND brand_id IN (?, '')" : ''} ORDER BY day, id`, span.from, span.to, ...(brand ? [brand] : []))
  const sales = db.all(`SELECT * FROM ex_sales WHERE day >= ? AND day <= ? AND channel <> ?${brand ? " AND brand_id IN (?, '')" : ''} ORDER BY day, channel`, span.from, span.to, WEBSITE, ...(brand ? [brand] : []))
  return {
    orders: toOrders(rows, lines, brandOf),
    refunded: ordersById(db, refunds.map((r) => r.order_id as string)),
    refunds: refunds.map((r) => ({ id: r.id, orderId: r.order_id, brand: brandOr(r.brand_id), day: r.day, amount: r.amount, label: r.label })),
    sales: sales.map((s) => ({ day: s.day, brand: brandOr(s.brand_id), channel: s.channel, orders: s.orders, units: s.units, net: s.net, cost: s.cost, packing: s.packing, variable: s.variable, unitsWithoutCost: s.units_without_cost })),
    charges: chargesFor(db, span, brand),
  }
}
