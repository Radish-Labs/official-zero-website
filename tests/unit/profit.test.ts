import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed, type Seed } from '../../dev/seed/kit.ts'
import { shortCampaigns } from '../../dev/seed/profit.ts'
import { makeWorld, start, type FakeExecutive, type World } from '../../dev/fakes/executive.ts'
import type { Actor } from '../../server/core/actor.ts'
import type { Ctx } from '../../server/core/ctx.ts'
import { CREDIT_DAYS, creditOf, divide, placeOf, type Claim, type Known } from '../../server/modules/profit/attribution.ts'
import { add, advise, blindSpend, chargeParts, entriesOf, refundParts, withoutCosts, type ChargeRecord, type OrderLine, type OrderRecord, type Records } from '../../server/modules/profit/contribution.ts'
import { load } from '../../server/modules/profit/records.ts'
import { freshness, moneyByCampaign, moneyByDay, moneyByLink, moneyOfBrand } from '../../server/modules/profit/facade.ts'
import * as profit from '../../server/modules/profit/service.ts'
import { countsOn, coveredFrom, freshnessOf, shareCampaigns, salesStart, slices, syncExecutive } from '../../server/modules/profit/sync.ts'
import type { Scope } from '../../shared/access.ts'
import { BRAND_IDS, type BrandId } from '../../shared/brands.ts'
import { EXECUTIVE_SAYS, executiveWords, type Result } from '../../shared/profit.ts'
import { DAY, HOUR, addDays, addMonths, at, monthOf, type Day } from '../../shared/time.ts'
import { profit as indonesian } from '../../client/i18n/profit.ts'
import { averageOrder, breakEven } from '../../client/features/profit/sums.ts'

const NOW = at('2026-07-20', '15:00')
const TODAY = '2026-07-20'

/* ---- Who gets the credit ---- */

const known: Known = {
  links: new Map([['k7m2qd', { id: 'li_1', campaignId: 'ca_kopi', brand: 'zero' }]]),
  campaigns: new Map([['ZERO-0001', { id: 'ca_kopi', brand: 'zero' }], ['ZFIT-0001', { id: 'ca_serat', brand: 'zfit' }]]),
  tags: new Map<string, string | null>([['kopi-susu', 'ca_kopi'], ['promo', null]]),
  decisions: new Map([['O-9', { campaignId: 'ca_serat' }], ['O-8', { campaignId: null }]]),
}
const claim = (more: Partial<Claim> = {}): Claim => ({ orderId: 'O-1', orderedAt: NOW, link: '', campaign: '', clickedAt: NOW - HOUR, ...more })

describe('credit for an order', () => {
  it('goes to the campaign of the last link, also when the address names another campaign', () => {
    assert.deepEqual(creditOf(claim({ link: 'K7M2QD', campaign: 'ZFIT-0001' }), known), { campaignId: 'ca_kopi', linkId: 'li_1', credit: 'link', reason: '' })
  })
  it('falls back to the campaign code when the link code got lost', () => {
    assert.deepEqual(creditOf(claim({ campaign: ' zfit-0001 ' }), known), { campaignId: 'ca_serat', linkId: null, credit: 'campaign', reason: '' })
    assert.equal(creditOf(claim({ link: 'gone99', campaign: 'ZERO-0001' }), known).campaignId, 'ca_kopi')
  })
  it('accepts campaign words of our own links only when one campaign uses them', () => {
    assert.equal(creditOf(claim({ campaign: 'Kopi-Susu' }), known).campaignId, 'ca_kopi')
    assert.deepEqual(creditOf(claim({ campaign: 'promo' }), known), { campaignId: null, linkId: null, credit: 'none', reason: 'unknown' })
  })
  it('counts 30 days up to the last moment, and not one longer', () => {
    assert.equal(creditOf(claim({ link: 'k7m2qd', clickedAt: NOW - CREDIT_DAYS * DAY }), known).credit, 'link')
    assert.deepEqual(creditOf(claim({ link: 'k7m2qd', clickedAt: NOW - CREDIT_DAYS * DAY - 1 }), known), { campaignId: null, linkId: null, credit: 'none', reason: 'late' })
  })
  it('does not punish a campaign for the wrong clock of a phone, or for a click without a time', () => {
    assert.equal(creditOf(claim({ link: 'k7m2qd', clickedAt: NOW + 3 * HOUR }), known).credit, 'link')
    assert.equal(creditOf(claim({ link: 'k7m2qd', clickedAt: null }), known).credit, 'link')
  })
  it('uses the decision of a person only when no link proves something else', () => {
    assert.deepEqual(creditOf(claim({ orderId: 'O-9' }), known), { campaignId: 'ca_serat', linkId: null, credit: 'person', reason: '' })
    assert.equal(creditOf(claim({ orderId: 'O-9', link: 'k7m2qd' }), known).campaignId, 'ca_kopi')
    assert.deepEqual(creditOf(claim({ orderId: 'O-9', link: 'k7m2qd', clickedAt: NOW - 40 * DAY }), known), { campaignId: 'ca_serat', linkId: null, credit: 'person', reason: 'late' })
    assert.equal(creditOf(claim({ orderId: 'O-8' }), known).credit, 'none')
  })
  it('gives a campaign only the products of its own brand', () => {
    assert.equal(placeOf('zero', { id: 'ca_kopi', brand: 'zero' }), 'campaign')
    assert.equal(placeOf('zfit', { id: 'ca_kopi', brand: 'zero' }), 'cross')
    assert.equal(placeOf('zero', null), 'none')
    assert.equal(placeOf('', { id: 'ca_kopi', brand: 'zero' }), 'none', 'a product without a brand is not one of another brand')
  })
})

/* ---- Rounding ---- */

function dice(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)

describe('dividing an amount', () => {
  it('never loses or invents a rupiah', () => {
    const roll = dice(7)
    for (let n = 0; n < 2000; n++) {
      const amount = Math.round((roll() - 0.3) * 10 ** Math.ceil(roll() * 9)) + 0
      const weights = Array.from({ length: 1 + Math.floor(roll() * 6) }, () => (roll() < 0.2 ? 0 : Math.round(roll() * 1e6)))
      const parts = divide(amount, weights)
      assert.equal(sum(parts), amount)
      assert.ok(parts.every(Number.isInteger))
      if (sum(weights)) weights.forEach((w, i) => w || assert.equal(parts[i], 0))
    }
  })
  it('gives the rest to the parts that lost the most, and everything to the first when there is nothing to go by', () => {
    assert.deepEqual(divide(100, [1, 1, 1]), [34, 33, 33])
    assert.deepEqual(divide(-100, [2, 1]), [-67, -33])
    assert.deepEqual(divide(500, [0, 0]), [500, 0])
    assert.deepEqual(divide(500, []), [])
  })
})

/* ---- What is left ---- */

const line = (brand: BrandId | '', net: number, cost: number | null = Math.round(net * 0.4), quantity = 1): OrderLine => ({ brand, sku: `${brand}-${net}`, name: 'Produk', quantity, net, cost, packing: 1000 * quantity, variable: null })
const order = (id: string, lines: OrderLine[], more: Partial<OrderRecord> = {}): OrderRecord => ({ id, day: TODAY, customer: 'new', matchedBy: 'name', affiliate: false, campaign: null, linkId: null, decided: [], lines, ...more })
const charge = (id: string, amount: number, more: Partial<ChargeRecord> = {}): ChargeRecord => ({ id, brand: 'zero', day: TODAY, paid: TODAY, kind: 'ads', channel: 'meta', label: '', amount, counted: true, why: '', state: 'posted', source: 'accounting', settled: false, given: [], ...more })
const records = (more: Partial<Records> = {}): Records => ({ orders: [], refunded: new Map(), refunds: [], sales: [], charges: [], ...more })
const kopi = { id: 'ca_kopi', brand: 'zero' as const }
const given = (campaignId: string, amount: number, brand: BrandId = 'zero') => ({ code: campaignId, brand, campaignId, amount })
const resultOf = (r: Records, test: (e: ReturnType<typeof entriesOf>[number]) => boolean = () => true) => add(entriesOf(r).filter(test))

