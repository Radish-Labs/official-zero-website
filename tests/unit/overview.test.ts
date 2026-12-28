import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed } from '../../dev/seed/kit.ts'
import { FEW_ORDERS, LITTLE_SPEND } from '../../shared/profit.ts'
import { createCampaign, getCampaign, listCampaigns, setStatus } from '../../server/modules/campaigns/service.ts'
import { addCustom, testFormula } from '../../server/modules/metrics/custom.ts'
import { exportCsv } from '../../server/modules/metrics/export.ts'
import { ask } from '../../server/modules/metrics/question.ts'
import { report, series } from '../../server/modules/metrics/service.ts'
import type { Numbers } from '../../shared/overview.ts'
import { readCsv } from '../../shared/csv.ts'
import type { MetricKey } from '../../shared/metrics.ts'
import { addUp, attentionOf, overview, together } from '../../server/modules/overview/service.ts'
import { createPosts, getPost, sendBackPost } from '../../server/modules/posts/service.ts'
import { campaignProfit, exportCsv as moneyFile, profitDays, profitPage } from '../../server/modules/profit/service.ts'
import { addNumbers } from '../../server/modules/metrics/manual.ts'
import { savePoints } from '../../server/modules/metrics/facade.ts'
import { actorFor } from '../../dev/seed/kit.ts'
import { DAY, HOUR, addDays, at, dayOf } from '../../shared/time.ts'
import { createApp } from '../../server/core/app.ts'
import { loadConfig } from '../../server/core/config.ts'
import { say, todoVars } from '../../server/core/tools.ts'
import { addAccount } from '../../server/modules/accounts/service.ts'
import { planLive } from '../../server/modules/live/service.ts'
import { setUp } from '../../server/modules/people/service.ts'
import { booksOf } from './books.kit.ts'

const home = mkdtempSync(join(tmpdir(), 'zfm-overview-'))
const NOW = Date.UTC(2026, 11, 28, 3)
const kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, APP_ORIGIN: 'http://localhost:1' }, NOW)
test.after(() => (kit.app.db.close?.(), rmSync(home, { recursive: true, force: true })))

const books = booksOf(() => kit)
test.beforeEach(() => books.clear())
const TODAY = dayOf(NOW)
const ago = (days: number) => addDays(TODAY, -days)
const manager = kit.ctx('zero', 'manager')
/** A campaign that began forty days ago. */
const running = (name: string, more: Partial<Parameters<typeof createCampaign>[1]> = {}) => kit.at(NOW - 40 * DAY, () => createCampaign(kit.ctx('zero'), { name, landing: { kind: 'url', url: '/' }, start: true, ...more }).campaign)
/** Where the overview puts a campaign, and what it says there. */
const judged = (id: string, ctx = manager, period?: { from: string; to: string }) => {
  const { worked, lost } = overview(ctx, period)
  const [good, bad] = [worked.campaigns, lost].map((list) => list.find((c) => c.id === id))
  assert.ok(!good || !bad)
  return { list: good ? 'worked' : bad ? 'lost' : '', ...(good ?? bad) }
}
const sellTen = (id: string, net = 100_000) => {
  for (let i = 0; i < 10; i++) books.sold(ago(i + 1), net, { campaign: id })
}

test('a campaign with a loss is called a loss, also when a cost is still missing', () => {
  books.executive(ago(39))
  const c = running('Rugi')
  sellTen(c.id)
  books.sold(ago(3), 50_000, { campaign: c.id, costKnown: false })
  books.spent(ago(5), 600_000, c.id)
  books.spent(ago(5), 100_000, c.id, 'zero', { kind: 'campaign_cost' })
  const found = judged(c.id)
  // 1.050.000 of sales leave 550.000 after the products and 450.000 after the creator, so it takes 2,33 rupiah of sales for each rupiah of ads.
  assert.deepEqual([found.list, found.values?.contribution], ['lost', -150_000])
  assert.deepEqual(found.advice, { tone: 'red', text: 'Stop or change: loses {loss}. Break-even needs ROAS {need}, it has {roas}.', vars: { loss: 'Rp150 rb', need: '2,33×', roas: '1,75×' } })
})

