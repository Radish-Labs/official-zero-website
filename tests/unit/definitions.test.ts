import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start, type FakeExecutive } from '../../dev/fakes/executive.ts'
import { actorFor, openSeed, type Seed } from '../../dev/seed/kit.ts'
import { seedAll } from '../../dev/seed/index.ts'
import type { Row } from '../../server/core/db.ts'
import { ask } from '../../server/modules/metrics/question.ts'
import { report, series } from '../../server/modules/metrics/service.ts'
import { getCampaign } from '../../server/modules/campaigns/service.ts'
import { overview, together } from '../../server/modules/overview/service.ts'
import { profitPage } from '../../server/modules/profit/service.ts'
import { BRAND_IDS, type BrandId } from '../../shared/brands.ts'
import { METRICS, METRIC_KEYS, type MetricKey } from '../../shared/metrics.ts'
import { addDays, at, dayOf } from '../../shared/time.ts'

/**
 * A definition is a promise: somebody who adds the records up as the sentence says gets the number that is shown. So every amount and
 * every rate of the demo is worked out here a second time, straight from the tables and without the rules of the app, next to the
 * sentence that it follows. Whoever changes a sentence has to look at its sum as well.
 */
const NOW = at('2026-12-28', '15:00')
const TODAY = dayOf(NOW)
type Span = { from: string; to: string }
/** What a visitor of the demo sees first, and a period that is over. */
const SPANS: Span[] = [{ from: addDays(TODAY, -27), to: TODAY }, { from: addDays(TODAY, -40), to: addDays(TODAY, -10) }]
/** A brand, all brands with what belongs to none, or one campaign or one account of a brand. */
type Part = { brand?: BrandId; campaign?: string; account?: string }

const home = mkdtempSync(join(tmpdir(), 'definitions-'))
let kit: Seed
let fake: FakeExecutive
before(async () => {
  // The stand-in for Executive looks here for the campaigns and links of the demo, so that its orders come from them.
  process.env.APP_HOME = home
  fake = await start(0, { now: () => NOW })
  kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, ENDPOINT_EXECUTIVE: fake.url }, NOW)
  await seedAll(kit)
})
after(async () => {
  kit.app.db.close()
  await fake.close()
  rmSync(home, { recursive: true, force: true })
})

const all = (sql: string, ...values: (string | number)[]) => kit.app.db.all(sql, ...values)
const sum = (list: any[], of: (one: any) => number | null) => list.reduce((total, one) => total + (of(one) ?? 0), 0)
const distinct = (list: any[]) => new Set(list.map((one) => one.order_id)).size
const over = (top: number, bottom: number) => (bottom ? top / bottom : null)

/** What stands in the copy of Executive and in the counts of our website. */
function recordsOf({ brand, campaign, account }: Part, { from, to }: Span) {
  const whole = !campaign && !account
  // A campaign and an account only have what came through their links. Every link belongs to a campaign, so its products are of that brand.
  const links = whole ? [] : all('SELECT id, code FROM links WHERE campaign_id=? OR account_id=?', campaign ?? '', account ?? '')
  const mine = (one: Row) => (!brand || one.brand_id === brand) && (whole || (campaign ? one.campaign_id === campaign : one.from_brand === brand && links.some((l) => l.id === one.link_id)))
  const lines = all('SELECT l.*, o.customer, o.link_id, o.campaign_id, c.brand_id AS from_brand FROM ex_orders o JOIN ex_lines l USING (order_id) LEFT JOIN campaigns c ON c.id=o.campaign_id WHERE o.gone_at IS NULL AND o.day BETWEEN ? AND ?', from, to)
  const back = all("SELECT r.*, o.order_id AS paid, o.link_id, o.campaign_id, c.brand_id AS from_brand FROM ex_refunds r LEFT JOIN ex_orders o ON o.order_id=r.order_id AND o.gone_at IS NULL LEFT JOIN campaigns c ON c.id=o.campaign_id WHERE r.day BETWEEN ? AND ?", from, to).flatMap((r) => {
    // A refund without a brand belongs to the products of its order, by what was paid for each. Without an order here it belongs to nobody.
    const parts = r.brand_id ? [] : all('SELECT brand_id, sum(net) AS net FROM ex_lines WHERE order_id=? GROUP BY brand_id', r.order_id)
    return parts.length ? parts.map((p) => ({ ...r, brand_id: p.brand_id, amount: (r.amount * p.net) / sum(parts, (x) => x.net) })) : [r]
  })
  const charges = all("SELECT * FROM ex_spend WHERE gone_at IS NULL AND counted=1 AND state='posted' AND kind<>'deposit' AND counts_on BETWEEN ? AND ?", from, to).flatMap((s): Row[] => {
    const given = all('SELECT * FROM ex_allocations WHERE spend_id=?', s.id)
    assert.ok(sum(given, (g) => g.amount) <= s.amount, 'the demo gives no more of a charge away than it holds')
    return [...given.map((g) => ({ ...g, kind: s.kind })), { kind: s.kind, brand_id: s.brand_id, campaign_id: null, amount: s.amount - sum(given, (g) => g.amount) }]
  })
  const visits = all('SELECT * FROM site_counts WHERE day BETWEEN ? AND ?', from, to).filter((v) => (!brand || v.brand_id === brand) && (whole || links.some((l) => l.code === v.link_code)))
  return {
    lines: lines.filter(mine),
    refunds: back.filter(mine),
    /** What marketplaces and other channels report for each day. Nobody knows where those orders came from. */
    others: !whole ? [] : all("SELECT * FROM ex_sales WHERE channel<>'website' AND day BETWEEN ? AND ?", from, to).filter(mine),
    ads: charges.filter((c) => mine(c) && ['ads', 'tax'].includes(c.kind)),
    rest: charges.filter((c) => mine(c) && c.kind === 'campaign_cost'),
    visits: (event: string) => sum(visits.filter((v) => v.event === event), (v) => v.n),
  }
}
type Records = ReturnType<typeof recordsOf>