describe('contribution', () => {
  it('is net sales minus refunds, products, packing, other costs per order, ads and campaign costs', () => {
    const r = resultOf(
      records({
        orders: [order('A', [{ ...line('zero', 200_000, 80_000, 2), variable: 3_000 }], { campaign: kopi })],
        refunds: [{ id: 'r', orderId: '', brand: 'zero', day: TODAY, amount: 20_000, label: '' }],
        charges: [charge('a', 40_000), charge('c', 10_000, { kind: 'campaign_cost' })],
      }),
    )
    assert.equal(r.net_sales, 180_000)
    assert.equal(r.earned, 95_000)
    assert.equal(r.contribution, 45_000)
    assert.equal(r.margin, 0.25)
    assert.equal(r.roas, 4.5)
    assert.equal(r.cost_per_order, 50_000)
    assert.equal(r.cac, 50_000)
  })
  it('does not count the website twice, once per order and once per day', () => {
    const day = { day: TODAY, brand: 'zero' as const, orders: 1, units: 1, net: 100_000, cost: 40_000, packing: 1000, variable: null, unitsWithoutCost: 0 }
    const r = resultOf(records({ orders: [order('A', [line('zero', 100_000)])], sales: [{ ...day, channel: 'website' }, { ...day, channel: 'shopee', orders: 3, net: 50_000, cost: 20_000 }] }))
    assert.equal(r.net_sales, 150_000)
    assert.equal(r.orders, 1)
    assert.equal(r.all_orders, 4)
  })
  it('counts a bill once: its two payments count, the bill itself does not', () => {
    const r = resultOf(
      records({
        charges: [
          charge('bill:9', 1_000_000, { kind: 'campaign_cost', counted: false, why: 'Its payments are counted' }),
          charge('billpay:1', 600_000, { kind: 'campaign_cost' }),
          charge('billpay:2', 400_000, { kind: 'campaign_cost' }),
        ],
      }),
    )
    assert.equal(r.campaign_costs, 1_000_000)
  })
  it('never counts a wallet top-up, a void or a charge that waits for approval', () => {
    const r = resultOf(records({ charges: [charge('d', 5_000_000, { kind: 'deposit' }), charge('v', 700_000, { state: 'void' }), charge('p', 300_000, { state: 'pending' }), charge('n', 200_000, { counted: false }), charge('ok', 100_000)] }))
    assert.equal(r.ad_spend, 100_000)
  })
  it('follows Executive on whether the tax is part of the ad costs', () => {
    assert.equal(resultOf(records({ charges: [charge('a', 100_000), charge('t', 11_000, { kind: 'tax' })] })).ad_spend, 111_000)
    assert.equal(resultOf(records({ charges: [charge('a', 111_000), charge('t', 11_000, { kind: 'tax', counted: false })] })).ad_spend, 111_000)
  })
  it('does not take marketplace fees off again, because net sales are already without them', () => {
    const r = resultOf(records({ sales: [{ day: TODAY, brand: 'zero', channel: 'shopee', orders: 2, units: 2, net: 172_000, cost: 80_000, packing: 2_000, variable: null, unitsWithoutCost: 0 }] }))
    assert.equal(r.contribution, 90_000)
    assert.equal(r.variable_costs, null)
  })
  it('takes a refund off the campaign that got the sale, on the day of the refund', () => {
    const old = order('A', [line('zero', 90_000)], { day: '2026-05-02', campaign: kopi, linkId: 'li_1' })
    const entries = entriesOf(records({ refunded: new Map([['A', old]]), refunds: [{ id: 'r', orderId: 'A', brand: '', day: TODAY, amount: 90_000, label: '' }] }))
    assert.equal(entries.length, 1)
    assert.equal(entries[0].day, TODAY)
    assert.equal(entries[0].campaignId, 'ca_kopi')
    assert.equal(entries[0].linkId, 'li_1')
    const r = add(entries)
    assert.deepEqual([r.sold, r.refunds, r.net_sales, r.contribution, r.orders], [0, 90_000, -90_000, -90_000, 0])
  })
  it('divides the refund of a mixed order over its brands to the last rupiah', () => {
    const mixed = order('A', [line('zero', 89_000), line('zfit', 118_000), line('zero', 1)])
    const parts = refundParts({ id: 'r', orderId: 'A', brand: '', day: TODAY, amount: 100_000, label: '' }, mixed)
    assert.deepEqual(parts, [{ brand: 'zero', amount: 42_995 }, { brand: 'zfit', amount: 57_005 }])
  })
  it('keeps a refund without an order visible, with its brand or without one', () => {
    const r = records({ refunds: [{ id: 'a', orderId: '', brand: 'zero', day: TODAY, amount: 10, label: '' }, { id: 'b', orderId: 'X-404', brand: '', day: TODAY, amount: 7, label: '' }] })
    assert.equal(resultOf(r, (e) => e.brand === 'zero' && !e.campaignId).refunds, 10)
    assert.equal(resultOf(r, (e) => e.brand === '').refunds, 7)
  })
  it('shows products of another brand there, and not in the campaign', () => {
    const entries = entriesOf(records({ orders: [order('A', [line('zero', 100_000), line('zfit', 118_000)], { campaign: kopi })] }))
    assert.equal(add(entries.filter((e) => e.campaignId === 'ca_kopi')).sold, 100_000)
    const other = entries.filter((e) => e.brand === 'zfit')
    assert.deepEqual([other[0].place, other[0].via, other[0].campaignId], ['cross', 'ca_kopi', null])
  })
  it('divides a shared bill and leaves the rest without a brand', () => {
    const shared = charge('s', 2_100_000, { brand: '', kind: 'campaign_cost', given: [given('ca_kopi', 900_000), given('ca_serat', 600_000, 'zfit')] })
    const by = (brand: string) => resultOf(records({ charges: [shared] }), (e) => e.brand === brand).campaign_costs
    assert.deepEqual([by('zero'), by('zfit'), by('')], [900_000, 600_000, 600_000])
  })
  it('never spends more than was paid when too much was given away', () => {
    const split = chargeParts(charge('s', 100, { given: [given('a', 100), given('b', 50), given('c', 50)] }))
    assert.equal(split.over, true)
    assert.equal(split.left, 0)
    assert.deepEqual(split.parts.map((p) => p.amount), [50, 25, 25])
  })
  it('does not mistake money that came back for a charge that was given away twice', () => {
    assert.deepEqual(chargeParts(charge('s', -40_000)), { parts: [], left: -40_000, over: false })
  })
  it('says how much has no product cost, and does not invent a result when no cost is known at all', () => {
    const some = resultOf(records({ orders: [order('A', [line('zero', 100_000), line('zero', 60_000, null, 2)])] }))
    assert.deepEqual(some.no_cost, { units: 2, net: 60_000 })
    assert.equal(some.product_cost, 40_000)
    const none = resultOf(records({ orders: [order('A', [line('zero', 60_000, null)])], charges: [charge('a', 10_000)] }))
    assert.deepEqual([none.product_cost, none.earned, none.contribution, none.margin, none.break_even_roas], [null, null, null, null, null])
  })
  it('leaves exactly nothing at the break-even ROAS', () => {
    const r = resultOf(records({ orders: [order('A', [line('zero', 400_000, 160_000, 4)], { campaign: kopi })], charges: [charge('a', 90_000), charge('c', 36_000, { kind: 'campaign_cost' })] }))
    // 400.000 − 160.000 − 4.000 − 36.000 = 200.000 may go to ads.
    assert.equal(r.break_even_roas, 2)
    const atBreakEven = resultOf(records({ orders: [order('A', [line('zero', 400_000, 160_000, 4)])], charges: [charge('a', 400_000 / 2), charge('c', 36_000, { kind: 'campaign_cost' })] }))
    assert.equal(atBreakEven.contribution, 0)
    assert.equal(atBreakEven.roas, 2)
  })
  it('counts the orders that pay for the marketing, rounded up', () => {
    const orders = ['A', 'B', 'C', 'D'].map((id) => order(id, [line('zero', 100_000, 39_000)]))
    const r = resultOf(records({ orders, charges: [charge('a', 130_000)] }))
    // Each order leaves 60.000, so two are not enough and three are.
    assert.equal(r.break_even_orders, 3)
  })
  it('has no ratios without spend, orders or new customers, instead of zero or infinity', () => {
    const empty = add([])
    for (const value of [empty.roas, empty.cost_per_order, empty.cac, empty.aov, empty.margin, empty.break_even_roas, empty.break_even_orders]) assert.equal(value, null)
    assert.equal(empty.contribution, 0)
    const repeat = resultOf(records({ orders: [order('A', [line('zero', 100_000)], { customer: 'repeat' })], charges: [charge('a', 10_000)] }))
    assert.equal(repeat.cac, null)
    assert.equal(repeat.new_customers, 0)
    assert.equal(repeat.cost_per_order, 10_000)
  })
  it('removes everything that shows a margin for people without the profit permission', () => {
    const open = withoutCosts(resultOf(records({ orders: [order('A', [line('zero', 100_000)])], charges: [charge('a', 10_000)] })))
    for (const field of ['product_cost', 'packing', 'variable_costs', 'earned', 'contribution', 'margin', 'break_even_roas', 'break_even_orders', 'no_cost'] as (keyof Result)[]) assert.equal(field in open, false, field)
    assert.equal(open.roas, 10)
  })
})

describe('the sum of the parts', () => {
  it('is always the total: brands and “no brand”, campaigns and “no campaign”, day by day', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const roll = dice(seed)
      const some = <T>(list: T[]) => list[Math.floor(roll() * list.length)]
      const money = (most: number) => Math.round(roll() * most)
      const brands: (BrandId | '')[] = [...BRAND_IDS, '']
      const campaigns = [null, kopi, { id: 'ca_segar', brand: 'zero' as const }, { id: 'ca_serat', brand: 'zfit' as const }]
      const days = Array.from({ length: 5 }, (_, i) => addDays(TODAY, -i))
      const orders = Array.from({ length: 1 + money(20) }, (_, i) =>
        order(`O-${i}`, Array.from({ length: 1 + money(3) }, () => line(some(brands), money(300_000), roll() < 0.1 ? null : money(120_000), 1 + money(3))), { day: some(days), campaign: some(campaigns), customer: some(['new', 'repeat', 'unknown'] as const) }),
      )
      const data = records({
        orders,
        refunded: new Map(orders.map((o) => [o.id, o])),
        refunds: Array.from({ length: money(6) }, (_, i) => ({ id: `r${i}`, orderId: roll() < 0.7 ? some(orders).id : '', brand: roll() < 0.7 ? '' : some(brands), day: some(days), amount: money(200_000), label: '' })),
        sales: Array.from({ length: money(8) }, () => ({ day: some(days), brand: some(brands), channel: some(['shopee', 'tiktok', 'website']), orders: money(9), units: money(20), net: money(900_000), cost: roll() < 0.1 ? null : money(400_000), packing: money(20_000), variable: roll() < 0.5 ? null : money(9_000), unitsWithoutCost: money(3) })),
        charges: Array.from({ length: money(8) }, (_, i) =>
          charge(`c${i}`, money(800_000), { brand: some(brands), day: some(days), kind: some(['ads', 'campaign_cost', 'tax', 'deposit']), counted: roll() < 0.8, given: Array.from({ length: money(3) }, () => given(some(['ca_kopi', 'ca_segar', 'ca_serat']), money(500_000), some(BRAND_IDS as unknown as BrandId[]))) }),
        ),
      })
      const entries = entriesOf(data)
      const total = add(entries)
      const paid = sum(data.charges.filter((c) => c.counted && c.kind !== 'deposit').map((c) => c.amount))
      assert.equal(total.ad_spend + total.campaign_costs, paid)
      assert.equal(total.sold, sum(orders.flatMap((o) => o.lines.map((l) => l.net))) + sum(data.sales.filter((s) => s.channel !== 'website').map((s) => s.net)))
      assert.equal(total.refunds, sum(data.refunds.map((r) => r.amount)))
      for (const split of [(e: (typeof entries)[number]) => e.brand, (e: (typeof entries)[number]) => e.campaignId ?? 'none', (e: (typeof entries)[number]) => e.day, (e: (typeof entries)[number]) => e.channel]) {
        const parts = [...new Set(entries.map(split))].map((key) => add(entries.filter((e) => split(e) === key)))
        for (const field of ['sold', 'refunds', 'net_sales', 'ad_spend', 'campaign_costs', 'units'] as const) assert.equal(sum(parts.map((p) => p[field])), total[field], field)
        for (const field of ['product_cost', 'packing', 'variable_costs'] as const) assert.equal(sum(parts.map((p) => p[field] ?? 0)), total[field] ?? 0, field)
        assert.equal(sum(parts.map((p) => p.no_cost!.units)), total.no_cost!.units)
      }
    }
  })
})