test('what a campaign costs is unknown until somebody assigns a cost, and zero nowhere', () => {
  books.executive(ago(79))
  books.sold(ago(60), 10_000)
  const c = running('Belum ada biaya', { targetRoas: 3 })
  sellTen(c.id)
  books.spent(ago(5), 300_000)
  const period = { from: ago(27), to: TODAY }
  const costs: MetricKey[] = ['ad_spend', 'campaign_costs', 'roas', 'cost_per_order', 'cac']
  const own = addCustom(manager, { name: 'Penjualan per iklan', formula: 'net_sales / ad_spend', unit: 'times' })
  const use = (name: string, input: object = {}) => JSON.parse(JSON.stringify(kit.app.tools.find(name)!.run(manager, { ...period, ...input } as never)))
  const mine = (list: { id?: string; key?: string }[]): any => list.find((one) => (one.id ?? one.key) === c.id)
  const values = (cells: Record<string, { value: number | null }>) => Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, cell.value]))
  const filter = { ...period, campaign: c.id }
  /** Every place that tells the numbers of one campaign. */
  const told = (): Record<string, Record<string, number | null>> => ({
    'its page': getCampaign(manager, c.id, period).values,
    'the list': listCampaigns(manager, period).items.find((one) => one.id === c.id)!.values!,
    'the page Profit': mine(profitPage(manager, period).campaigns).result,
    'its sheet on Profit': campaignProfit(manager, c.id, period).campaign!.result as any,
    'the filter in Analytics': values(report(manager, filter).totals),
    'Analytics by campaign': values(mine(ask(manager, { ...period, by: 'campaign', measures: ['net_sales', ...costs] }).rows).values),
    'a question about it': values(ask(manager, { ...filter, measures: ['net_sales', ...costs] }).rows[0].values),
    'campaigns_get': use('campaigns_get', { campaign: c.code }).confirmed_results,
    'campaigns_list': mine(use('campaigns_list').items).values,
    'profit_campaigns': mine(use('profit_campaigns').campaigns).result,
    'analytics_question': values(mine(use('analytics_question', { by: 'campaign', measures: ['net_sales', ...costs] }).rows).values),
  })
  for (const [where, found] of Object.entries(told())) for (const key of costs) assert.equal(found[key] === undefined ? 'missing' : found[key], null, `${key} on ${where}`)
  // What is certain is still said: what it sold, and what is left of that after the costs that are known.
  for (const where of ['its page', 'the list', 'the page Profit', 'its sheet on Profit', 'the filter in Analytics'] as const) assert.deepEqual([told()[where].net_sales, told()[where].contribution], [1_000_000, 500_000], where)
  // Neither a day, nor a formula, nor a file makes a zero of it.
  assert.deepEqual([...new Set(series(manager, filter, 'ad_spend').together!.values)], [null])
  assert.deepEqual([...new Set(profitDays(manager, filter).map((d) => d.result.ad_spend))], [null])
  assert.equal(report(manager, filter).totals[own.id].value, null)
  assert.match(ask(manager, { ...filter, measures: ['ad_spend'] }).rows[0].values.ad_spend.about!, /until somebody assigns/)
  const row = (csv: string, first: string) => readCsv(csv).find((r) => r[0] === first)!
  const spend = row(exportCsv(manager, filter, 'overview', 'en').csv, 'Ad spend')
  assert.deepEqual([spend[2], spend[8]], ['', 'What a campaign costs is unknown until somebody assigns a cost to it in Executive.'])
  const [head, line] = ['Code', c.code].map((first) => row(moneyFile(manager, 'campaigns', period).text, first))
  assert.deepEqual(['Net sales', 'Ad spend', 'Other campaign costs', 'ROAS', 'Cost per order'].map((name) => line[head.indexOf(name)]), ['1000000', '', '', '', ''])

  // Nothing is praised either, whoever asks and whether it still runs or not.
  const creator = kit.ctx('zero', 'creator')
  const advice = (ctx = manager) => [getCampaign(ctx, c.id, period).advice, mine(profitPage(ctx, period).campaigns).advice, campaignProfit(ctx, c.id, period).campaign!.advice].map((a) => a && [a.tone, a.text])
  const open = ['', 'Sells {sold}. No cost has been booked for it yet.']
  for (const ctx of [manager, creator]) assert.deepEqual([judged(c.id, ctx).list, advice(ctx)], ['', [open, open, open]])
  assert.equal(use('campaigns_get', { campaign: c.code }).recommendation, 'Sells Rp1 jt. No cost has been booked for it yet.')
  // A charge that waits for somebody in Executive, a void one, one that Executive does not count and a bill that nobody paid are no cost.
  for (const [state, kind] of [['pending', 'ads'], ['pending', 'campaign_cost'], ['void', 'ads'], ['posted', 'deposit']]) books.spent(ago(5), 400_000, c.id, 'zero', { state, kind })
  books.spent(ago(5), 400_000, c.id)
  kit.app.db.run("UPDATE ex_spend SET counted=0 WHERE state='posted' AND id IN (SELECT spend_id FROM ex_allocations)")
  books.bill(ago(-3), 400_000, c.code)
  for (const [where, found] of Object.entries(told())) for (const key of costs) assert.equal(found[key], null, `${key} on ${where}, while its costs wait`)
  for (const ctx of [manager, creator]) assert.deepEqual([judged(c.id, ctx).list, advice(ctx)], ['', [open, open, open]])
  setStatus(kit.ctx('zero', 'approver'), c.id, { version: getCampaign(manager, c.id).campaign.version, status: 'ended' })
  for (const ctx of [manager, creator]) assert.deepEqual([judged(c.id, ctx).list, advice(ctx)], ['', [open, open, open]], 'also when it has ended')

  // With its first cost everything is what it usually is, also the days, and what is not ads is zero from then on.
  books.spent(ago(5), 200_000, c.id)
  for (const [where, found] of Object.entries(told())) assert.deepEqual([found.ad_spend, found.roas, found.cost_per_order], [200_000, 5, 20_000], where)
  assert.deepEqual([judged(c.id).list, judged(c.id).advice!.text], ['worked', 'Ended with {kept} left. Worth repeating.'])
  assert.deepEqual([...new Set(series(manager, filter, 'ad_spend').together!.values)].sort(), [0, 200_000])
  assert.equal(report(manager, filter).totals[own.id].value, 5)
})

