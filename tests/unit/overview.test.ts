import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed } from '../../dev/seed/kit.ts'
import { ENOUGH_SPEND, judge } from '../../shared/overview.ts'
import { addUp, attentionOf, overview, together, withoutProfit } from '../../server/modules/overview/service.ts'
import { createPosts, getPost, sendBackPost } from '../../server/modules/posts/service.ts'
import { addNumbers } from '../../server/modules/metrics/manual.ts'
import { savePoints } from '../../server/modules/metrics/facade.ts'
import { createCampaign, getCampaign } from '../../server/modules/campaigns/service.ts'
import { actorFor } from '../../dev/seed/kit.ts'
import { addDays, at, dayOf } from '../../shared/time.ts'

const home = mkdtempSync(join(tmpdir(), 'zfm-overview-'))
const NOW = Date.UTC(2026, 11, 28, 3)
const kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, APP_ORIGIN: 'http://localhost:1' }, NOW)
test.after(() => (kit.app.db.close?.(), rmSync(home, { recursive: true, force: true })))

test('a campaign with a loss is called a loss, also when a cost is still missing', () => {
  const values = { net_sales: 1_000_000, contribution: -200_000, ad_spend: 600_000, campaign_costs: null, orders: 12 }
  const judged = judge(values, false, null)
  assert.equal(judged.verdict, 'loses')
  assert.equal(judged.amount, -200_000)
  // 1.000.000 of sales leave 400.000 before ads, so it takes 2,5 rupiah of sales for each rupiah of ads.
  assert.equal(judged.breakEven, 2.5)
  assert.ok(Math.abs(judged.roas! - 1_000_000 / 600_000) < 1e-9)
})

test('a gain is not promised while a cost is missing', () => {
  assert.equal(judge({ net_sales: 900_000, contribution: 300_000, ad_spend: 200_000, orders: 9 }, false, null).verdict, 'unknown')
  assert.equal(judge({ net_sales: 900_000, contribution: 300_000, ad_spend: 200_000, orders: 9 }, true, null).verdict, 'earns')
})

test('a few orders and a little money say nothing yet', () => {
  assert.equal(judge({ net_sales: 80_000, contribution: -20_000, ad_spend: 50_000, orders: 1 }, true, null).verdict, 'early')
  assert.equal(judge({ net_sales: 0, contribution: -ENOUGH_SPEND, ad_spend: ENOUGH_SPEND, orders: 0 }, true, null).verdict, 'loses')
  assert.equal(judge({}, true, null).verdict, 'unknown')
})

test('without the profit permission only the goal that the team set decides', () => {
  const values = withoutProfit({ net_sales: 1_000_000, contribution: -200_000, product_cost: 700_000, ad_spend: 500_000, orders: 12, margin: -0.2 })
  assert.deepEqual(Object.keys(values).sort(), ['ad_spend', 'net_sales', 'orders'])
  const judged = judge(values, false, 3)
  assert.deepEqual([judged.verdict, judged.amount, judged.breakEven], ['below', null, null])
  assert.equal(judge(values, false, 1.5).verdict, 'earns')
  assert.equal(judge(values, false, null).verdict, 'unknown')
})

test('people are never added up, and unknown stays unknown', () => {
  assert.deepEqual(addUp([{ views: 10, reach: 8, likes: null }, { views: 5, reach: 7 }]), { views: 15 })
  assert.deepEqual(addUp([]), {})
})

test('the to-do list follows what the person may do', async () => {
  const creator = kit.ctx('zero')
  const tomorrow = at(addDays(dayOf(NOW), 1), '19:00')
  const { ids } = createPosts(creator, { posts: [{ accountId: kit.account('zero', 'instagram'), format: 'feed', title: 'Kopi susu', caption: 'Kopi susu tanpa gula.', media: [{ assetId: kit.asset('zero', 'zero-coffee'), alt: 'Kopi' }], scheduledAt: tomorrow }], submit: true } as any) as any
  const forApprover = attentionOf(kit.ctx('zero', 'approver'))
  const review = forApprover.find((x) => x.key === 'posts.review')
  assert.equal(review?.to, `/review/${ids[0]}`)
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
  assert.equal(o.money.now.contribution, undefined)
  const all = together(kit.app, actorFor('zero', 'manager'))
  assert.deepEqual(all.brands.map((b) => b.id), ['zero', 'zfit'])
  assert.throws(() => overview(kit.app.ctx(actorFor('zero', 'creator'), 'jenang-gemi')))
  assert.throws(() => overview(kit.ctx('zero'), { from: '2026-12-28', to: '2026-12-01' }), /shorter period/)
})

test('numbers that somebody typed are marked on the overview, on the page of all brands and at the campaign', () => {
  const ctx = kit.ctx('zero', 'manager')
  const accountId = kit.account('zero', 'tiktok')
  const span = { from: '2026-12-01', to: '2026-12-28' }
  const seen = () => [overview(ctx, span).social.typed, together(kit.app, ctx.actor, span).brands.map((b) => b.typed)]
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