describe('advice for a campaign', () => {
  const orders = (n: number, net: number) => Array.from({ length: n }, (_, i) => order(`O${i}`, [line('zero', net)], { campaign: kopi }))
  const say = (n: number, net: number, spent: number, status = 'active', more: Partial<ChargeRecord> = {}) => {
    const entries = entriesOf(records({ orders: orders(n, net), charges: spent ? [charge('a', spent, more)] : [] }))
    return advise(add(entries), { status, blind: blindSpend(entries) })
  }
  it('names the loss and what break-even needs', () => {
    const advice = say(20, 100_000, 1_600_000)
    assert.equal(advice.tone, 'red')
    assert.match(advice.text, /^Stop or change: loses \{loss\}\. Break-even needs ROAS \{need\}, it has \{roas\}\.$/)
    // 20 × (100.000 − 40.000 − 1.000) = 1.180.000 earned, so 420.000 is missing.
    assert.equal(advice.vars.loss, 420_000)
    assert.equal(advice.vars.roas, 1.25)
  })
  it('lets a campaign grow only when it is clearly above break-even', () => {
    assert.match(say(20, 100_000, 500_000).text, /^Can carry more budget/)
    assert.match(say(20, 100_000, 1_100_000).text, /^Just above break-even/)
  })
  it('does not judge after a few orders or a small amount', () => {
    assert.equal(say(2, 100_000, 400_000).tone, 'amber')
    assert.match(say(0, 0, 90_000).text, /^Too early/)
    assert.match(say(0, 0, 900_000).text, /^Stop or change: \{spent\} spent and no order/)
  })
  it('does not call marketplace ads a loss, because their orders cannot be traced', () => {
    const advice = say(0, 0, 2_000_000, 'active', { channel: 'shopee' })
    assert.equal(advice.tone, 'amber')
    assert.match(advice.text, /cannot be traced/)
  })
  it('says so when people bought only products of other brands', () => {
    const only = (spent: number, others: number, status = 'active') => advise(add(entriesOf(records({ charges: spent ? [charge('a', spent)] : [] }))), { status, others })
    assert.deepEqual(only(149_300, 45_000), { tone: 'amber', text: 'No order for this brand. It cost {spent} and sold {sold} for other brands.', vars: { spent: 149_300, sold: 45_000 } })
    assert.equal(only(900_000, 45_000).tone, 'red')
    assert.equal(only(900_000, 2_400_000).tone, 'amber')
    assert.equal(only(149_300, 45_000, 'ended').tone, 'red')
    assert.match(only(0, 45_000).text, /^It sold only products of other brands/)
  })
  it('looks back at a campaign that is over', () => {
    assert.match(say(20, 100_000, 1_600_000, 'ended').text, /^Ended with a loss/)
    assert.match(say(20, 100_000, 100_000, 'ended').text, /Worth repeating/)
  })
})

/* ---- With the fake Executive ---- */

const open: (() => Promise<void> | void)[] = []
after(async () => {
  for (const close of open.reverse()) await close()
})
type Room = { kit: Seed; fake: FakeExecutive; world: World; sync: (far?: boolean) => ReturnType<typeof syncExecutive> }

const feedLine = (brand: string, net: number, cost: number | null = Math.round(net * 0.4)) => ({ brand, sku: `${brand}-1`, name: 'Produk', quantity: 1, net, cost, packing: 1000, variable: null })
const feedOrder = (id: string, day: Day, lines: ReturnType<typeof feedLine>[], link = '', more: object = {}) => ({
  order_id: id, platform: lines.some((l) => l.brand === 'jenang-gemi') ? 'jenang_gemi_website' : 'zero_website', created_at: at(day, '10:00'), paid_at: at(day, '10:20'), net: sum(lines.map((l) => l.net)),
  customer: { kind: 'new', matched_by: 'name' }, affiliate: false, attribution: link ? { link, campaign: '', at: at(day, '09:50') } : null, returned_units: 0, lines, ...more,
})
const feedCharge = (id: string, day: Day, amount: number, more: object = {}) => ({ id, brand: 'zero', day, month: monthOf(day), kind: 'ads', channel: 'meta', label: 'Meta Ads', amount, counted: true, why: '', state: 'posted', source: 'accounting', allocations: [], ...more })

/** A small world that can be checked by hand. ZERO sells 4 orders, one of them with a ZFIT product. */
function smallWorld(): World {
  const d = (n: number) => addDays(TODAY, -n)
  return {
    from: d(100), to: TODAY,
    orders: [
      feedOrder('Z-1', d(3), [feedLine('zero', 100_000)], 'k7m2qd'),
      feedOrder('Z-2', d(2), [feedLine('zero', 89_000), feedLine('zfit', 118_000)], 'k7m2qd'),
      feedOrder('Z-3', d(2), [feedLine('zero', 68_000)]),
      feedOrder('Z-4', d(1), [feedLine('zero', 79_000, null)]),
      feedOrder('J-1', d(1), [feedLine('jenang-gemi', 72_000)], 'jr3mka'),
      feedOrder('Z-0', d(80), [feedLine('zero', 90_000)], 'k7m2qd'),
    ],
    refunds: [{ id: 'txn:r1', order_id: 'Z-0', brand: '', day: d(1), amount: 30_000, label: 'Botol pecah' }],
    sales: [
      { day: d(2), brand: 'zero', channel: 'shopee', orders: 3, units: 4, net: 300_000, cost: 150_000, packing: 4000, variable: 0, units_without_cost: 0 },
      { day: d(3), brand: 'zero', channel: 'website', orders: 1, units: 1, net: 100_000, cost: 40_000, packing: 1000, variable: null, units_without_cost: 0 },
      { day: d(2), brand: 'zero', channel: 'website', orders: 2, units: 2, net: 157_000, cost: 62_800, packing: 2000, variable: null, units_without_cost: 0 },
      { day: d(1), brand: 'zero', channel: 'website', orders: 1, units: 1, net: 79_000, cost: 0, packing: 1000, variable: null, units_without_cost: 1 },
    ],
    spend: [
      feedCharge('txn:1', d(2), 50_000, { allocations: [{ campaign: 'ZERO-0002', brand: 'zero', amount: 40_000 }] }),
      feedCharge('txn:2', d(2), 1_000_000, { kind: 'deposit', counted: false, why: 'Topping up a wallet is not spending' }),
      feedCharge('txn:3', d(1), 70_000, { state: 'void', counted: false, why: 'Voided' }),
    ],
    committed: [{ id: 'bill:1', brand: 'zero', label: 'Kreator', amount: 25_000, due: addDays(TODAY, 5), allocations: [{ campaign: 'ZERO-0002', brand: 'zero', amount: 25_000 }] }],
    months: [{ month: '2026-06', complete: true, why: '', revenue: 1000, product_cost: 400, packing: 10, gross_profit: 590, ads: 100, other_marketing: 0, payroll: 200, operations: 50, fees: 5, net_profit: 235 }],
    gaps: [],
  }
}
async function room(world: World = smallWorld()): Promise<Room> {
  const home = mkdtempSync(join(tmpdir(), 'profit-'))
  const fake = await start(0, { world, now: () => NOW })
  const kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, ENDPOINT_EXECUTIVE: fake.url }, NOW)
  shortCampaigns(kit)
  open.push(async () => {
    kit.app.db.close()
    await fake.close()
    rmSync(home, { recursive: true, force: true })
  })
  return { kit, fake, world, sync: (far) => syncExecutive(kit.app, { far }) }
}
const week = { from: addDays(TODAY, -6), to: TODAY }
const ctxOf = (kit: Seed, actor: Actor, brand: BrandId): Ctx => kit.app.ctx(actor, brand)
const agent = (scopes: Scope[], mayProfit: boolean): Actor => ({ type: 'agent', id: 'gr_test', name: 'Claude', userId: 'us_sari', userName: 'Sari', memberships: { zero: { role: 'manager', profit: mayProfit } }, scopes })
/** The page of a period that is known, which is every one here unless a test says otherwise. */
const pageOf = (...ask: Parameters<typeof profit.profitPage>) => {
  const page = profit.profitPage(...ask)
  assert.ok(page.result)
  return { ...page, result: page.result }
}
const problem = (code: number, words?: RegExp) => (error: any) => error.status === code && (!words || words.test(error.message))