test('one kind of costs is enough for what a campaign cost, and the other one says that it is missing', () => {
  books.executive(ago(79))
  books.sold(ago(60), 10_000)
  const [ads, creator] = [running('Hanya iklan'), running('Hanya kreator')]
  for (const c of [ads, creator]) sellTen(c.id)
  books.spent(ago(5), 400_000, ads.id)
  books.spent(ago(5), 300_000, creator.id, 'zero', { kind: 'campaign_cost', channel: 'creator' })
  const period = { from: ago(27), to: TODAY }
  const formula = '( ad_spend + campaign_costs ) / orders'
  const [both, lone] = [addCustom(manager, { name: 'Semua biaya per pesanan', formula, unit: 'idr' }), addCustom(manager, { name: 'Kreator per pesanan', formula: 'campaign_costs / orders', unit: 'idr' })]
  const { rows } = ask(manager, { ...period, by: 'campaign', measures: ['cost_per_order', both.id, lone.id, 'ad_spend', 'campaign_costs'] })
  for (const [c, each, single] of [[ads, 40_000, null], [creator, 30_000, 30_000]] as const) {
    const filter = { ...period, campaign: c.id }
    const { totals } = report(manager, filter)
    assert.deepEqual([totals.cost_per_order.value, totals[both.id].value, totals[lone.id].value], [each, each, single], c.name)
    const told = rows.find((row) => row.key === c.id)!.values
    assert.deepEqual([told.cost_per_order.value, told[both.id].value, told[lone.id].value], [each, each, single], c.name)
    assert.equal(testFormula(manager, { ...filter, formula, unit: 'idr' }).value, each)
    // The day of the cost has a value in the chart too, and nobody reads that no cost was assigned at all.
    assert.ok(series(manager, filter, both.id).together!.values.some((v) => v !== null))
    const [here, there] = c === ads ? ['ad_spend', 'campaign_costs'] : ['campaign_costs', 'ad_spend']
    const why = c === ads ? 'Besides ads, no cost is assigned to this campaign in Executive yet.' : 'No ad spend is assigned to this campaign in Executive yet.'
    assert.deepEqual([told[here].value !== null, told[there].value, told[there].about, totals[there as MetricKey].unassigned], [true, null, why, why], c.name)
  }
})

test('a cost of another period makes the ads of this one zero, and that is known', () => {
  books.executive(ago(79))
  books.sold(ago(60), 10_000)
  const c = running('Iklan bulan lalu')
  sellTen(c.id)
  books.spent(ago(35), 200_000, c.id)
  const period = { from: ago(27), to: TODAY }
  const result = campaignProfit(manager, c.id, period).campaign!
  assert.deepEqual([result.result.ad_spend, result.result.roas, result.compared!.before.ad_spend], [0, null, 200_000])
  assert.deepEqual([getCampaign(manager, c.id, period).values.ad_spend, report(manager, { ...period, campaign: c.id }).totals.ad_spend.value], [0, 0])
  // Nothing was spent, so an order has no cost here. It did not cost zero, and every page says the same.
  const cells = report(manager, { ...period, campaign: c.id }).totals
  const card = listCampaigns(manager, period).items.find((one) => one.id === c.id)!.values!
  for (const found of [getCampaign(manager, c.id, period).values, card, result.result, { cost_per_order: cells.cost_per_order.value, cac: cells.cac.value }]) assert.deepEqual([found.cost_per_order, found.cac], [null, null])
  assert.deepEqual([result.advice!.text, judged(c.id).list], ['Earns {kept} without any spend.', 'worked'])
})

test('a gain is not promised while a cost is missing', () => {
  books.executive(ago(39))
  const c = running('Mungkin untung')
  sellTen(c.id)
  books.spent(ago(5), 200_000, c.id)
  assert.equal(judged(c.id).list, 'worked')
  for (const day of [2, 3, 4]) books.sold(ago(day), 100_000, { campaign: c.id, costKnown: false })
  assert.equal(judged(c.id).list, '')
})

test('a few orders and a little money say nothing yet', () => {
  books.executive(ago(39))
  const [few, little, much, nothing] = ['Baru mulai', 'Biaya kecil', 'Biaya besar', 'Belum ada apa-apa'].map((name) => running(name))
  for (let i = 1; i < FEW_ORDERS; i++) books.sold(ago(i), 80_000, { campaign: few.id })
  books.spent(ago(3), 500_000, few.id)
  books.spent(ago(3), LITTLE_SPEND - 1, little.id)
  books.spent(ago(3), LITTLE_SPEND, much.id)
  assert.deepEqual([few, little, much, nothing].map((c) => judged(c.id).list), ['', '', 'lost', ''])
})