const net = (r: Records) => sum(r.lines, (l) => l.net) + sum(r.others, (s) => s.net) - refunds(r)
const refunds = (r: Records) => sum(r.refunds, (x) => x.amount)
const spent = (r: Records) => sum(r.ads, (c) => c.amount) + sum(r.rest, (c) => c.amount)
const cost = (r: Records, of: 'cost' | 'packing' | 'variable') => sum([...r.lines, ...r.others], (x) => x[of])
const left = (r: Records) => net(r) - cost(r, 'cost') - cost(r, 'packing') - cost(r, 'variable') - spent(r)
const kindOf = (r: Records, customer: string) => distinct(r.lines.filter((l) => l.customer === customer))
/** Only what belongs to a campaign, of the same brand as the product. */
const ofCampaigns = (r: Records): Records => ({ ...r, lines: r.lines.filter((l) => l.from_brand === l.brand_id), ads: r.ads.filter((c) => c.campaign_id), rest: r.rest.filter((c) => c.campaign_id) })

/** The sentence, and what somebody does who takes it by its word. */
const MONEY: Partial<Record<MetricKey, [about: string, work: (r: Records) => number | null]>> = {
  visits: ['Visits to our own website, with or without one of our links. One visit counts once per tab. For a campaign or an account, only visits through its links count.', (r) => r.visits('visit')],
  carts: ['Visits in which somebody put something in the cart.', (r) => r.visits('cart')],
  checkouts: ['Visits in which somebody finished the checkout form and an order was made. It is not paid yet.', (r) => r.visits('checkout')],
  handoffs: ['Clicks that left for a marketplace or WhatsApp. What people buy there cannot be traced back to the click, so this is never a sale.', (r) => r.visits('handoff')],
  orders: ['Website orders that are paid, confirmed by Executive. An order with products of two brands counts for both, so brands cannot be added up.', (r) => distinct(r.lines)],
  new_customers: ['Paid orders that were the first of that customer. Website orders have no phone number, so most are matched by name and this is an estimate.', (r) => kindOf(r, 'new')],
  repeat_customers: ['Paid orders of somebody who bought before, matched by phone or by name.', (r) => kindOf(r, 'repeat')],
  net_sales: ['What we receive for the products after discounts, vouchers, marketplace fees and refunds, without shipping. A brand counts every channel, a campaign or an account only the orders that it brought.', net],
  refunds: ['Money that went back to customers, on the day it was booked in Executive.', refunds],
  ad_spend: ['Money spent on ads and the tax on them, as booked in Executive. Topping up a wallet is not spending.', (r) => sum(r.ads, (c) => c.amount)],
  campaign_costs: ['Creators, samples, printing and other marketing costs that are not ads. A brand also counts those that no campaign has.', (r) => sum(r.rest, (c) => c.amount)],
  product_cost: ['What the sold products cost to make or buy, as Executive uses it in Profit and Loss.', (r) => cost(r, 'cost')],
  packing: ['Packing cost of the sold products, with the same rule as Profit and Loss in Executive.', (r) => cost(r, 'packing')],
  variable_costs: ['Payment fees and other costs that grow with each order, when Executive has them. Marketplace fees are already taken off net sales, so they are never taken off twice.', (r) => cost(r, 'variable')],
  contribution: ['What is left of net sales after product cost, packing, other costs per order, ad spend and other campaign costs. Rent, salaries and other shared costs still have to be paid from it.', left],
  cart_rate: ['The share of visits in which something went into the cart.', (r) => over(r.visits('cart'), r.visits('visit'))],
  order_rate: ['Paid orders divided by visits, over the days that both know.', (r) => over(distinct(r.lines), r.visits('visit'))],
  cost_per_order: ['Ad spend and other campaign costs divided by all orders of the brand, on every channel. For one campaign, divided by its own paid orders.', (r) => over(spent(r), distinct(r.lines) + sum(r.others, (s) => s.orders))],
  cac: ['What campaigns cost, divided by the new customers they brought. Costs and orders without a campaign are not in it.', (r) => over(spent(ofCampaigns(r)), kindOf(ofCampaigns(r), 'new'))],
  roas: ['Net sales divided by ad spend. 3× means Rp3 of confirmed sales for each rupiah of ads.', (r) => over(net(r), sum(r.ads, (c) => c.amount))],
  aov: ['Net sales of our own website divided by its paid orders.', (r) => over(sum(r.lines, (l) => l.net) - sum(r.refunds.filter((x) => x.paid), (x) => x.amount), distinct(r.lines))],
  margin: ['Contribution divided by net sales.', (r) => over(left(r), net(r))],
}
/** Rates of the platforms. Their parts are the values per day that the chart shows for each account. */
const RATES: Partial<Record<MetricKey, [about: string, top: MetricKey, bottom: MetricKey]>> = {
  engagement: ['Interactions divided by views, over the days and accounts that report both.', 'interactions', 'views'],
  ctr: ['Link clicks divided by impressions, over the days and accounts that report both. On YouTube it is how often people opened a video after they saw its picture, as YouTube Studio says.', 'clicks', 'impressions'],
  avg_watch_ms: ['Watch time divided by plays, over the days and accounts that report both.', 'watch_ms', 'plays'],
  completion: ['The share of plays that reached the end, over the days and accounts that report both.', 'completions', 'plays'],
}