describe('the copy of Executive', () => {
  it('asks for windows of at most 90 days that touch each other, the newest first', () => {
    const list = slices(TODAY, 200)
    assert.equal(list[0].to, TODAY)
    assert.equal(list.length, 3)
    list.slice(1).forEach((s, i) => assert.equal(addDays(s.to, 1), list[i].from))
    assert.equal(list.at(-1)!.from, addDays(TODAY, -199))
  })
  it('gives the numbers of a small world exactly', async () => {
    const { kit, sync } = await room()
    assert.equal((await sync(true)).state, 'ok')
    const page = pageOf(kit.ctx('zero', 'manager'), week)
    const r = page.result
    // Website 100.000 + 89.000 + 68.000 + 79.000, Shopee 300.000. The refund of an order from May comes off in this week.
    assert.equal(r.sold, 636_000)
    assert.equal(r.refunds, 30_000)
    assert.equal(r.product_cost, 40_000 + 35_600 + 27_200 + 150_000)
    assert.equal(r.packing, 8_000)
    assert.equal(r.ad_spend, 50_000)
    assert.equal(r.contribution, 606_000 - 252_800 - 8_000 - 50_000)
    assert.equal(r.orders, 4)
    assert.equal(r.all_orders, 7)
    assert.deepEqual(r.no_cost, { units: 1, net: 79_000 })
    assert.equal(page.complete, false)
    const [campaign] = page.campaigns
    assert.equal(campaign.code, 'ZERO-0002')
    assert.equal(campaign.result.sold, 189_000)
    assert.equal(campaign.result.refunds, 30_000)
    assert.equal(campaign.result.ad_spend, 40_000)
    assert.deepEqual(campaign.others, { sold: 118_000, orders: 1 })
    assert.equal(campaign.committed, 25_000)
    assert.deepEqual(page.unassigned!.spend, { amount: 10_000, count: 1 })
    assert.deepEqual(page.unassigned!.orders, { count: 2, sold: 147_000 })
    assert.deepEqual(page.deposits, { amount: 1_000_000, count: 1 })
    assert.deepEqual(page.sources.map((s) => [s.key, s.result.net_sales, s.result.contribution]), [
      ['campaigns', 159_000, 159_000 - 75_600 - 2_000 - 40_000],
      ['website', 147_000, 147_000 - 27_200 - 2_000],
      ['shopee', 300_000, 146_000],
      ['spend', 0, -10_000],
    ])
    assert.equal(sum(page.sources.map((s) => s.result.contribution!)), r.contribution)
    const other = pageOf(kit.ctx('zfit', 'manager'), week)
    assert.deepEqual(other.unassigned!.others, { count: 1, sold: 118_000 })
    assert.equal(other.campaigns.length, 0)
  })
  it('tells a campaign what it sold for other brands, also from an order without a product of its own', async () => {
    const world = smallWorld()
    world.orders = [feedOrder('Z-1', addDays(TODAY, -3), [feedLine('zfit', 118_000)], 'k7m2qd')]
    world.refunds = []
    const { kit, sync } = await room(world)
    await sync(true)
    const page = pageOf(kit.ctx('zero', 'manager'), week)
    const [campaign] = page.campaigns
    assert.deepEqual([campaign.code, campaign.others], ['ZERO-0002', { sold: 118_000, orders: 1 }])
    assert.match(campaign.advice!.text, /^No order for this brand/)
    // It stays out of the numbers of this brand, and its own brand has it.
    assert.deepEqual([campaign.result.orders, campaign.result.sold, page.result.orders, page.result.sold], [0, 0, 0, 300_000])
    assert.deepEqual(pageOf(kit.ctx('zfit', 'manager'), week).unassigned!.others, { count: 1, sold: 118_000 })
    const money = moneyByCampaign(kit.ctx('zero', 'manager'), week).get(campaign.id)!
    assert.deepEqual([money.advice!.text, money.others], [campaign.advice!.text, campaign.others])
  })
  it('never takes a product without a brand for one of another brand', async () => {
    const world = smallWorld()
    world.orders = [
      feedOrder('Z-1', addDays(TODAY, -3), [feedLine('zero', 90_000), feedLine('zfit', 180_000)], 'k7m2qd'),
      feedOrder('Z-2', addDays(TODAY, -2), [feedLine('zero', 100_000), feedLine('', 310_000)], 'k7m2qd'),
    ]
    world.refunds = []
    const { kit, sync } = await room(world)
    await sync(true)
    const { campaigns: [campaign], unassigned } = pageOf(kit.ctx('zero', 'manager'), week)
    assert.deepEqual([campaign.result.sold, campaign.others], [190_000, { sold: 180_000, orders: 1 }])
    assert.deepEqual(moneyByCampaign(kit.ctx('zero', 'manager'), week).get(campaign.id)!.others, { sold: 180_000, orders: 1 })
    // Somebody has to give it a brand in Executive first. Until then it stands where nobody has it.
    assert.deepEqual(unassigned!.nobody.products, { units: 1, sold: 310_000 })
  })
  it('changes nothing when Executive says the same again', async () => {
    const { sync } = await room()
    assert.equal((await sync(true)).changed, true)
    assert.equal((await sync(true)).changed, false)
  })
  it('lets an order and a charge disappear, and come back', async () => {
    const { kit, sync, world } = await room()
    await sync()
    const before = pageOf(kit.ctx('zero', 'manager'), week).result
    const [gone] = world.orders.splice(0, 1)
    const [paid] = world.spend.splice(0, 1)
    assert.equal((await sync()).changed, true)
    const without = pageOf(kit.ctx('zero', 'manager'), week).result
    assert.equal(without.sold, before.sold - 100_000)
    assert.equal(without.ad_spend, 0)
    assert.throws(() => profit.getOrder(kit.ctx('zero', 'manager'), 'Z-1'), problem(404))
    world.orders.unshift(gone)
    world.spend.unshift(paid)
    await sync()
    assert.deepEqual(pageOf(kit.ctx('zero', 'manager'), week).result, before)
  })
  it('follows a corrected order, a new refund and a void', async () => {
    const { kit, sync, world } = await room()
    await sync()
    world.orders[3].lines[0].cost = 30_000
    world.refunds.push({ id: 'txn:r2', order_id: 'Z-2', brand: '', day: TODAY, amount: 207_000, label: '' })
    Object.assign(world.spend[0], { state: 'void', counted: false })
    await sync()
    const r = pageOf(kit.ctx('zero', 'manager'), week).result
    assert.equal(r.no_cost!.units, 0)
    assert.equal(r.refunds, 119_000)
    assert.equal(r.ad_spend, 0)
    assert.equal(pageOf(kit.ctx('zfit', 'manager'), week).result.refunds, 118_000)
  })
  it('keeps the old copy of a part that fails, refreshes the rest and says so', async () => {
    const { kit, fake, sync, world } = await room()
    await sync()
    fake.broken.add('spend')
    world.spend.length = 0
    world.orders.splice(0, 1)
    const run = await sync()
    assert.equal(run.state, 'part')
    assert.equal(run.parts.spend!.ok, false)
    const page = pageOf(kit.ctx('zero', 'manager'), week)
    assert.equal(page.result.ad_spend, 50_000)
    assert.equal(page.result.sold, 536_000)
    assert.equal(page.fresh.state, 'part')
    assert.ok(page.remarks.some((r) => r.key === 'part' && r.level === 'missing'))
    assert.equal(freshness(kit.ctx('zero')).state, 'part')
  })
  it('stores nothing of an answer with one number that makes no sense', async () => {
    const { kit, sync, world } = await room()
    await sync()
    world.spend[0].amount = 60_000
    world.spend.push(feedCharge('txn:9', TODAY, 0.5))
    const run = await sync()
    assert.equal(run.parts.spend!.ok, false)
    assert.equal(pageOf(kit.ctx('zero', 'manager'), week).result.ad_spend, 50_000)
  })
  it('shows a difference between an order and its products instead of hiding it', async () => {
    const { kit, sync, world } = await room()
    world.orders[2].net += 5_000
    await sync()
    const entries = entriesOf(load(kit.app.db, week, null))
    assert.equal(add(entries.filter((e) => e.source === 'order' && e.brand === '')).sold, 5_000)
    assert.equal(pageOf(kit.ctx('zero', 'manager'), week).unassigned!.nobody.products.sold, 5_000)
  })
  it('stops when Executive is away, keeps its numbers, and never shows a key', async () => {
    const { kit, fake, sync } = await room()
    await sync()
    await fake.close()
    const run = await sync()
    assert.equal(run.state, 'failed')
    const state = profit.executiveState(kit.ctx('zero', 'manager'))
    assert.equal(state.state, 'failed')
    assert.ok(state.at)
    assert.equal(JSON.stringify(state).includes('token'), false)
    assert.equal(pageOf(kit.ctx('zero', 'manager'), week).result.sold, 636_000)
    assert.deepEqual(Object.keys(run.parts), ['status'])
  })
  it('reads more orders than fit in one answer', async () => {
    const world = smallWorld()
    world.orders = Array.from({ length: 950 }, (_, i) => feedOrder(`N-${i}`, addDays(TODAY, -(i % 20)), [feedLine('zero', 10_000)]))
    const { kit, fake, sync } = await room(world)
    await sync()
    assert.equal(kit.app.db.get('SELECT count(*) AS n FROM ex_orders WHERE gone_at IS NULL')!.n, 950)
    assert.equal(fake.calls.filter((c) => c === 'orders').length >= 3, true)
  })
  it('says when the numbers are old, and since when anything is known', async () => {
    const { kit, sync } = await room()
    assert.equal(freshnessOf(kit.app).state, 'never')
    assert.equal(profit.profitPage(kit.ctx('zero', 'manager'), week).remarks[0].key, 'never')
    await sync(true)
    assert.equal(coveredFrom(kit.app.db), addDays(TODAY, -80))
    assert.equal(pageOf(kit.ctx('zero', 'manager'), { from: addDays(TODAY, -90), to: TODAY }).remarks.some((r) => r.key === 'from'), true)
    const late = (hours: number) => kit.at(NOW + hours * HOUR, () => kit.app.attention.flatMap((look) => look(kit.ctx('zero', 'manager'))).some((a) => a.key === 'executive' && a.level === 'red'))
    assert.deepEqual([late(5), late(7)], [false, true])
  })
  describe('when one part of Executive fails', () => {
    // One order of Rp100.000 and Rp500.000 of ads a day, all of it for the same campaign.
    const daily = (): World => {
      const days = Array.from({ length: 40 }, (_, i) => addDays(TODAY, -i))
      return {
        ...smallWorld(), refunds: [], sales: [], committed: [],
        orders: days.map((day, i) => feedOrder(`D-${i}`, day, [feedLine('zero', 100_000)], 'k7m2qd')),
        spend: days.map((day, i) => feedCharge(`txn:${i}`, day, 500_000, { allocations: [{ campaign: 'ZERO-0002', brand: 'zero', amount: 500_000 }] })),
      }
    }
    const saysOf = (page: { remarks: { key: string; vars?: object }[] }) => page.remarks.map((r) => [r.key, r.vars])
    for (const part of ['orders', 'spend'] as const) {
      it(`knows no result as long as the ${part} were never read, and judges nobody`, async () => {
        const { kit, fake, sync } = await room(daily())
        fake.broken.add(part)
        await sync()
        const ctx = kit.ctx('zero', 'manager')
        const page = profit.profitPage(ctx, week)
        assert.deepEqual([page.result, page.known, page.compared, page.campaigns, page.sources], [null, null, null, [], []])
        assert.deepEqual(saysOf(page), [[`unread:${part}`, undefined]])
        assert.deepEqual([profit.listOrders(ctx, week).total, profit.listCosts(ctx, week).counted, profit.campaignProfit(ctx, 'ca_zero_kopi', week).campaign], [null, null, null])
        // Unpaid bills come with the costs, so there really is none once those were read. Until then nobody knows, and an assistant hears that too.
        const bills = part === 'spend' ? null : { amount: 0, count: 0 }
        assert.deepEqual([page.unassigned, page.deposits, page.committed], [null, null, bills])
        const told: any = kit.app.tools.find('profit_brand')!.run(ctx, week)
        assert.deepEqual([told.wallet_top_ups_not_counted, told.not_paid_yet], [null, bills])
        assert.deepEqual([moneyOfBrand(ctx, week).values, moneyByDay(ctx, week).length, moneyByLink(ctx, week).size], [{}, 0, 0])
        for (const [id, money] of moneyByCampaign(ctx, week)) assert.deepEqual([money.values, money.advice, money.complete], [{}, undefined, false], id)
        assert.ok(kit.app.attention.flatMap((look) => look(ctx)).every((a) => !a.key.startsWith('campaign-loss')))
        // As soon as it answers everything is there.
        fake.broken.clear()
        await sync()
        assert.equal(pageOf(ctx, week).result.sold, 700_000)
      })
      it(`leaves out the days after the ${part} stopped, on both sides, and says since when`, async () => {
        const world = daily()
        const { kit, fake, sync } = await room(world)
        const old = NOW - 9 * 24 * HOUR
        const all = { ...world }
        world.orders = all.orders.filter((o: any) => o.paid_at <= old)
        world.spend = all.spend.filter((c: any) => at(c.day) <= old)
        await kit.at(old, () => sync())
        Object.assign(world, all)
        fake.broken.add(part)
        await sync()
        const ctx = kit.ctx('zero', 'manager')
        // The last day on which both are complete is the one before the last good refresh.
        const until = addDays(TODAY, -10)
        assert.deepEqual(saysOf(profit.profitPage(ctx, week)), [[`until:${part}`, { day: until }]])
        assert.equal(profit.profitPage(ctx, week).result, null)
        const page = pageOf(ctx, { from: addDays(TODAY, -27), to: TODAY })
        assert.deepEqual([page.known?.to, page.result.sold, page.result.ad_spend], [until, 1_800_000, 9_000_000])
        assert.deepEqual(saysOf(page)[0], [`until:${part}`, { day: until }])
        const [campaign] = page.campaigns
        assert.deepEqual([campaign.advice!.tone, campaign.advice!.vars], ['amber', { day: until }])
        assert.equal(page.fresh.at, old)
        const reminders = kit.app.attention.flatMap((look) => look(ctx))
        assert.ok(reminders.every((a) => !a.key.startsWith('campaign-loss')))
        assert.equal(reminders.find((a) => a.key === 'executive')?.level, 'red')
        assert.equal(profit.profitDays(ctx, { from: addDays(TODAY, -27), to: TODAY }).at(-1)!.day, until)
        // A period that ends before that day is as good as ever.
        const before = pageOf(ctx, { from: addDays(until, -6), to: until })
        assert.equal(before.campaigns[0].advice!.tone, 'red')
        assert.equal(before.remarks.some((r) => r.key.startsWith('until')), false)
      })
    }
  })
  it('compares only days that are over, and nothing with days that were never read', async () => {
    const { kit, sync, world } = await room()
    // The day before the week that is compared, today, and an order on the day that matches today.
    world.orders.push(feedOrder('T-1', TODAY, [feedLine('zero', 500_000)]), feedOrder('T-2', addDays(TODAY, -7), [feedLine('zero', 40_000)]), feedOrder('T-3', addDays(TODAY, -9), [feedLine('zero', 200_000)]))
    await sync(true)
    const ctx = kit.ctx('zero', 'manager')
    const page = pageOf(ctx, week)
    assert.equal(page.result.sold, 1_136_000)
    assert.deepEqual(page.compared!.span, { from: week.from, to: addDays(TODAY, -1) })
    assert.deepEqual(page.compared!.beforeSpan, { from: addDays(TODAY, -13), to: addDays(TODAY, -8) })
    assert.deepEqual([page.compared!.now.sold, page.compared!.before.sold], [636_000, 200_000])
    assert.equal(pageOf(ctx, { from: TODAY, to: TODAY }).compared, null)
    // Whole months that are over are compared as a whole.
    assert.deepEqual(pageOf(ctx, { from: '2026-06-01', to: '2026-06-30' }).compared!.beforeSpan, { from: '2026-05-01', to: '2026-05-31' })
    // The first sale was 80 days ago. The 30 days before the last 60 are only half known.
    assert.equal(pageOf(ctx, { from: addDays(TODAY, -59), to: TODAY }).compared, null)
  })
  it('knows nothing about days before the first one that was read, and never says zero', async () => {
    const { kit, sync } = await room()
    await sync(true)
    const ctx = kit.ctx('zero', 'manager')
    const early = { from: addDays(TODAY, -120), to: addDays(TODAY, -100) }
    const page = profit.profitPage(ctx, early)
    assert.deepEqual([page.known, page.result, page.remarks.map((r) => r.key)], [null, null, ['from']])
    assert.deepEqual([profit.listOrders(ctx, early).total, profit.listOrders(ctx, early).sold, profit.listRefunds(ctx, early).total, profit.listProducts(ctx, early).known], [null, null, null, null])
    assert.deepEqual([moneyOfBrand(ctx, early).values, moneyByDay(ctx, early)], [{}, []])
    const reader = ctxOf(kit, agent(['read'], true), 'zero')
    const orders: any = kit.app.tools.find('orders_list')!.run(reader, early)
    assert.deepEqual([orders.total, orders.net_sales, orders.to_know.length], [null, null, 1])
    const open: any = kit.app.tools.find('profit_unassigned')!.run(reader, early)
    assert.deepEqual([open.totals, open.known_days, open.to_know.length], [null, null, 1])
    const half = pageOf(ctx, { from: addDays(TODAY, -90), to: addDays(TODAY, -61) })
    assert.deepEqual(half.known, { from: addDays(TODAY, -80), to: addDays(TODAY, -61) })
    // The file has no line of zeros for it either, only the reason.
    assert.match(profit.exportCsv(ctx, 'campaigns', early).text, /Good to know\r\nSales and costs are only known from/)
    assert.doesNotMatch(profit.exportCsv(ctx, 'campaigns', early).text, /ZERO, all channels/)
  })
  it('tells everybody who can act that the ads of a campaign cost more than they sell, and nobody else a margin', async () => {
    const { kit, sync, world } = await room()
    for (let i = 0; i < 4; i++) world.orders.push(feedOrder(`Z-1${i}`, addDays(TODAY, -2), [feedLine('zero', 89_000)], 'k7m2qd'))
    world.spend.push(feedCharge('txn:big', addDays(TODAY, -1), 900_000, { allocations: [{ campaign: 'ZERO-0002', brand: 'zero', amount: 900_000 }] }))
    await sync()
    const id = kit.app.db.get("SELECT id FROM campaigns WHERE code='ZERO-0002'")!.id
    const of = (who: 'creator' | 'manager') => kit.app.attention.flatMap((look) => look(kit.ctx('zero', who)))
    const told = of('creator').find((a) => a.key === `campaign-loss:${id}`)!
    assert.deepEqual([told.title, told.level, told.need, told.to, Object.keys(told.vars!)], ['The ads of “{name}” cost more than they sell', 'red', 'create', `/campaigns/${id}`, ['name']])
    assert.equal(of('manager').find((a) => a.key === `campaign-loss:${id}`)!.need, 'profit')
    // Costs without a campaign get theirs in Executive, so only people who work with the money are asked.
    assert.ok(of('creator').filter((a) => a.key === 'spend-open').every((a) => a.need === 'profit'))
  })
  it('counts an invoice in the month of Profit and Loss, also when it was paid later', async () => {
    assert.equal(countsOn('2026-07-02', '2026-06'), '2026-06-30')
    assert.equal(countsOn('2026-05-30', '2026-06'), '2026-06-01')
    assert.equal(countsOn('2026-06-11', '2026-06'), '2026-06-11')
    const { kit, sync, world } = await room()
    world.spend.push(feedCharge('txn:late', '2026-07-02', 300_000, { month: '2026-06' }))
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    assert.equal(pageOf(ctx, { from: '2026-06-01', to: '2026-06-30' }).result.ad_spend, 300_000)
    assert.equal(pageOf(ctx, { from: '2026-07-01', to: '2026-07-20' }).result.ad_spend, 50_000)
    const [row] = profit.listCosts(ctx, { from: '2026-06-01', to: '2026-06-30' }).items
    assert.deepEqual([row.day, row.month], ['2026-07-02', '2026-06'])
  })
  it('does not ask again about a charge that belongs to no campaign', async () => {
    const { kit, sync, world } = await room()
    Object.assign(world.spend[0], { no_campaign: true })
    await sync()
    const page = pageOf(kit.ctx('zero', 'manager'), week)
    assert.equal(page.result.ad_spend, 50_000)
    assert.deepEqual(page.unassigned!.spend, { amount: 0, count: 0 })
    assert.equal(profit.listCosts(kit.ctx('zero', 'manager'), { ...week, kind: 'open' }).items.length, 0)
    assert.equal(page.sources.find((s) => s.key === 'spend')!.result.ad_spend, 10_000)
  })
  it('passes on what Executive says is missing, and tells a hole from something that is never recorded', async () => {
    const { kit, sync, world } = await room()
    world.gaps.push(
      { id: 'wallet:zero-shopee:2026-07', brand: 'zero', source: 'Shopee wallet', month: '2026-07', note: 'Nothing of this wallet was imported for this month.' },
      { id: 'tiktok-ads:zero-tiktok', brand: 'zero', source: 'TikTok wallet', month: '', note: 'TikTok ads that are paid from the shop balance are not imported. They only count when somebody books them in Accounting.' },
      { id: 'wallet:jg:2026-07', brand: 'jenang-gemi', source: 'Shopee wallet', month: '2026-07', note: 'Another brand.' },
    )
    assert.equal((await sync()).state, 'ok')
    const remarks = pageOf(kit.ctx('zero', 'manager'), week).remarks.filter((r) => r.key.startsWith('gap:'))
    assert.deepEqual(remarks.map((r) => [r.key, r.level]), [['gap:wallet:zero-shopee:2026-07', 'missing'], ['gap:tiktok-ads:zero-tiktok', 'note']])
    assert.deepEqual(remarks[0].vars, { source: 'Shopee wallet', month: '2026-07', note: 'Nothing of this wallet was imported for this month.' })
    // The other pages translate a note as a whole, so it must not hold a sentence of Executive as a part.
    assert.deepEqual(moneyOfBrand(kit.ctx('zero', 'manager'), week).notes.filter((n) => /wallet/i.test(n.text)), [{ text: 'The Shopee wallet of {month} is not complete in Executive, so ad costs can be missing.', vars: { month: '07/2026' } }])
    assert.ok(kit.app.attention.flatMap((look) => look(kit.ctx('zero', 'manager'))).some((a) => a.key === 'gap:wallet:zero-shopee:2026-07'))
  })
  it('takes off the payment fees that are known, and names the orders whose fee is still to come', async () => {
    const { kit, sync, world } = await room()
    const fee = (id: string, ...fees: (number | null)[]) => world.orders.find((o: any) => o.order_id === id)!.lines.forEach((l: any, i: number) => (l.variable = fees[i]))
    fee('Z-1', 700)
    fee('Z-2', 400, 600)
    world.gaps.push({ id: 'payment-fees', brand: 'zero', source: 'Online payments', month: '', note: 'What the payment provider keeps is not recorded for 90 online orders, so it is not in the costs of those orders.' })
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    const page = pageOf(ctx, week)
    assert.deepEqual([page.result.variable_costs, page.result.unknown_fees], [1_100, 2])
    assert.equal(page.result.contribution, 606_000 - 252_800 - 8_000 - 1_100 - 50_000)
    assert.deepEqual([page.campaigns[0].result.variable_costs, page.campaigns[0].result.unknown_fees], [1_100, 0])
    // Executive counts the orders of a whole year. The page says how many of this period it concerns, and says it once.
    assert.deepEqual(page.remarks.filter((r) => /payment/i.test(r.text)).map((r) => [r.key, r.level, r.vars]), [['fees', 'note', { n: 2 }]])
    const rows = Object.fromEntries(profit.listOrders(ctx, week).items.map((o) => [o.id, [o.variable_costs, o.earned]]))
    assert.deepEqual(rows['Z-2'], [400, 89_000 - 35_600 - 1_000 - 400])
    assert.deepEqual(rows['Z-3'], [null, 68_000 - 27_200 - 1_000])
    const open = pageOf(kit.ctx('zero', 'creator'), week)
    assert.equal('unknown_fees' in open.result, false)
    assert.equal(open.remarks.some((r) => r.key === 'fees'), false)
    fee('Z-3', 480)
    fee('Z-4', 0)
    await sync()
    const later = pageOf(ctx, week)
    assert.deepEqual([later.result.variable_costs, later.result.unknown_fees], [1_580, 0])
    assert.equal(later.remarks.some((r) => /payment/i.test(r.text)), false)
    // Another channel whose fee is missing must not look like a channel without fees.
    world.sales.find((s: any) => s.channel === 'shopee' && s.brand === 'zero')!.variable = null
    await sync()
    const shop = pageOf(ctx, week)
    assert.deepEqual([shop.result.variable_costs, shop.result.unknown_fees], [1_580, 3])
    assert.deepEqual(shop.remarks.find((r) => r.key === 'fees')?.vars, { n: 3 })
  })
  it('calls no day complete whose sales were only typed in as a total, also when Executive stops mentioning it', async () => {
    const { kit, sync, world } = await room()
    const ctx = kit.ctx('zero', 'manager')
    await sync(true)
    assert.equal(pageOf(ctx, week).fresh.from, addDays(TODAY, -80))
    const gap = { id: 'sales-history', brand: '', source: 'Sales per day', month: '2026-05', note: 'Sales before 20 May 2026 are totals that were typed in, without orders behind them. Before that day the sales per day do not add up to Profit and Loss.' }
    world.gaps.push(gap)
    await sync()
    const page = pageOf(ctx, { from: '2026-05-10', to: '2026-05-30' })
    assert.equal(page.fresh.from, '2026-05-20')
    assert.deepEqual(page.remarks.filter((r) => r.level === 'missing').map((r) => [r.key, r.vars]), [['from', { day: '2026-05-20' }]])
    const after = pageOf(ctx, { from: '2026-05-25', to: '2026-06-05' })
    assert.equal(after.compared, null)
    assert.equal(after.remarks.some((r) => r.key === 'from' || r.key.startsWith('gap:')), false)
    world.gaps.length = 0
    await sync()
    assert.equal(pageOf(ctx, week).fresh.from, '2026-05-20')
    assert.equal(salesStart([{ ...gap, note: 'Older sales were typed in.' }]), '2026-06-01')
    assert.equal(salesStart([]), null)
  })
  it('keeps days and amounts apart in a reminder, so that it can be translated', async () => {
    const { kit, sync, world } = await room()
    world.gaps.push({ id: 'wallet:zero-shopee:2026-07', brand: 'zero', source: 'Shopee wallet', month: '2026-07', note: 'No wallet entries from 3 Jul 2026 to 11 Jul 2026. The import of this month may not be complete.' })
    await sync()
    const gap = kit.app.attention.flatMap((look) => look(kit.ctx('zero', 'manager'))).find((a) => a.key === 'gap:wallet:zero-shopee:2026-07')!
    assert.equal(gap.note, EXECUTIVE_SAYS[0])
    assert.deepEqual(gap.vars, { a: '3 Jul 2026', b: '11 Jul 2026', month: '07/2026' })
  })
  it('says that the link is gone, and keeps showing the last numbers', async () => {
    const { kit, sync } = await room()
    await sync()
    kit.app.config.endpoints.executive = ''
    const page = pageOf(kit.ctx('zero', 'manager'), week)
    assert.ok(page.remarks.some((r) => r.key === 'off' && r.level === 'missing'))
    assert.ok(page.result.net_sales > 0)
  })
  it('lists refunds that add up to the result, and those without a brand apart', async () => {
    const { kit, sync, world } = await room()
    world.refunds.push(
      { id: 'txn:r2', order_id: '', brand: 'zero', day: TODAY, amount: 15_000, label: 'Refund without an order number' },
      { id: 'txn:r3', order_id: '', brand: '', day: TODAY, amount: 7_000, label: 'Refund' },
      { id: 'txn:r4', order_id: 'Z-2', brand: '', day: TODAY, amount: 207_000, label: '' },
    )
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    const all = profit.listRefunds(ctx, week)
    assert.equal(all.total, 30_000 + 15_000 + 89_000)
    assert.equal(all.total, pageOf(ctx, week).result.refunds)
    assert.deepEqual(all.items.filter((r) => !r.mine).map((r) => r.id), ['txn:r3'])
    const open = profit.listRefunds(ctx, { ...week, kind: 'open' })
    assert.deepEqual([open.items.map((r) => r.id), open.total], [['txn:r2'], 15_000])
    const shared = profit.listRefunds(ctx, { ...week, kind: 'shared' })
    assert.deepEqual([shared.items.map((r) => r.id), shared.total], [['txn:r3'], 7_000])
  })
  it('lists both parts of a refund when the brand of one product is not known', async () => {
    const { kit, sync, world } = await room()
    world.orders.push(feedOrder('U-1', addDays(TODAY, -2), [{ ...feedLine('zero', 100_000), brand: '' }, feedLine('zero', 300_000)]))
    world.refunds.push({ id: 'txn:u', order_id: 'U-1', brand: '', day: TODAY, amount: 400_000, label: '' })
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    const list = profit.listRefunds(ctx, week)
    assert.equal(list.total, 330_000)
    assert.equal(list.total, pageOf(ctx, week).result.refunds)
    assert.deepEqual(list.items.filter((r) => r.id === 'txn:u').map((r) => [r.amount, r.mine]), [[100_000, false], [300_000, true]])
    assert.equal(profit.listRefunds(ctx, { ...week, kind: 'shared' }).total, 100_000)
  })
  it('leaves the rest of a charge open only for the brand that paid it', async () => {
    const { kit, sync, world } = await room()
    world.spend.push(feedCharge('txn:s', addDays(TODAY, -2), 1_000_000, { allocations: [{ campaign: 'ZFIT-0001', brand: 'zfit', amount: 300_000 }] }))
    await sync()
    const zfit = kit.ctx('zfit', 'manager')
    const theirs = profit.listCosts(zfit, week)
    assert.deepEqual([theirs.counted, theirs.left, theirs.items[0].mine, theirs.items[0].left], [300_000, 0, 300_000, 0])
    assert.equal(profit.listCosts(zfit, { ...week, kind: 'open' }).items.length, 0)
    assert.equal(pageOf(zfit, week).unassigned!.spend.amount, 0)
    const zero = kit.ctx('zero', 'manager')
    assert.deepEqual(profit.listCosts(zero, { ...week, kind: 'open' }).items.map((c) => [c.id, c.left]), [['txn:1', 10_000], ['txn:s', 700_000]])
    assert.equal(pageOf(zero, week).unassigned!.spend.amount, 710_000)
  })
  it('two people who refresh at once share one run', async () => {
    const { sync, fake } = await room()
    const [a, b] = await Promise.all([sync(), sync()])
    assert.equal(a, b)
    assert.equal(fake.calls.filter((c) => c === 'status').length, 1)
  })
})