test('without the profit permission only the goal that the team set decides', () => {
  books.executive(ago(39))
  const [reached, below, open] = ([['Capai target', 1.5], ['Di bawah target', 3], ['Tanpa target', null]] as const).map(([name, targetRoas]) => running(name, { targetRoas }))
  for (const c of [reached, below, open]) {
    sellTen(c.id)
    books.spent(ago(5), 550_000, c.id)
  }
  const creator = kit.ctx('zero', 'creator')
  assert.deepEqual([reached, below, open].map((c) => judged(c.id).list), ['lost', 'lost', 'lost'], 'each of them loses 50.000')
  assert.deepEqual([reached, below, open].map((c) => judged(c.id, creator).list), ['worked', 'lost', ''])
  assert.deepEqual(judged(below.id, creator).advice, { tone: 'red', text: 'Below its goal: ROAS {roas}, the goal is {need}. Change it or stop it.', vars: { roas: '1,82×', need: '3×' } })
  assert.doesNotMatch(JSON.stringify([overview(creator), together(kit.app, creator.actor)]), /"(contribution|margin|product_cost|packing|variable_costs)"/, 'no margin leaves the server')
})

test('a campaign that keeps money is never called below its goal to somebody who may not see the profit', () => {
  books.executive(ago(39))
  const both = [running('Harbolnas', { targetRoas: 4 }), running('Harbolnas lalu', { targetRoas: 4 })]
  for (const c of both) {
    sellTen(c.id)
    books.spent(ago(5), 287_000, c.id)
  }
  const over = both[1]
  setStatus(kit.ctx('zero', 'approver'), over.id, { version: over.version, status: 'ended' })
  const creator = kit.ctx('zero', 'creator')
  // ROAS 3,48 is below the goal of 4, and 213.000 are left all the same.
  assert.deepEqual(both.map((c) => [judged(c.id).list, judged(c.id).values?.contribution]), [['worked', 213_000], ['worked', 213_000]])
  assert.deepEqual(both.map((c) => judged(c.id, creator).list), ['', ''])
  const { items } = listCampaigns(creator, {})
  assert.deepEqual(both.map((c) => items.find((one) => one.id === c.id)!.advice), [null, null], 'the list of campaigns says nothing either')
  assert.deepEqual(profitPage(creator, {}).campaigns.filter((c) => both.some((one) => one.id === c.id)).map((c) => c.advice), [null, null])
  assert.doesNotMatch(JSON.stringify([overview(creator), items, profitPage(creator, {})]), /213000|"(contribution|margin|product_cost|variable_costs)"/, 'and nothing tells how much it keeps')
})

test('the overview says about every campaign what Profit says, for the same days', () => {
  books.executive(ago(39))
  // The creator and the ads together make the difference: with a wrong break-even this one would have room for more budget.
  const close = running('Pas-pasan')
  sellTen(close.id)
  books.spent(ago(5), 200_000, close.id, 'zero', { kind: 'campaign_cost' })
  books.spent(ago(5), 280_000, close.id)
  const good = running('Bagus')
  sellTen(good.id)
  books.spent(ago(5), 100_000, good.id)
  const period = { from: ago(27), to: TODAY }
  assert.deepEqual([judged(close.id).list, judged(good.id).list], ['', 'worked'])
  const { worked, lost } = overview(manager, period)
  for (const c of profitPage(manager, period).campaigns) {
    const mine = [...worked.campaigns, ...lost].find((x) => x.id === c.id)
    assert.equal(mine?.advice.tone ?? 'amber', c.advice!.tone)
    if (mine) assert.deepEqual([mine.advice.text, mine.values.contribution], [c.advice!.text, c.result.contribution])
  }
})

test('nobody is told to stop a campaign that is over or whose sales cannot be seen', () => {
  books.executive(ago(39))
  books.sold(ago(30), 100_000)
  const [over, shopee] = [running('Sudah selesai', { targetRoas: 2 }), running('Iklan di Shopee', { targetRoas: 2 })]
  setStatus(kit.ctx('zero', 'approver'), over.id, { version: over.version, status: 'ended' })
  books.spent(ago(4), 900_000, over.id)
  books.spent(ago(4), 900_000, shopee.id, 'zero', { channel: 'shopee' })
  for (const ctx of [manager, kit.ctx('zero', 'creator')]) {
    assert.deepEqual([judged(over.id, ctx).list, judged(over.id, ctx).advice?.text], ['lost', 'Ended without an order. It cost {spent}.'])
    assert.equal(judged(shopee.id, ctx).list, '')
  }
})

test('nothing is judged and nothing is compared with days that nobody read', () => {
  const c = running('Setengah terbaca')
  books.executive(ago(39), { orders: NOW - 5 * DAY })
  books.sold(ago(20), 100_000, { campaign: c.id })
  for (const day of [1, 2, 3, 4]) books.spent(ago(day), 500_000, c.id)
  const o = overview(manager)
  assert.deepEqual([o.lost, o.money.until, o.numbers.net_sales!.value, o.numbers.ad_spend!.value], [[], ago(6), 100_000, 0])
  assert.ok(o.money.notes.some((n) => n.text === 'Website orders are only known until {day}. The days after it are left out.'))
  // The four weeks before begin before the first day that was read: a change since those would be made up.
  assert.equal(o.numbers.net_sales!.fair, null)
  const long = overview(manager, { from: ago(60), to: ago(45) })
  assert.deepEqual([long.numbers.orders!.value, long.numbers.net_sales!.value, long.numbers.visits!.value], [null, null, null], 'unknown and not zero')
  assert.deepEqual(long.days.map((d) => d.values.net_sales ?? null), long.days.map(() => null))
})

