import type { App } from '../../core/app.ts'
import { isBrand, type BrandId } from '../../../shared/brands.ts'
import { isDay, type Day } from '../../../shared/time.ts'

/**
 * Talks to Executive, exactly as docs/CONTRACTS.md section 4 says. Every answer is checked before anything is stored: one amount
 * that cannot be read makes the whole part fail, because a total with a hole in it looks just like a correct one.
 */
const WAIT = 25_000
/** The page of Executive where a charge gets its campaign. */
const RESOLVE = '/accounting-campaigns/'

export type ExecutiveLink = { url: string; read: string; write: string }

export function linkOf(app: Pick<App, 'config'>): ExecutiveLink | null {
  const fake = app.config.endpoints.executive
  const { url, readToken, writeToken } = app.config.executive
  // The stand-in of the demo takes these keys. tests/world runs the real Executive at such an address and brings its own.
  if (fake) return { url: fake, read: readToken || 'demo-read-token', write: writeToken || 'demo-write-token' }
  return url && readToken ? { url, read: readToken, write: writeToken } : null
}
export const resolvePage = (app: Pick<App, 'config'>) => {
  const link = linkOf(app)
  return link ? link.url + RESOLVE : null
}

/** What went wrong, as a sentence for people. `stop`: the other parts would fail for the same reason. */
export class ExecutiveProblem extends Error {
  readonly stop: boolean
  /** Executive read the request and did not accept what is in it. */
  readonly refused: boolean
  constructor(message: string, stop = false, refused = false) {
    super(message)
    this.name = 'ExecutiveProblem'
    this.stop = stop
    this.refused = refused
  }
}

async function call(link: ExecutiveLink, action: string, query: Record<string, string>, post?: unknown): Promise<any> {
  const address = `${link.url}/api/marketing/?${new URLSearchParams({ action, ...query })}`
  let response: Response
  let text: string
  try {
    response = await fetch(address, {
      method: post === undefined ? 'GET' : 'POST',
      headers: { Accept: 'application/json', Authorization: `Bearer ${post === undefined ? link.read : link.write}`, ...(post === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: post === undefined ? undefined : JSON.stringify(post),
      redirect: 'error',
      signal: AbortSignal.timeout(WAIT),
    })
    text = await response.text()
  } catch (error) {
    if ((error as Error).name === 'TimeoutError') throw new ExecutiveProblem('Executive took too long to answer.')
    throw new ExecutiveProblem('Executive could not be reached.', true)
  }
  if (response.status === 401 || response.status === 403) throw new ExecutiveProblem('Executive refused the key of this dashboard. Whoever runs the server has to renew it.', true)
  if (response.status === 503) throw new ExecutiveProblem('Executive is not ready to share its numbers right now.')
  if (!response.ok) throw new ExecutiveProblem('Executive answered with an error.', false, response.status === 400 || response.status === 422)
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    throw odd()
  }
  if (data?.ok !== true) throw odd()
  return data
}
/** The name of the line that holds what the products of an order do not explain. It is a translation key. */
export const DIFFERENCE = 'Difference to the order total'
const odd = () => new ExecutiveProblem('Executive sent something that could not be read.')

/* ---- Small readers. They refuse instead of guessing. ---- */

const list = (value: unknown): any[] => {
  if (!Array.isArray(value)) throw odd()
  return value
}
const amount = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw odd()
  return value
}
const amountOrNull = (value: unknown) => (value === null || value === undefined ? null : amount(value))
const words = (value: unknown, max = 200): string => {
  if (value === null || value === undefined) return ''
  if (typeof value !== 'string' && typeof value !== 'number') throw odd()
  return [...String(value).normalize('NFC').trim()].slice(0, max).join('')
}
const key = (value: unknown, max = 160): string => {
  const text = words(value, max)
  if (!text) throw odd()
  return text
}
const day = (value: unknown): Day => {
  if (!isDay(value)) throw odd()
  return value
}
const month = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw odd()
  return value
}
/** A brand that Marketing does not know stays visible as “not assigned to a brand”. It is never dropped. */
const brand = (value: unknown): BrandId | '' => (isBrand(value) ? value : '')
const moment = (value: unknown): number => {
  const ms = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN
  if (!Number.isFinite(ms) || ms < 1e12 || ms > 1e14) throw odd()
  return Math.round(ms)
}
const momentOrNull = (value: unknown) => {
  try {
    return value === null || value === undefined || value === 0 || value === '' ? null : moment(value)
  } catch {
    return null
  }
}