describe('the campaign list for Executive', () => {
  it('sends what is new, once, and remembers what Executive confirmed', async () => {
    const { kit, fake } = await room()
    const all = kit.app.db.get('SELECT count(*) AS n FROM campaigns')!.n
    assert.equal(await shareCampaigns(kit.app), all)
    assert.equal(await shareCampaigns(kit.app), 0)
    kit.app.db.run("UPDATE campaigns SET name='Kopi pagi', version=version+1 WHERE code='ZERO-0002'")
    kit.app.db.run("UPDATE campaigns SET archived_at=1, version=version+1 WHERE code='JG-0001'")
    assert.equal(await shareCampaigns(kit.app), 2)
    assert.equal(fake.campaigns.get('ZERO-0002').name, 'Kopi pagi')
    assert.equal(fake.campaigns.get('JG-0001').status, 'ended')
    assert.equal(kit.app.db.get('SELECT count(*) AS n FROM campaigns WHERE version > shared_version')!.n, 0)
  })
  it('tries again when Executive does not answer', async () => {
    const { kit, fake } = await room()
    fake.broken.add('campaigns')
    await assert.rejects(shareCampaigns(kit.app))
    assert.equal(kit.app.db.get('SELECT max(shared_version) AS v FROM campaigns')!.v, 0)
  })
  it('does not let one campaign that Executive refuses stop the others', async () => {
    const { kit, fake } = await room()
    kit.app.db.run("UPDATE campaigns SET ends_on='2020-01-01' WHERE code='ZERO-0002'")
    await assert.rejects(shareCampaigns(kit.app))
    const all = kit.app.db.get('SELECT count(*) AS n FROM campaigns')!.n
    assert.equal(fake.campaigns.size, all - 1)
    assert.deepEqual(kit.app.db.all('SELECT code FROM campaigns WHERE version > shared_version').map((c) => c.code), ['ZERO-0002'])
  })
  it('gives the credit to a link that was made after the order came in', async () => {
    const { kit, sync, world } = await room()
    world.orders.push(feedOrder('Z-7', addDays(TODAY, -1), [feedLine('zero', 55_000)], 'new777'))
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    assert.equal(profit.getOrder(ctx, 'Z-7').reason, 'unknown')
    kit.app.db.run("INSERT INTO links SELECT 'li_new', brand_id, campaign_id, 'new777', label, placement, platform, account_id, asset_id, dest_kind, dest_url, page_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, budget, status, created_by, created_at, updated_at, version FROM links WHERE code='k7m2qd'")
    await shareCampaigns(kit.app)
    assert.equal(profit.getOrder(ctx, 'Z-7').credit, 'link')
  })
})