test('every number and its change is the one of Analytics and Profit', () => {
  books.executive(ago(80))
  for (let day = 0; day < 60; day++) {
    books.sold(ago(day), 100_000 + day * 1000)
    if (day % 3 === 0) books.spent(ago(day), 40_000)
    books.visits(ago(day), '', 20 + day)
  }
  const period = { from: ago(27), to: TODAY }
  const { numbers } = overview(manager, period)
  const { totals } = report(manager, period)
  const brand = together(kit.app, manager.actor, period).brands.find((b) => b.id === 'zero')!
  for (const key of ['net_sales', 'contribution', 'ad_spend', 'roas', 'orders', 'visits', 'growth', 'views'] as const) assert.deepEqual([numbers[key], brand.numbers[key]], [totals[key], totals[key]], key)
  const { compared } = profitPage(manager, period)
  // Today is not over, so it is in the number but not in its change.
  assert.deepEqual(numbers.net_sales!.fair, { now: compared!.now.net_sales, before: compared!.before.net_sales, days: 27, all: false })
  assert.equal(numbers.net_sales!.value! - numbers.net_sales!.fair!.now, 100_000)
})

test('what is missing in the money is said on every page, and an assistant hears it too', () => {
  books.executive(ago(39))
  const c = running('Dengan catatan', { targetRoas: 3 })
  sellTen(c.id)
  books.sold(ago(2), 40_000, { costKnown: false })
  books.spent(ago(5), 700_000, c.id)
  books.spent(ago(4), 90_000, null, 'zero', { state: 'pending' })
  const ask = (ctx = manager) => JSON.parse(JSON.stringify(kit.app.tools.find('overview_get')!.run(ctx, {})))
  const heard = ask()
  const why = ['Product cost is missing for one sold product (Rp40 rb). The real result is lower.', 'One charge (Rp90 rb) waits for approval in Executive and is not counted yet.']
  assert.deepEqual([heard.money.complete, why.filter((text) => !heard.money.to_know.includes(text))], [false, []])
  for (const { complete, notes } of [overview(manager).money, together(kit.app, manager.actor).brands[0].money]) assert.deepEqual([complete, notes.length], [false, heard.money.to_know.length])
  // Unknown is said as unknown, and never as a zero.
  assert.ok(heard.not_reported.includes('Visits'))
  assert.equal(heard.numbers.some((n: { value: number | null }) => n.value === null), false)
  assert.deepEqual(heard.lost_money.map((l: { recommendation: string }) => l.recommendation), ['Stop or change: loses Rp200 rb. Break-even needs ROAS 2×, it has 1,43×.'])
  // Without the profit permission nobody can say that it lost money, only that it missed its goal.
  const creator = ask(kit.ctx('zero', 'creator'))
  assert.deepEqual([creator.lost_money, creator.below_goal.map((l: { recommendation: string }) => l.recommendation)], [undefined, ['Below its goal: ROAS 1,43×, the goal is 3×. Change it or stop it.']])
  assert.doesNotMatch(JSON.stringify(creator), /[Pp]roduct cost|contribution|break-even/i)
})

test('all brands together count an order once, and hold what belongs to no brand', () => {
  books.executive(ago(39))
  books.sold(ago(3), { zero: 100_000, zfit: 50_000 })
  books.sold(ago(3), 70_000, { brand: 'jenang-gemi' })
  books.sold(ago(2), { zfit: 30_000, '': 10_000 })
  books.spent(ago(2), 25_000, null, '', { kind: 'campaign_cost' })
  books.spent(ago(2), 20_000)
  const all = together(kit.app, actorFor('zero', 'owner'))
  assert.deepEqual(all.brands.map((b) => [b.id, b.numbers.orders!.value]), [['zero', 1], ['jenang-gemi', 1], ['zfit', 2]])
  assert.deepEqual([all.all.orders, all.all.new_customers, all.nobody!.orders], [3, 3, 1])
  for (const key of ['net_sales', 'ad_spend', 'campaign_costs', 'contribution'] as const) assert.equal(all.brands.reduce((sum, b) => sum + b.numbers[key]!.value!, all.nobody![key]!), all.all[key], key)
  assert.deepEqual([all.all.net_sales, all.all.campaign_costs, all.all.roas], [260_000, 25_000, 13])
  // Somebody who sees two brands gets these two, with the order that has both of them counted once.
  const two = together(kit.app, actorFor('zero', 'manager'))
  assert.deepEqual([two.all.orders, two.all.net_sales, two.all.campaign_costs, two.nobody], [2, 180_000, 0, null])
})