export type FeedOrder = {
  id: string
  platform: string
  createdAt: number
  paidAt: number
  net: number
  customer: 'new' | 'repeat' | 'unknown'
  matchedBy: string
  affiliate: boolean
  link: string
  campaign: string
  clickedAt: number | null
  firstLink: string
  landing: string
  referrer: string
  returned: number
  lines: { brand: BrandId | ''; sku: string; name: string; quantity: number; net: number; cost: number | null; packing: number | null; variable: number | null }[]
}
export type FeedRefund = { id: string; orderId: string; brand: BrandId | ''; day: Day; amount: number; label: string }
export type FeedSale = { day: Day; brand: BrandId | ''; channel: string; orders: number | null; units: number; net: number; cost: number | null; packing: number | null; variable: number | null; unitsWithoutCost: number }
export type FeedSpend = { id: string; brand: BrandId | ''; day: Day; month: string; kind: string; channel: string; label: string; amount: number; counted: boolean; why: string; state: string; source: string; noCampaign: boolean; allocations: { campaign: string; brand: BrandId | ''; amount: number }[] }
export type FeedCommitted = { id: string; brand: BrandId | ''; label: string; amount: number; due: string; allocations: FeedSpend['allocations'] }
export type FeedMonth = { month: string; complete: boolean; why: string; data: Record<string, number | null>; netProfit: number | null }
/** Without a month: something that is always missing, such as the fees of the payment provider. */
export type FeedGap = { id: string; brand: BrandId | ''; source: string; month: string; note: string }

const allocations = (value: unknown): FeedSpend['allocations'] => {
  const byCode = new Map<string, FeedSpend['allocations'][number]>()
  for (const a of list(value ?? [])) {
    const campaign = key(a.campaign, 40).toUpperCase()
    const same = byCode.get(campaign)
    if (same) same.amount += amount(a.amount)
    else byCode.set(campaign, { campaign, brand: brand(a.brand), amount: amount(a.amount) })
  }
  return [...byCode.values()]
}

export async function readStatus(link: ExecutiveLink): Promise<{ build: string; gaps: FeedGap[] }> {
  const data = await call(link, 'status', {})
  return { build: words(data.build, 40), gaps: list(data.gaps ?? []).map((g) => ({ id: key(g.id), brand: brand(g.brand), source: words(g.source, 40), month: g.month === '' || g.month == null ? '' : month(g.month), note: words(g.note, 300) })) }
}

export async function readOrders(link: ExecutiveLink, from: Day, to: Day): Promise<FeedOrder[]> {
  const out = new Map<string, FeedOrder>()
  const seen = new Set<string>()
  let cursor = ''
  for (;;) {
    const data = await call(link, 'orders', { from, to, ...(cursor ? { cursor } : {}) })
    for (const o of list(data.orders)) {
      const claim = o.attribution ?? {}
      const kind = o.customer?.kind
      const order: FeedOrder = {
        id: key(o.order_id),
        platform: key(o.platform, 40),
        createdAt: moment(o.created_at),
        paidAt: moment(o.paid_at),
        net: amount(o.net),
        customer: kind === 'new' || kind === 'repeat' ? kind : 'unknown',
        matchedBy: ['phone', 'name'].includes(o.customer?.matched_by) ? o.customer.matched_by : '',
        affiliate: o.affiliate === true,
        link: words(claim.link, 40),
        campaign: words(claim.campaign, 120),
        clickedAt: momentOrNull(claim.at),
        firstLink: words(claim.first_link, 40),
        landing: words(claim.landing, 300),
        referrer: words(claim.referrer, 200),
        returned: Math.max(0, amountOrNull(o.returned_units) ?? 0),
        lines: list(o.lines).map((l) => ({ brand: brand(l.brand), sku: words(l.sku, 80), name: words(l.name, 200), quantity: amount(l.quantity), net: amount(l.net), cost: amountOrNull(l.cost), packing: amountOrNull(l.packing), variable: amountOrNull(l.variable) })),
      }
      // The lines should add up to the order. If they ever do not, the difference stays visible as a line that belongs to no brand.
      const gap = order.net - order.lines.reduce((sum, l) => sum + l.net, 0)
      if (gap) order.lines.push({ brand: '', sku: '', name: DIFFERENCE, quantity: 0, net: gap, cost: 0, packing: 0, variable: null })
      out.set(order.id, order)
    }
    const next = words(data.next, 400)
    if (!next) return [...out.values()]
    if (seen.has(next) || seen.size > 400) throw odd()
    seen.add(next)
    cursor = next
  }
}