describe('who sees what', () => {
  const COSTS = /"(product_cost|packing|variable_costs|earned|contribution|margin|break_even_roas|break_even_orders|no_cost|cost)":/
  it('shows sales, orders, spend and ROAS to people without the profit permission, and no cost anywhere', async () => {
    const { kit, sync } = await room()
    await sync()
    for (const actor of [kit.ctx('zero', 'creator').actor, kit.ctx('zero', 'approver').actor, agent(['read', 'campaigns.write'], true), agent(['read', 'profit.read'], false)]) {
      const ctx = ctxOf(kit, actor, 'zero')
      const page = pageOf(ctx, week)
      assert.equal(page.sees, false)
      assert.equal(page.result.sold, 636_000)
      assert.equal(page.result.roas, 606_000 / 50_000)
      assert.equal(page.company, null)
      // What is said about a campaign comes from its sales, its ads and its goal, the same as on the overview.
      assert.deepEqual(page.campaigns.map((c) => c.advice?.text), page.campaigns.map((c) => moneyByCampaign(ctx, week).get(c.id)!.advice?.text))
      assert.ok(page.campaigns.every((c) => !/break-even|loses|loss|left|earns/i.test(c.advice?.text ?? '')))
      const everything = JSON.stringify([page, profit.listOrders(ctx, week), profit.getOrder(ctx, 'Z-2'), profit.listProducts(ctx, week), profit.profitDays(ctx, week), profit.campaignProfit(ctx, 'ca_zero_kopi', week), moneyOfBrand(ctx, week), [...moneyByCampaign(ctx, week)], [...moneyByLink(ctx, week)], moneyByDay(ctx, week)])
      assert.equal(COSTS.exec(everything)?.[0], undefined)
      for (const kind of profit.EXPORTS) assert.doesNotMatch(profit.exportCsv(ctx, kind, week).text, /Product cost|Contribution|Margin/)
      assert.ok(kit.app.attention.flatMap((look) => look(ctx)).every((a) => !/loses money|product cost/.test(a.title)))
    }
  })
  it('shows them to an agent only when both its person and the connection may see profit', async () => {
    const { kit, sync } = await room()
    await sync()
    const page = pageOf(ctxOf(kit, agent(['read', 'profit.read'], true), 'zero'), week)
    assert.equal(page.sees, true)
    assert.equal(typeof page.result.contribution, 'number')
  })
  it('keeps the result of the whole company for the owner, because the profit permission is for one brand', async () => {
    const { kit, sync } = await room()
    await sync(true)
    for (const actor of [kit.ctx('zero', 'manager').actor, agent(['read', 'profit.read'], true)]) {
      const ctx = ctxOf(kit, actor, 'zero')
      const page = pageOf(ctx, week)
      assert.equal(page.sees, true)
      assert.equal(typeof page.result.contribution, 'number')
      assert.equal(page.company, null)
      const told = JSON.stringify([page, ...['profit_brand', 'profit_campaigns', 'profit_unassigned'].map((name) => kit.app.tools.find(name)!.run(ctx, week))])
      assert.doesNotMatch(told, /payroll|net_profit|gross_profit/)
    }
    const [month] = pageOf(kit.ctx('zero', 'owner'), week).company!
    assert.deepEqual([month.payroll, month.operations, month.fees, month.net_profit], [200, 50, 5, 235])
  })
  it('hides brands that somebody does not have, and shows only the amount of the other brand in a shared order', async () => {
    const { kit, sync } = await room()
    await sync()
    assert.throws(() => pageOf(ctxOf(kit, kit.ctx('zero', 'creator').actor, 'jenang-gemi'), week), problem(404))
    assert.throws(() => profit.getOrder(kit.ctx('zero', 'manager'), 'J-1'), problem(404))
    const row = profit.getOrder(kit.ctx('zero', 'manager'), 'Z-2')
    assert.deepEqual(row.others, [{ brand: 'zfit', net: 118_000 }])
    assert.equal(row.lines.length, 1)
    const other = profit.getOrder(kit.ctx('zfit', 'manager'), 'Z-2')
    assert.deepEqual(other.campaign, { id: '', code: '', name: '', brand: 'zero' })
    assert.equal(other.link, null)
  })
})