test('the row Contribution adds up, also when a product without a brand has no cost yet', () => {
  books.executive(ago(39))
  books.sold(ago(3), { zero: 100_000, zfit: 50_000 })
  books.sold(ago(3), 70_000, { brand: 'jenang-gemi' })
  books.sold(ago(2), { '': 246_000 }, { costKnown: false })
  books.spent(ago(2), 600_000, null, '', { kind: 'campaign_cost' })
  const all = together(kit.app, actorFor('zero', 'owner'))
  // Its product cost stays unknown, and what is certain about it is in the row.
  assert.equal(all.nobody!.product_cost, null)
  assert.ok(all.nobody!.contribution! < 0)
  assert.equal(all.brands.reduce((sum, b) => sum + b.numbers.contribution!.value!, all.nobody!.contribution!), all.all.contribution)
  // A brand that does not know its own result has none, and then nobody can add the four up.
  books.clear()
  books.executive(ago(39))
  books.sold(ago(3), 100_000)
  books.sold(ago(3), 70_000, { brand: 'jenang-gemi', costKnown: false })
  books.sold(ago(3), 50_000, { brand: 'zfit' })
  const part = together(kit.app, actorFor('zero', 'owner'))
  assert.equal(part.brands.find((b) => b.id === 'jenang-gemi')!.numbers.contribution!.value, null)
  assert.deepEqual([part.all.contribution, part.all.margin, part.all.net_sales], [null, null, 220_000])
})

test('ads that cost more than they sell are a loss for everybody, without an amount', () => {
  books.executive(ago(39))
  const [lost, early, over] = [running('Iklan mahal', { targetRoas: 3 }), running('Baru mulai'), running('Sudah berakhir mahal')]
  for (const c of [lost, over]) {
    sellTen(c.id)
    books.spent(ago(5), 1_250_000, c.id)
  }
  books.sold(ago(3), 40_000, { campaign: early.id })
  books.spent(ago(3), 50_000, early.id)
  setStatus(kit.ctx('zero', 'approver'), over.id, { version: over.version, status: 'ended' })
  const creator = kit.ctx('zero', 'creator')
  assert.deepEqual(judged(lost.id, creator).advice, { tone: 'red', text: 'The ads cost more than they sell: ROAS {roas}. Change it or stop it.', vars: { roas: '0,8×' } })
  assert.match(judged(over.id, creator).advice!.text, /^Ended with ROAS \{roas\}, so the ads cost more than they sold/)
  assert.equal(judged(early.id, creator).list, '')
  // The page of the campaign and the list say the same, and an assistant hears it as a sentence.
  const period = { from: ago(27), to: TODAY }
  assert.deepEqual([getCampaign(creator, lost.id, period).advice, listCampaigns(creator, period).items.find((c) => c.id === lost.id)!.advice], [judged(lost.id, creator).advice, judged(lost.id, creator).advice])
  const heard = kit.app.tools.find('campaigns_get')!.run(creator, { campaign: lost.code, ...period }) as { recommendation?: string }
  assert.equal(heard.recommendation, 'The ads cost more than they sell: ROAS 0,8×. Change it or stop it.')
})

test('people are never added up, and unknown stays unknown', () => {
  assert.deepEqual(addUp([{ views: 10, reach: 8, likes: null }, { views: 5, reach: 7 }]), { views: 15 })
  assert.deepEqual(addUp([]), {})
  assert.deepEqual(addUp([{ views: 10, visits: 3 }, { visits: 4 }]), { visits: 7 }, 'a total without one of the brands would look like a smaller result')
})

test('the to-do list follows what the person may do', async () => {
  const creator = kit.ctx('zero')
  const tomorrow = at(addDays(dayOf(NOW), 1), '19:00')
  const { ids } = createPosts(creator, { posts: [{ accountId: kit.account('zero', 'instagram'), format: 'feed', title: 'Kopi susu', caption: 'Kopi susu tanpa gula.', media: [{ assetId: kit.asset('zero', 'zero-coffee'), alt: 'Kopi' }], scheduledAt: tomorrow }], submit: true } as any) as any
  const forApprover = attentionOf(kit.ctx('zero', 'approver'))
  const review = forApprover.find((x) => x.key === 'posts.review')
  assert.equal(review?.to, `/review/${ids[0]}?from=overview&board=review`)
  assert.equal(attentionOf(creator).some((x) => x.key === 'posts.review'), false, 'a writer cannot approve')
  const gap = attentionOf(creator).find((x) => x.key === 'posts.gap')
  assert.equal(gap?.vars?.n, 6)
  const post = getPost(kit.ctx('zero', 'approver'), ids[0])
  sendBackPost(kit.ctx('zero', 'approver'), ids[0], { version: post.version, note: 'Ganti foto pertama.' } as any)
  // What came back is the first thing that the writer reads, and it is urgent once it is due within a day.
  const back = attentionOf(creator)[0]
  assert.deepEqual([back.key, back.level, back.at, back.to], ['posts.sent_back', 'amber', tomorrow, `/review/${ids[0]}?from=overview&board=sent_back`])
  assert.equal(kit.at(NOW + 12 * HOUR, () => attentionOf(kit.ctx('zero'))[0]).level, 'red')
  assert.equal(attentionOf(kit.ctx('jenang-gemi')).some((x) => x.key === 'posts.sent_back'), false, 'another brand sees nothing of it')
})