/** Shown numbers against the same ones worked out by hand. A number that is not known is not shown, and `seen` remembers which ones were. */
const seen = new Set<string>()
function compare(where: string, shown: Record<string, number | null | undefined>, own: (key: MetricKey) => number | null, keys: MetricKey[]) {
  for (const key of keys) {
    const value = shown[key]
    if (value == null) continue
    const mine = own(key)
    // Only a refund for two brands is divided in whole rupiah.
    const near = METRICS[key].unit === 'idr' ? 1 : 1e-6
    assert.ok(mine !== null && Math.abs(value - mine) <= near, `${METRICS[key].label} of ${where}: ${value} is shown, and as it is defined it is ${mine}`)
    seen.add(key)
  }
}
const valuesIn = (cells: Partial<Record<string, { value: number | null }>>) => Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, cell!.value]))

describe('every definition gives the number that is shown', () => {
  it('has a sum here for each amount and each rate, with the sentence as it stands', () => {
    const rows = { ...MONEY, ...RATES }
    assert.deepEqual(Object.keys(rows).sort(), METRIC_KEYS.filter((key) => METRICS[key].from !== 'platform').sort())
    for (const [key, [about]] of Object.entries(rows)) assert.equal(METRICS[key as MetricKey].about, about)
  })
  const keys = Object.keys(MONEY) as MetricKey[]
  const worked = (part: Part, span: Span) => {
    const records = recordsOf(part, span)
    return (key: MetricKey) => MONEY[key]![1](records)
  }
  it('for a brand, in Analytics, on the overview, on the page Profit and for Claude', () => {
    for (const brand of BRAND_IDS)
      for (const span of SPANS) {
        const ctx = kit.ctx(brand, 'manager')
        const own = worked({ brand }, span)
        const where = `${brand} ${span.from}`
        compare(`${where} in Analytics`, valuesIn(report(ctx, span).totals), own, keys)
        compare(`${where} on the overview`, valuesIn(overview(ctx, span).numbers), own, keys)
        compare(`${where} on the page Profit`, profitPage(ctx, span).result as Record<string, any>, own, keys)
        for (let i = 0; i < keys.length; i += 8) compare(`${where} for Claude`, valuesIn(ask(ctx, { ...span, measures: keys.slice(i, i + 8) }).rows[0].values), own, keys)
      }
  })
  it('for each campaign, on its page, on the page Profit, in Analytics and for Claude', () => {
    const bare = new Set<string>()
    for (const brand of BRAND_IDS)
      for (const span of SPANS) {
        const ctx = kit.ctx(brand, 'manager')
        const rows = new Map(ask(ctx, { ...span, measures: ['orders', 'net_sales', 'ad_spend', 'roas', 'cost_per_order', 'cac', 'aov', 'order_rate'], by: 'campaign' }).rows.map((r) => [r.key, r]))
        const profit = new Map(profitPage(ctx, span).campaigns.map((c) => [c.id, c.result]))
        for (const { id } of all('SELECT id FROM campaigns WHERE brand_id=?', brand)) {
          const own = worked({ brand, campaign: id }, span)
          const places: Record<string, Record<string, any>> = {
            'on its page': getCampaign(ctx, id, span).values,
            'on the page Profit': profit.get(id) ?? {},
            'in Analytics': valuesIn(report(ctx, { ...span, campaign: id }).totals),
            'for Claude': valuesIn(rows.get(id)?.values ?? {}),
          }
          for (const [where, values] of Object.entries(places)) compare(`${id} ${span.from} ${where}`, values, own, keys)
          // Nobody has given it a cost yet, so nobody can say what it costs. That is not zero, on any page.
          if (all("SELECT 1 FROM ex_allocations a JOIN ex_spend s ON s.id=a.spend_id WHERE a.campaign_id=? AND s.gone_at IS NULL AND s.state<>'void'", id).length) continue
          bare.add(id)
          for (const [where, values] of Object.entries(places)) for (const key of ['ad_spend', 'campaign_costs', 'roas', 'cost_per_order', 'cac']) assert.equal(values[key] ?? null, null, `${key} of ${id} ${where}, without any cost`)
        }
      }
    assert.ok(bare.size >= 2, 'the demo has campaigns without any cost')
  })
  it('for each account, through its own links', () => {
    for (const brand of BRAND_IDS)
      for (const span of SPANS) {
        const ctx = kit.ctx(brand, 'manager')
        const rows = new Map(ask(ctx, { ...span, measures: ['visits', 'carts', 'checkouts', 'orders', 'net_sales', 'aov', 'cart_rate', 'order_rate'], by: 'account' }).rows.map((r) => [r.key, r]))
        for (const { id } of all('SELECT id FROM accounts WHERE brand_id=?', brand)) {
          const own = worked({ brand, account: id }, span)
          const { totals } = report(ctx, { ...span, accounts: [id] })
          compare(`${id} ${span.from} in Analytics`, valuesIn(totals), own, keys)
          compare(`${id} ${span.from} for Claude`, valuesIn(rows.get(id)!.values), own, keys)
          const ours = all("SELECT 1 FROM links WHERE account_id=? AND dest_kind IN ('page', 'url')", id).length
          assert.equal(totals.orders.value !== null, ours > 0, `${id} has ${ours} links to our website, so its orders are ${ours ? 'known' : 'not known'}`)
        }
      }
  })
  it('for all brands together', () => {
    for (const span of SPANS) compare(`all brands ${span.from}`, together(kit.app, actorFor('zero', 'owner'), span).all as Record<string, any>, worked({}, span), keys)
  })
  it('for the rates of the platforms, from the days of each account', () => {
    for (const brand of BRAND_IDS)
      for (const span of SPANS) {
        const ctx = kit.ctx(brand, 'manager')
        const daysOf = (key: MetricKey) => new Map(series(ctx, span, key).accounts.map((a) => [a.account!, a.values]))
        // YouTube Studio says how often its pictures were clicked, which is not a click on a link. Those stand on their own.
        const shown = all("SELECT subject_id, day, value FROM metric_points WHERE subject='account' AND metric='clicks:shown' AND kind='day' AND day BETWEEN ? AND ?", span.from, span.to)
        const accounts = report(ctx, span).accounts
        const own = (ids: string[]) => (key: MetricKey) => {
          const [, up, down] = RATES[key]!
          const [tops, bottoms] = [daysOf(up), daysOf(down)]
          const parts = ids.flatMap((id) => {
            const days = Array.from(bottoms.get(id) ?? [], (_, i) => addDays(span.from, i))
            const clicks = shown.filter((p) => key === 'ctr' && p.subject_id === id)
            const top = clicks.length ? days.map((day) => clicks.find((p) => p.day === day)?.value ?? null) : (tops.get(id) ?? [])
            return (bottoms.get(id) ?? []).flatMap((bottom, i) => (bottom === null || top[i] == null ? [] : [{ top: top[i], bottom }]))
          })
          return over(sum(parts, (p) => p.top), sum(parts, (p) => p.bottom))
        }
        const rates = Object.keys(RATES) as MetricKey[]
        compare(`${brand} ${span.from}`, valuesIn(report(ctx, span).totals), own(accounts.map((a) => a.id)), rates)
        for (const a of accounts) compare(`${a.id} ${span.from}`, valuesIn(a.cells), own([a.id]), rates)
      }
  })
  it('and the demo shows every one of them at least once', () => {
    assert.deepEqual([...keys, ...Object.keys(RATES)].filter((key) => !seen.has(key)), [])
  })
})