describe('giving an order to a campaign', () => {
  it('needs a reason, stays after a refresh, is in the log and can be taken back', async () => {
    const { kit, sync } = await room()
    await sync()
    const ctx = kit.ctx('zero', 'creator')
    assert.throws(() => profit.assignOrder(ctx, 'Z-3', { campaignId: 'ca_zero_kopi', note: '  ' }), problem(400))
    const row = profit.assignOrder(ctx, 'Z-3', { campaignId: 'ca_zero_kopi', note: 'Lewat chat setelah live' })
    assert.deepEqual([row.credit, row.campaign?.id, row.decision?.note, row.decision?.by.name], ['person', 'ca_zero_kopi', 'Lewat chat setelah live', 'Putri'])
    await sync()
    assert.equal(moneyByCampaign(ctx, week).get('ca_zero_kopi')!.values.orders, 3)
    const back = profit.releaseOrder(ctx, 'Z-3')
    assert.deepEqual([back.credit, back.campaign, back.decision], ['none', null, null])
    assert.deepEqual(kit.app.db.all("SELECT action, note FROM audit_log WHERE target_id='Z-3' ORDER BY id").map((a) => [a.action, a.note]), [['order.credit', 'Lewat chat setelah live'], ['order.credit-undo', 'Lewat chat setelah live']])
  })
  it('takes an order off the list when it belongs to no campaign', async () => {
    const { kit, sync } = await room()
    await sync()
    const ctx = kit.ctx('zero', 'creator')
    assert.equal(profit.listOrders(ctx, { ...week, kind: 'open' }).total, 2)
    profit.assignOrder(ctx, 'Z-4', { campaignId: null, note: 'Pesanan kantor yang rutin' })
    assert.deepEqual(profit.listOrders(ctx, { ...week, kind: 'open' }).items.map((o) => o.id), ['Z-3'])
    assert.equal(profit.listOrders(ctx, { ...week, kind: 'none' }).total, 2)
  })
  it('cannot change what a tracked link proves, or use a campaign of another brand', async () => {
    const { kit, sync, world } = await room()
    world.orders.push(feedOrder('M-1', TODAY, [feedLine('zero', 68_000), feedLine('zfit', 139_000)]))
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    assert.throws(() => profit.assignOrder(ctx, 'Z-1', { campaignId: null, note: 'Bukan dari kampanye' }), problem(409, /came through a campaign link/))
    assert.throws(() => profit.assignOrder(ctx, 'Z-3', { campaignId: 'ca_zfit_serat', note: 'Salah merek' }), problem(404))
    // The first team that explains a shared order keeps it, until it takes that back itself.
    profit.assignOrder(ctx, 'M-1', { campaignId: 'ca_zero_kopi', note: 'Datang dari live' })
    assert.throws(() => profit.assignOrder(kit.ctx('zfit', 'manager'), 'M-1', { campaignId: 'ca_zfit_serat', note: 'Punya kami' }), problem(409))
    assert.throws(() => profit.releaseOrder(kit.ctx('zfit', 'manager'), 'M-1'), problem(409))
  })
  it('leaves every brand its own decision about a shared order, and shows its reason to nobody else', async () => {
    const { kit, sync, world } = await room()
    world.orders.push(feedOrder('M-1', TODAY, [feedLine('zero', 68_000), feedLine('zfit', 139_000)]))
    await sync()
    const zero = kit.ctx('zero', 'manager')
    const zfit = kit.ctx('zfit', 'manager')
    const open = (ctx: Ctx) => profit.listOrders(ctx, { ...week, kind: 'open' }).items.some((o) => o.id === 'M-1')
    const before = pageOf(zfit, week).unassigned!.orders
    profit.assignOrder(zero, 'M-1', { campaignId: null, note: 'Pesanan keluarga karyawan' })
    assert.deepEqual([open(zero), open(zfit)], [false, true])
    assert.deepEqual(pageOf(zfit, week).unassigned!.orders, before)
    assert.doesNotMatch(JSON.stringify([profit.getOrder(zfit, 'M-1'), profit.listOrders(zfit, week)]), /keluarga|Sari/)
    // Taking back means the own decision, and ZFIT has none.
    profit.releaseOrder(zfit, 'M-1')
    assert.equal(profit.getOrder(zero, 'M-1').decision?.note, 'Pesanan keluarga karyawan')
    // ZFIT may still find out where it came from, and take that back without touching what ZERO said.
    assert.equal(profit.assignOrder(zfit, 'M-1', { campaignId: 'ca_zfit_serat', note: 'Dibeli saat live' }).campaign?.id, 'ca_zfit_serat')
    assert.deepEqual(profit.getOrder(zero, 'M-1').campaign, { id: '', code: '', name: '', brand: 'zfit' })
    await sync()
    assert.equal(moneyByCampaign(zfit, week).get('ca_zfit_serat')!.values.net_sales, 139_000)
    profit.releaseOrder(zfit, 'M-1')
    assert.deepEqual([profit.getOrder(zero, 'M-1').campaign, profit.getOrder(zero, 'M-1').decision?.note, open(zfit)], [null, 'Pesanan keluarga karyawan', true])
  })
  it('is not for people who may only look, nor for agents without that scope', async () => {
    const { kit, sync } = await room()
    await sync()
    const viewer: Actor = { type: 'user', id: 'us_v', name: 'V', owner: false, memberships: { zero: { role: 'viewer', profit: false } }, sessionId: 's' }
    assert.throws(() => profit.assignOrder(ctxOf(kit, viewer, 'zero'), 'Z-3', { campaignId: null, note: 'Tidak boleh' }), problem(403))
    assert.throws(() => profit.assignOrder(ctxOf(kit, agent(['read'], true), 'zero'), 'Z-3', { campaignId: null, note: 'Tidak boleh' }), problem(403))
  })
})

describe('what the other parts get', () => {
  it('has the same numbers as the page', async () => {
    const { kit, sync, world } = await room()
    world.orders[3].lines[0].cost = 30_000
    world.spend.push(feedCharge('txn:p', TODAY, 15_000, { state: 'pending', counted: false }))
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    const page = pageOf(ctx, week)
    const brand = moneyOfBrand(ctx, week)
    assert.equal(brand.values.contribution, page.result.contribution)
    assert.equal(brand.values.net_sales, 606_000)
    assert.equal(brand.website!.net_sales, 306_000)
    assert.equal(brand.complete, false)
    assert.ok(brand.notes.length)
    assert.equal(sum(moneyByDay(ctx, week).map((d) => d.values.contribution!)), page.result.contribution)
    assert.equal(moneyByLink(ctx, week).get('li_zero_kopi_bio')!.net_sales, 159_000)
    assert.equal(moneyByCampaign(ctx, week).get('ca_zero_kopi')!.values.net_sales, 159_000)
  })
  it('knows nothing before the first refresh, and does not say zero', async () => {
    const { kit } = await room()
    const ctx = kit.ctx('zero', 'manager')
    assert.deepEqual(moneyOfBrand(ctx, week).values, {})
    assert.deepEqual(moneyByDay(ctx, week), [])
    assert.equal(freshness(ctx).state, 'never')
  })
  it('gives tools that answer in the right scope', async () => {
    const { kit, sync } = await room()
    await sync()
    const tools = kit.app.tools
    const reader = ctxOf(kit, agent(['read'], true), 'zero')
    const all: any = tools.find('profit_brand')!.run(reader, week)
    assert.equal(all.result.net_sales, 606_000)
    assert.match(all.hidden, /left out/)
    const full: any = tools.find('profit_campaigns')!.run(ctxOf(kit, agent(['read', 'profit.read'], true), 'zero'), week)
    assert.match(full.campaigns[0].recommendation, /orders so far|break-even|budget/)
    const open: any = tools.find('profit_unassigned')!.run(reader, week)
    assert.equal(open.orders_in_total, 2)
    assert.throws(() => tools.find('orders_assign_campaign')!.run(reader, { order_id: 'Z-3', campaign_id: 'ca_zero_kopi', reason: 'Dari chat' }), problem(403))
    const writer = ctxOf(kit, agent(['read', 'campaigns.write'], true), 'zero')
    const done: any = tools.find('orders_assign_campaign')!.run(writer, { order_id: 'Z-3', campaign_id: 'ca_zero_kopi', reason: 'Dari chat' })
    assert.equal(done.credit, 'person')
    assert.equal(kit.app.db.get("SELECT user_id FROM audit_log WHERE action='order.credit'")!.user_id, 'us_sari')
  })
  it('writes a file of the campaigns in which every column adds up, and no zero for a fee that nobody knows', async () => {
    const { kit, sync, world } = await room()
    world.spend.push(feedCharge('txn:c', addDays(TODAY, -2), 385_000, { kind: 'campaign_cost', channel: 'other' }))
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    const cells = (kind: string) => profit.exportCsv(ctx, kind, week).text.slice(1).split('\r\n').map((line) => line.split(';'))
    const [head, ...rows] = cells('campaigns')
    const end = rows.findIndex((r) => r[1] === 'ZERO, all channels')
    const at = (name: string) => head.indexOf(name)
    for (const name of ['Sold', 'Refunds', 'Net sales', 'Product cost', 'Packing', 'Ad spend', 'Other campaign costs', 'Contribution', 'Website orders', 'New customers'])
      assert.equal(sum(rows.slice(0, end).map((r) => Number(r[at(name)]))), Number(rows[end][at(name)]), name)
    assert.deepEqual(rows.slice(0, end).map((r) => r[1]), ['Kopi susu tanpa gula', 'Website, without a campaign', 'Shopee', 'Costs without a campaign'])
    assert.deepEqual([rows[end][at('Ad spend')], rows[end][at('Other campaign costs')]], ['50000', '385000'])
    // None of the four orders has a payment fee yet. Shopee has none on purpose.
    assert.deepEqual([rows[end][at('Other costs per order')], rows[end][at('Orders without a known payment fee')], rows[2][at('Other costs per order')]], ['', '4', '0'])
    const [top, ...days] = cells('days')
    assert.equal(days.find((r) => r[0] === addDays(TODAY, -3))![top.indexOf('Other costs per order')], '')
    assert.ok(rows.some((r) => /^The payment fee of 4 orders is not known yet/.test(r[0])))
  })
  it('leaves a trace in the activity when somebody downloads a file', async () => {
    const { kit, sync } = await room()
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    for (const kind of profit.EXPORTS) profit.exportCsv(ctx, kind, week)
    assert.throws(() => profit.exportCsv(ctx, 'salaries', week), problem(404))
    const lines = kit.app.db.all("SELECT brand_id, actor_name, note FROM audit_log WHERE action='profit.exported' ORDER BY id")
    assert.deepEqual(lines.map((l) => [l.brand_id, l.actor_name, l.note]), profit.EXPORTS.map((kind) => ['zero', 'Sari', `${kind} ${week.from} – ${week.to}`]))
  })
  it('writes files that open well and run nothing', () => {
    const text = profit.csv(['A', 'B'], [['=1+1', 1234.5], ['a;b "c"', null], ['-5', -5]])
    assert.equal(text, '\uFEFFA;B\r\n\'=1+1;1234,5\r\n"a;b ""c""";\r\n\'-5;-5\r\n')
  })
})