export async function readRefunds(link: ExecutiveLink, from: Day, to: Day): Promise<FeedRefund[]> {
  const data = await call(link, 'refunds', { from, to })
  return list(data.refunds).map((r) => ({ id: key(r.id), orderId: words(r.order_id, 160), brand: brand(r.brand), day: day(r.day), amount: amount(r.amount), label: words(r.label) }))
}

export async function readSales(link: ExecutiveLink, from: Day, to: Day): Promise<FeedSale[]> {
  const data = await call(link, 'sales', { from, to })
  return list(data.sales).map((s) => ({
    day: day(s.day),
    brand: brand(s.brand),
    channel: key(s.channel, 40),
    orders: amountOrNull(s.orders),
    units: amount(s.units),
    net: amount(s.net),
    cost: amountOrNull(s.cost),
    packing: amountOrNull(s.packing),
    variable: amountOrNull(s.variable),
    unitsWithoutCost: amountOrNull(s.units_without_cost) ?? 0,
  }))
}

export async function readSpend(link: ExecutiveLink, from: string, to: string): Promise<{ spend: FeedSpend[]; committed: FeedCommitted[] }> {
  const data = await call(link, 'spend', { from, to })
  return {
    spend: list(data.spend).map((s) => {
      if (typeof s.counted !== 'boolean') throw odd()
      return { id: key(s.id), brand: brand(s.brand), day: day(s.day), month: month(s.month), kind: key(s.kind, 30), channel: words(s.channel, 40).toLowerCase(), label: words(s.label), amount: amount(s.amount), counted: s.counted, why: words(s.why, 300), state: key(s.state, 20), source: words(s.source, 30), noCampaign: s.no_campaign === true, allocations: allocations(s.allocations) }
    }),
    committed: list(data.committed ?? []).map((c) => ({ id: key(c.id), brand: brand(c.brand), label: words(c.label), amount: amount(c.amount), due: isDay(c.due) ? c.due : '', allocations: allocations(c.allocations) })),
  }
}

const LINES = ['revenue', 'product_cost', 'packing', 'gross_profit', 'ads', 'other_marketing', 'payroll', 'operations', 'fees', 'net_profit']
export async function readCompany(link: ExecutiveLink, from: string, to: string): Promise<FeedMonth[]> {
  const data = await call(link, 'company', { from, to })
  return list(data.months).map((m) => {
    const lines = Object.fromEntries(LINES.map((name) => [name, amountOrNull(m[name])]))
    return { month: month(m.month), complete: m.complete === true, why: words(m.why, 300), data: lines, netProfit: lines.net_profit }
  })
}

export async function sendCampaigns(link: ExecutiveLink, campaigns: unknown[]): Promise<Record<string, number>> {
  const data = await call(link, 'campaigns', {}, { campaigns })
  const versions: Record<string, number> = {}
  for (const [code, version] of Object.entries(data.versions ?? {})) if (typeof version === 'number' && Number.isSafeInteger(version)) versions[code] = version
  return versions
}
