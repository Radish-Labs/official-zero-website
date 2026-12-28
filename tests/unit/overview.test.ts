import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed } from '../../dev/seed/kit.ts'
import { ENOUGH_SPEND, judge } from '../../shared/overview.ts'
import { addUp, attentionOf, overview, together, withoutProfit } from '../../server/modules/overview/service.ts'
import { createPosts, getPost, sendBackPost } from '../../server/modules/posts/service.ts'
import { actorFor } from '../../dev/seed/kit.ts'
import { HOUR, addDays, at, dayOf } from '../../shared/time.ts'
import { createApp } from '../../server/core/app.ts'
import { loadConfig } from '../../server/core/config.ts'
import { say, todoVars } from '../../server/core/tools.ts'
import { addAccount } from '../../server/modules/accounts/service.ts'
import { planLive } from '../../server/modules/live/service.ts'
import { setUp } from '../../server/modules/people/service.ts'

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

test('ads that cost more than they sell are a loss for everybody, without an amount', () => {
  const judged = judge(withoutProfit({ net_sales: 4_700_000, contribution: -3_100_000, ad_spend: 5_600_000, orders: 30 }), false, null)
  assert.deepEqual([judged.verdict, judged.amount, judged.breakEven], ['loses', null, null])
  assert.equal(judge({ net_sales: 40_000, ad_spend: 50_000, orders: 1 }, false, null).verdict, 'early')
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