describe('the demo world', () => {
  it('adds up: orders, daily sales, spend and the result of the company', async () => {
    const { kit, sync } = await room({ from: '', to: '', orders: [], refunds: [], sales: [], spend: [], committed: [], months: [], gaps: [] })
    const campaigns = kit.app.db.all('SELECT code, brand_id AS brand, name, status, starts_on AS startsOn, ends_on AS endsOn FROM campaigns ORDER BY code') as any[]
    const links = kit.app.db.all('SELECT l.code, c.code AS campaign, l.brand_id AS brand, l.dest_kind AS kind, l.platform, l.placement, l.label FROM links l JOIN campaigns c ON c.id=l.campaign_id') as any[]
    const world = makeWorld(NOW, campaigns, links)
    const { kit: other, sync: again } = await room(world)
    await sync(true)
    assert.equal((await again(true)).state, 'ok')
    const span = { from: world.from, to: TODAY }
    const entries = entriesOf(load(other.app.db, span, null))
    const total = add(entries)
    const net = sum(world.months.map((m) => m.revenue))
    assert.equal(total.net_sales, net)
    assert.equal(total.product_cost, sum(world.months.map((m) => m.product_cost)))
    assert.equal(total.ad_spend, sum(world.months.map((m) => m.ads)))
    assert.equal(total.campaign_costs, sum(world.months.map((m) => m.other_marketing)))
    // Every month on its own is the month of Profit and Loss.
    for (const m of world.months) {
      const month = add(entriesOf(load(other.app.db, { from: `${m.month}-01`, to: addDays(`${addMonths(`${m.month}-01`, 1)}`, -1) }, null)))
      assert.deepEqual([month.net_sales, month.product_cost, month.packing, month.ad_spend, month.campaign_costs], [m.revenue, m.product_cost, m.packing, m.ads, m.other_marketing], m.month)
    }
    // What each brand kept, and what belongs to no brand, is the profit of the company before the shared overhead.
    const brands = BRAND_IDS.map((b) => pageOf(other.ctx(b, 'owner'), span).result)
    const nobody = add(entries.filter((e) => e.brand === ''))
    assert.equal(sum(brands.map((b) => b.net_sales)) + nobody.net_sales, total.net_sales)
    const shared = sum(world.months.map((m) => m.payroll + m.operations + m.fees))
    const left = (r: Result) => r.net_sales - (r.product_cost ?? 0) - (r.packing ?? 0) - r.ad_spend - r.campaign_costs
    assert.equal(sum(brands.map(left)) + left(nobody) - shared, sum(world.months.map((m) => m.net_profit)))
  })
})

describe('the break-even calculator', () => {
  it('rounds the orders up, and needs the ROAS at which nothing is left', () => {
    assert.deepEqual(breakEven(150_000, 70_000, 1_000_000, null), { left: 80_000, need: 13, roas: 1.875, result: null })
    assert.equal(breakEven(150_000, 70_000, 1_000_000, 13).result, 40_000)
    assert.equal(breakEven(150_000, 70_000, 1_000_000, 12).result, -40_000)
  })
  it('has no answer when an order costs more than it brings, or when something is not filled in', () => {
    assert.deepEqual(breakEven(50_000, 70_000, 1_000_000, 10), { left: -20_000, need: null, roas: null, result: -1_200_000 })
    assert.deepEqual(breakEven(null, 70_000, 1_000_000, 10), { left: null, need: null, roas: null, result: null })
  })
  it('starts from the website orders of the period, and does not guess a cost that is not known', async () => {
    const { kit, sync, world } = await room()
    await sync()
    const ctx = kit.ctx('zero', 'manager')
    // Four orders: 100.000 + 89.000 + 68.000 + 79.000, of which the last has no product cost.
    assert.deepEqual(averageOrder(pageOf(ctx, week)), { price: 84_000, cost: 26_700, spend: 40_000 })
    world.orders = world.orders.filter((o: any) => o.order_id === 'Z-4')
    await sync()
    assert.equal(averageOrder(pageOf(ctx, { from: TODAY, to: TODAY })).price, null)
  })
})

describe('the words', () => {
  const folder = new URL('../../client/features/profit/', import.meta.url)
  const client = readdirSync(folder).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(new URL(f, folder), 'utf8')).join('\n')
  const server = ['service', 'attention', 'contribution', 'executive', 'sync'].map((f) => readFileSync(new URL(`../../server/modules/profit/${f}.ts`, import.meta.url), 'utf8')).join('\n')
  const TEXT = String.raw`'((?:[^'\\\n]|\\.)+)'`
  const plain = (raw: string) => raw.replace(/\\'/g, "'")
  const missing = (texts: string[]) => [...new Set(texts)].filter((text) => /[a-z]/i.test(text) && !(text in indonesian))
  it('exist in Indonesian for every text of the page', () => {
    const texts = [
      ...[...client.matchAll(new RegExp(String.raw`\bt\(${TEXT}`, 'g'))].map((m) => plain(m[1])),
      ...[...client.matchAll(new RegExp(String.raw`\btn\([^']*?,\s*${TEXT},\s*${TEXT}`, 'g'))].flatMap((m) => [plain(m[1]), plain(m[2])]),
      ...[...client.matchAll(new RegExp(String.raw`(?:\?|:|\[|,)\s*${TEXT}`, 'g'))].map((m) => plain(m[1])).filter((x) => /^[A-Z{“].* .*[.a-z}]$/.test(x)),
    ]
    assert.ok(texts.length > 250, String(texts.length))
    assert.deepEqual(missing(texts), [])
  })
  it('exist in Indonesian for every sentence of the server and of Executive', () => {
    const texts = [...server.matchAll(new RegExp(TEXT, 'g'))].map((m) => plain(m[1])).filter((x) => /^[A-Z{“][^=<>]* [^=<>]*[.}]$/.test(x) && !/\b(SELECT|INSERT|UPDATE|DELETE|WHERE)\b/.test(x))
    assert.ok(texts.length > 45, String(texts.length))
    assert.deepEqual(missing([...texts, ...EXECUTIVE_SAYS]), [])
  })
  it('exist in Indonesian for everything that the real Executive can say', () => {
    // Copied from marketing-feed-bootstrap.php of Executive, with an example for each amount and day.
    const real = [
      'This wallet was never imported. Ads that were paid from it are missing.',
      'Nothing of this wallet was imported for this month. Ads that were paid from it are missing.',
      'No wallet entries from 3 Jul 2026 to 11 Jul 2026. The import of this month may not be complete.',
      'Rp 875.000 was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs.',
      'Rp 875.000 was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs. Other Shopee ads booked in this month: Rp 1.200.000.',
      'Rp 96.500 was paid for affiliates from the wallet and is not booked in Accounting yet, so it is not in the costs.',
      'Rp 96.500 was paid for affiliates from the wallet and is not booked in Accounting yet, so it is not in the costs. Other Shopee marketing booked in this month: Rp 40.000.',
      'TikTok ads that are paid from the shop balance are not imported. They only count when somebody books them in Accounting.',
      'Executive has no complete sales summary for 2026 yet. Open its dashboard once.',
      'The sales in Profit and Loss were last updated on 3 Dec 2026 08:15.',
      'What the payment provider keeps is not recorded for 1 online order, so it is not in the costs of that order.',
      'What the payment provider keeps is not recorded for 412 online orders, so it is not in the costs of those orders.',
      'Sales before 20 May 2026 are totals that were typed in, without orders behind them. Before that day the sales per day do not add up to Profit and Loss.',
      'The sales per day are Rp 412.000 lower than Profit and Loss for this month.',
      'The sales per day are Rp 412.000 higher than Profit and Loss for this month.',
      'The sales per day could not be compared with Profit and Loss just now.',
      'Removed in Accounting.',
      'Not posted in Accounting yet.',
      'This category is no longer an ad or marketing category.',
      'This category is switched off in Profit and Loss.',
      'A deposit is not a cost. The ads count when they are booked.',
      'Accounting already has these costs of the wallet for the month as other entries.',
      'Paid from the wallet, but not booked in Accounting yet.',
      'Money moved to an ad account',
      'Shopee wallet: ads',
      'This month is not over yet.',
      'The sales were last updated on 3 Dec 2026 08:15, before the month was over.',
      ...['Shopee wallet', 'TikTok wallet', 'Tokopedia wallet', 'Profit and Loss', 'Online payments', 'Sales per day'],
    ]
    assert.deepEqual(real.filter((text) => !(executiveWords(text).text in indonesian)), [])
  })
  it('keep the same amounts and names inside', () => {
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join()
    assert.deepEqual(Object.entries(indonesian).filter(([english, other]) => holes(english) !== holes(other) || !other.trim()), [])
  })
  it('recognise a sentence of Executive with its days and amounts', () => {
    assert.deepEqual(executiveWords('Rp 875.000 was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs.'), { text: EXECUTIVE_SAYS[1], vars: { a: 'Rp875.000' } })
    assert.deepEqual(executiveWords('Rp 875.000 was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs. Other Shopee ads booked in this month: Rp 12.000.').vars, { a: 'Rp875.000', b: 'Shopee', c: 'Rp12.000' })
    assert.deepEqual(executiveWords('Something new (that nobody knows).'), { text: 'Something new (that nobody knows).', vars: {} })
    for (const text of EXECUTIVE_SAYS) assert.equal(executiveWords(text.replace('{a}', '1 Jul 2026').replace('{b}', '9 Jul 2026').replace('{c}', 'Rp1')).text, text)
  })
})
