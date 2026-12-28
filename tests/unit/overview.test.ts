import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed } from '../../dev/seed/kit.ts'
import { FEW_ORDERS, LITTLE_SPEND } from '../../shared/profit.ts'
import { createCampaign, getCampaign, setStatus } from '../../server/modules/campaigns/service.ts'
import { report } from '../../server/modules/metrics/service.ts'
import type { Numbers } from '../../shared/overview.ts'
import { addUp, attentionOf, overview, together } from '../../server/modules/overview/service.ts'
import { createPosts, getPost, sendBackPost } from '../../server/modules/posts/service.ts'
import { profitPage } from '../../server/modules/profit/service.ts'
import { addNumbers } from '../../server/modules/metrics/manual.ts'
import { savePoints } from '../../server/modules/metrics/facade.ts'
import { actorFor } from '../../dev/seed/kit.ts'
import { DAY, addDays, at, dayOf } from '../../shared/time.ts'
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
  assert.ok(attentionOf(creator).some((x) => x.key === 'posts.sent_back'))
  assert.equal(attentionOf(kit.ctx('jenang-gemi')).some((x) => x.key === 'posts.sent_back'), false, 'another brand sees nothing of it')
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
    ...['overview_get', 'profit_brand', 'profit_campaigns', 'analytics_overview', 'analytics_question'].map((name) => [name, (input: object) => use(name, name === 'analytics_question' ? { ...input, measures: ['orders'] } : input).period] as [string, any]),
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