test('a day with a live or a draft is not an empty day, and a day travels as it is', () => {
  const creator = kit.ctx('zero')
  const gap = () => attentionOf(creator).find((x) => x.key === 'posts.gap')
  const day = (n: number) => addDays(dayOf(NOW), n)
  assert.deepEqual([gap()!.vars, gap()!.day], [{ n: 6 }, day(0)])
  planLive(creator, { accountId: kit.account('zero', 'tiktok'), title: 'Live malam', startsAt: at(day(2), '20:00'), minutes: 60 })
  for (const n of [0, 3, 4, 5]) createPosts(creator, { posts: [{ accountId: kit.account('zero', 'instagram'), format: 'feed', title: 'Draf', caption: '', media: [], scheduledAt: at(day(n), '19:00') }], submit: false } as any)
  assert.deepEqual([gap()!.title, gap()!.day], ['Nothing is planned on {day}', day(6)])
  // The page and the assistant write the day and the moment themselves, each in the language of its reader.
  assert.equal(say(gap()!.title, todoVars(gap()!)), `Nothing is planned on ${day(6)}`)
  const soon = kit.at(at(day(1), '21:00'), () => attentionOf(kit.ctx('zero')).find((x) => x.key.startsWith('live-soon')))!
  assert.equal(say(soon.title, todoVars(soon)), `“Live malam” starts ${day(2)}T20:00 and is not ready`)
})

test('a new dashboard starts with the first steps, in order, until each of them is done', async () => {
  const fresh = mkdtempSync(join(tmpdir(), 'zfm-first-'))
  const app = createApp(loadConfig({ APP_MODE: 'test', APP_HOME: fresh, SETUP_CODE: 'mulai-dari-nol' }), () => NOW)
  try {
    const id = await setUp(app, '127.0.0.1', { code: 'mulai-dari-nol', login: 'pemilik', name: 'Pemilik', password: 'kopi-tanpa-gula-9' })
    const owner = app.ctx({ type: 'user', id, name: 'Pemilik', owner: true, memberships: {}, sessionId: 'test' }, 'zero')
    const keys = () => attentionOf(owner).map((x) => x.key)
    assert.deepEqual(keys(), ['start.accounts', 'start.buffer', 'start.team', 'start.agents', 'start.post'])
    const account = addAccount(owner, { platform: 'instagram', handle: 'zerofoods' })
    assert.deepEqual(keys(), ['start.buffer', 'start.team', 'start.agents', 'start.post'])
    const { ids } = createPosts(owner, { posts: [{ accountId: account.id, format: 'feed', title: 'Halo', caption: 'Halo', media: [] }], submit: false } as any) as any
    assert.deepEqual(keys().filter((key) => key.startsWith('start.')), ['start.buffer', 'start.team', 'start.agents'])
    // Whoever only writes sees only what a writer can do, and with the first live post the way in is over.
    app.db.run("UPDATE posts SET delivery='live', live_at=? WHERE id=?", NOW, ids[0])
    assert.deepEqual(keys().filter((key) => key.startsWith('start.')), [])
  } finally {
    app.db.close?.()
    rmSync(fresh, { recursive: true, force: true })
  }
})

test('a time that has passed is no plan for the next 24 hours', () => {
  const put = (title: string, day: number, clock: string) =>
    (createPosts(kit.ctx('zfit'), { posts: [{ accountId: kit.account('zfit', 'instagram'), format: 'feed', title, caption: 'Latihan pagi.', media: [{ assetId: kit.asset('zfit', 'zfit-fiber-1'), alt: 'Latihan' }], scheduledAt: at(addDays(dayOf(NOW), day), clock) }], submit: true } as any) as any).ids[0]
  const said = (now: number) => {
    const approver = { ...kit.ctx('zfit', 'approver'), now }
    const { title, vars, note, level } = attentionOf(approver).find((x) => x.key === 'posts.review')!
    return [title, vars!.n, vars!.late, note, level]
  }
  put('Satu', 1, '09:00')
  const first = at(addDays(dayOf(NOW), 1), '08:00')
  assert.deepEqual(said(first), ['1 post to review', 1, 0, 'At least one is planned for the next 24 hours.', 'amber'])
  assert.deepEqual(said(first + 2 * 3600_000), ['1 post to review', 1, 1, 'Its planned time has passed.', 'amber'])
  put('Dua', 1, '10:00')
  put('Tiga', 1, '20:00')
  assert.deepEqual(said(first + 1.5 * 3600_000), ['{n} posts to review', 3, 1, 'The planned time of one of them has passed.', 'amber'])
  assert.deepEqual(said(first + 6 * 3600_000), ['{n} posts to review', 3, 2, 'The planned time of {late} of them has passed.', 'amber'])
})

test('one check that breaks does not hide the others', () => {
  kit.app.attention.unshift(() => {
    throw new Error('broken on purpose')
  })
  const log = kit.app.log
  const said: string[] = []
  kit.app.log = ((_level: string, message: string) => said.push(message)) as any
  try {
    assert.ok(attentionOf(kit.ctx('zero')).length > 0)
    assert.equal(said.length, 1)
  } finally {
    kit.app.log = log
    kit.app.attention.shift()
  }
})

test('the overview of a brand and the page of all brands stay inside the rights of the person', () => {
  const o = overview(kit.ctx('zero', 'creator'), { from: '2026-12-01', to: '2026-12-28' })
  // The same rule as in Analytics and Profit: 28 days are compared with the four weeks before, a month that is still running with the same days of the month before.
  assert.deepEqual(o.before, { from: '2026-11-03', to: '2026-11-30' })
  assert.deepEqual(overview(kit.ctx('zero'), { from: '2026-12-01', to: '2026-12-20' }).before, { from: '2026-11-01', to: '2026-11-20' })
  assert.deepEqual(overview(kit.ctx('zero'), { from: '2026-12-10', to: '2026-12-16' }).before, { from: '2026-12-03', to: '2026-12-09' })
  assert.equal(o.week.length, 7)
  assert.equal(o.numbers.contribution, undefined)
  const all = together(kit.app, actorFor('zero', 'manager'))
  assert.deepEqual(all.brands.map((b) => b.id), ['zero', 'zfit'])
  assert.throws(() => overview(kit.app.ctx(actorFor('zero', 'creator'), 'jenang-gemi')))
  assert.throws(() => overview(kit.ctx('zero'), { from: '2026-12-28', to: '2026-12-01' }), /first day comes after the last/)
  assert.throws(() => overview(kit.ctx('zero'), { from: '2025-11-01', to: '2026-12-28' }), /shorter period/)
})

test('a question about the same days means the same days on every page and in every tool', () => {
  books.executive(ago(80))
  const c = running('Untuk semua alat')
  const use = (name: string, input: object) => JSON.parse(JSON.stringify(kit.app.tools.find(name)!.run(kit.ctx('zero', 'claude'), input as never)))
  const periods: [string, (input: { from?: string; to?: string }) => { from: string; to: string }][] = [
    ['overview', (input) => overview(manager, input)],
    ['together', (input) => together(kit.app, manager.actor, input)],
    ...['overview_get', 'overview_all_brands', 'profit_brand', 'profit_campaigns', 'analytics_overview', 'analytics_question'].map((name) => [name, (input: object) => use(name, name === 'analytics_question' ? { ...input, measures: ['orders'] } : input).period] as [string, any]),
    ['campaigns_list', (input) => use('campaigns_list', input).span],
    ['campaigns_get', (input) => use('campaigns_get', { campaign: c.id, ...input }).period],
  ]
  for (const [name, ask] of periods) {
    const days = ({ from, to }: { from: string; to: string }) => [from, to]
    assert.deepEqual(days(ask({ from: '2026-12-01', to: '2026-12-31' })), ['2026-12-01', '2026-12-28'], `${name}: days that are still to come are not in it`)
    assert.throws(() => ask({ from: '2027-01-01', to: '2027-01-31' }), /has not started yet/, name)
    assert.throws(() => ask({ from: '2026-12-10', to: '2026-12-01' }), /first day comes after the last/, name)
  }
})

test('numbers that somebody typed are marked on the overview, on the page of all brands and at the campaign', () => {
  const ctx = kit.ctx('zero', 'manager')
  const accountId = kit.account('zero', 'tiktok')
  const span = { from: '2026-12-01', to: '2026-12-28' }
  const marked = ({ numbers }: { numbers: Numbers }) => Object.entries(numbers).filter(([, cell]) => cell.typed?.length).map(([key]) => key)
  const seen = () => [marked(overview(ctx, span)), together(kit.app, ctx.actor, span).brands.map(marked)]
  savePoints(ctx, 'tiktok', [{ subject: 'account', subjectId: accountId, accountId, metric: 'follows', kind: 'day', day: '2026-12-20', value: 4 }])
  assert.deepEqual(seen(), [[], [[], []]])
  addNumbers(ctx, { accountId, day: '2026-12-20', values: { views: 9000 } })
  assert.deepEqual(seen(), [['views'], [['views'], []]])
  const campaignId = createCampaign(ctx, { name: 'Kopi susu' }).campaign.id
  const { ids } = createPosts(ctx, { posts: [{ accountId, format: 'video', title: 'Resep', caption: 'Resep.', media: [] }], campaignId } as any) as any
  kit.app.db.run("UPDATE posts SET status='approved', delivery='live', live_at=? WHERE id=?", at('2026-12-21'), ids[0])
  assert.deepEqual(getCampaign(ctx, campaignId).estimates.typed, [])
  addNumbers(ctx, { postId: ids[0], day: '2026-12-22', values: { views: 800 } })
  const { posts, typed } = getCampaign(ctx, campaignId).estimates
  assert.deepEqual([posts.views, typed], [800, ['views']])
})
