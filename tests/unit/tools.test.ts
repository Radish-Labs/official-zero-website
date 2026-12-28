import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { actorFor, openSeed } from '../../dev/seed/kit.ts'
import { seedAll } from '../../dev/seed/index.ts'
import { start } from '../../dev/fakes/executive.ts'
import type { Actor } from '../../server/core/actor.ts'
import { accept, LARGEST, WithPictures } from '../../server/core/tools.ts'
import { fit } from '../../server/modules/agents/mcp.ts'
import { postReport } from '../../server/modules/metrics/content.ts'
import { together } from '../../server/modules/overview/service.ts'
import { getPage } from '../../server/modules/pages/service.ts'
import { createPosts, getPost } from '../../server/modules/posts/service.ts'
import { SCOPES, type Scope } from '../../shared/access.ts'
import { BRAND_IDS, type BrandId } from '../../shared/brands.ts'
import { TOPICS } from '../../shared/pages.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'

/** What Claude and ChatGPT read and change, asked over the whole demo. */
const NOW = Date.UTC(2026, 11, 28, 3)
const home = mkdtempSync(join(tmpdir(), 'zfm-tools-'))
// The stand-in for Executive makes its orders out of the campaigns that it finds here.
process.env.APP_HOME = home
const executive = await start(0, { now: () => NOW })
const kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, APP_ORIGIN: 'http://localhost:1', ENDPOINT_EXECUTIVE: executive.url }, NOW)
await seedAll(kit)
after(async () => {
  kit.app.db.close()
  await executive.close()
  rmSync(home, { recursive: true, force: true })
})

type Wish = { who?: Parameters<typeof actorFor>[1]; brand?: BrandId; scopes?: Scope[] }
/** The app of a person, with every brand of that person. Without anything else it is the one of the manager, who may see profit. */
const appOf = ({ who = 'manager', brand = 'zero', scopes = SCOPES.map((s) => s.id) }: Wish = {}): Actor => {
  const person = actorFor(brand, who) as Extract<Actor, { type: 'user' }>
  const rights = person.owner ? Object.fromEntries(BRAND_IDS.map((id) => [id, { role: 'manager' as const, profit: true }])) : person.memberships
  const memberships = Object.fromEntries(Object.entries(rights).map(([id, one]) => [id, { ...one!, profit: one!.profit && scopes.includes('profit.read') }]))
  return { type: 'agent', id: 'gr_test', name: 'Claude', userId: person.id, userName: person.name, memberships, scopes }
}
/** One call with the whole answer, before it is made to fit. */
async function run(name: string, args: Record<string, unknown> = {}, wish: Wish = {}): Promise<any> {
  const tool = kit.app.tools.find(name) ?? assert.fail(`There is no tool ${name}`)
  const out = await tool.run(kit.app.ctx(appOf(wish), tool.brand === 'one' ? (wish.brand ?? 'zero') : undefined), accept(tool.input, args))
  return JSON.parse(JSON.stringify(out instanceof WithPictures ? out.data : out))
}
const refusal = async (name: string, args: Record<string, unknown>, wish?: Wish): Promise<{ status: number; message: string; code: string }> => {
  try {
    await run(name, args, wish)
  } catch (error) {
    const { status, message, code } = error as { status: number; message: string; code: string }
    return { status, message, code }
  }
  return assert.fail(`${name} was not refused`)
}
const db = () => kit.app.db
const idsOf = (table: string, brand: BrandId = 'zero') => db().all<{ id: string }>(`SELECT id FROM ${table} WHERE brand_id=? ORDER BY id`, brand).map((row) => row.id)
const month = { from: '2026-12-01', to: '2026-12-28' }

/** The places of an answer with a moment that no model can read, or that is not written as 2026-12-30T19:00. */
function oddMoments(part: unknown, place: string): string[] {
  if (typeof part === 'number') return part > Date.UTC(2020) && part < Date.UTC(2100) ? [`${place}: ${part}`] : []
  // The place in a list is for us, and no model reads it.
  if (typeof part === 'string') return !place.endsWith('.next_cursor') && /^\d{13}$|\d{4}-\d\d-\d\d(T\d\d:\d\d:| \d\d:\d\d)/.test(part) ? [`${place}: ${part}`] : []
  return part && typeof part === 'object' ? Object.entries(part).flatMap(([key, one]) => oddMoments(one, Array.isArray(part) ? `${place}[]` : `${place}.${key}`)) : []
}

test('every tool that reads says each moment in Jakarta time, and never as a raw number', async () => {
  /** The tools that cannot answer without being told what. */
  const asked: Record<string, Record<string, unknown>[]> = {
    posts_get: idsOf('posts').map((post_id) => ({ post_id })),
    campaigns_get: idsOf('campaigns').map((campaign) => ({ campaign })),
    pages_get: idsOf('pages').map((page_id) => ({ page_id })),
    live_get: idsOf('streams').map((id) => ({ id })),
    assets_get: idsOf('assets').map((asset_id) => ({ asset_id })),
    analytics_question: ['none', 'day', 'post', 'campaign'].map((by) => ({ measures: ['views', 'orders'], by, ...month })),
  }
  const odd = new Set<string>()
  let said = 0
  for (const tool of kit.app.tools.list.filter((one) => one.readOnly))
    for (const args of asked[tool.name] ?? [{}]) {
      const answer = await run(tool.name, args)
      said += JSON.stringify(answer).match(/"\d{4}-\d\d-\d\dT\d\d:\d\d"/g)?.length ?? 0
      for (const one of oddMoments(answer, tool.name)) odd.add(one)
    }
  assert.deepEqual([...odd], [])
  assert.ok(said > 500, `only ${said} moments were found, so the search itself is broken`)
})

test('the documents say how many tools there are', () => {
  const claude = kit.app.tools.list.filter((tool) => !tool.only).length
  assert.match(readFileSync(new URL('../../docs/STATUS.md', import.meta.url), 'utf8'), new RegExp(`sign-in, ${claude} tools`))
})

test('the overview always answers, however full the week is, and says how much of it is missing', async () => {
  const quiet = await run('overview_get')
  assert.ok(JSON.stringify(quiet).length < LARGEST, 'the demo fits as it is')
  assert.equal('week' in quiet, false, 'the week holds no whole posts')
  const [first] = quiet.next_7_days
  assert.deepEqual(Object.keys(first), ['post_id', 'title', 'platform', 'account', 'status', 'scheduled_for'])

  // Eight posts a day for a whole week.
  const accounts = idsOf('accounts')
  for (let i = 0; i < 56; i++)
    createPosts(kit.ctx('zero'), { posts: [{ accountId: accounts[i % 4], title: `Es kopi susu tanpa gula untuk sore yang panjang, bagian ${i}`, caption: 'Es kopi susu. '.repeat(80), scheduledAt: NOW + HOUR + Math.floor(i / 8) * DAY + (i % 8) * 30 * MINUTE }] })
  const whole = await run('overview_get')
  assert.equal(whole.next_7_days.length, quiet.next_7_days.length + 56)
  const shown = fit(whole) as typeof whole
  assert.ok(JSON.stringify(shown).length <= LARGEST)
  assert.deepEqual(Object.keys(shown), [...Object.keys(whole), 'there_is_more'], 'nothing disappears as a whole')
  for (const part of ['money', 'needs_attention', 'worked', 'lost_money', 'sales_and_ads_per_day']) assert.deepEqual(shown[part], whole[part], part)
  assert.deepEqual(shown.numbers.slice(0, 4).map((n: { key: string }) => n.key), ['net_sales', 'contribution', 'ad_spend', 'roas'], 'the end of a list gives way, so the main numbers stand first')
  const [kept, all] = [shown.next_7_days.length, whole.next_7_days.length]
  assert.ok(kept >= 20 && kept < all, String(kept))
  assert.ok(shown.there_is_more.includes(`Only the first ${kept} of ${all} next_7_days are shown, ${all - kept} are missing.`), shown.there_is_more)
  db().run("DELETE FROM posts WHERE title LIKE 'Es kopi susu tanpa gula untuk sore yang panjang%'")
})

test('one list of what needs a person, on the overview and in the briefing', async () => {
  const [overview, briefing] = [await run('overview_get'), await run('briefing_get')]
  assert.deepEqual(overview.needs_attention, briefing.needs_attention)
  const said = overview.needs_attention.map((one: { what: string }) => one.what).join('\n')
  // Only a person can do these, and an app has to know that they wait.
  assert.match(said, /posts to review/)
  assert.match(said, /suggests another time/)
  // Without the right to see profit, nobody hears what depends on it.
  const less = await run('overview_get', {}, { scopes: ['read'] })
  assert.match(JSON.stringify(overview.needs_attention), /loses money/)
  assert.doesNotMatch(JSON.stringify(less), /loses money|contribution|product_cost/)
  // The moment that a thing is about can still be ahead, so it is not called "since".
  const ahead = briefing.needs_attention.filter((one: { when?: string }) => one.when && one.when > '2026-12-28T10:00')
  assert.ok(ahead.length > 0)
  assert.ok(briefing.needs_attention.every((one: object) => !('since' in one)))
})

test('all brands together are the start page, with an order of two brands counted once', async () => {
  const all = await run('overview_all_brands', month, { who: 'owner' })
  const number = (key: string, from = all) => from.numbers.find((n: { key: string }) => n.key === key)
  const orders = number('orders')
  const page = together(kit.app, actorFor('zero', 'owner'), month)
  const each = BRAND_IDS.map((id) => orders.brands[id].value)
  assert.deepEqual([orders.together, each], [page.all.orders, page.brands.map((b) => b.numbers.orders!.value)])
  assert.ok(orders.together < each.reduce((sum, n) => sum + n), 'some orders have products of two brands')
  assert.ok(number('contribution').together && all.without_a_brand)
  assert.ok(JSON.stringify(all).length < LARGEST, 'three brands fit as they are')

  const two = await run('overview_all_brands', month)
  assert.deepEqual(two.brands.map((b: { brand: string }) => b.brand), ['zero', 'zfit'], 'Jenang Gemi is not hers')
  assert.equal('without_a_brand' in two, false)
  // Money that only some may see needs the right of the person and of the connection.
  const less = await run('overview_all_brands', month, { scopes: ['read'] })
  assert.doesNotMatch(JSON.stringify(less), /"(contribution|margin|product_cost|packing|variable_costs)"/)
  assert.deepEqual(less.brands.map((b: { sees_profit: boolean }) => b.sees_profit), [false, false])
  assert.equal(number('orders', less).together, number('orders', two).together)
  // Whoever answers without this tool learns it from the definition.
  assert.match((await run('analytics_definitions')).metrics.find((m: { key: string }) => m.key === 'orders').about, /two brands counts for both/)
})

test('every tool takes a campaign by its id and by its code, and never answers with nothing for one that is not here', async () => {
  const { id, code } = db().get("SELECT id, code FROM campaigns WHERE id='ca_zero_kopi'")!
  const other = db().get("SELECT id, code FROM campaigns WHERE brand_id='zfit' LIMIT 1")!
  const version = (table: string, one: string) => db().get<{ version: number }>(`SELECT version FROM ${table} WHERE id=?`, one)!.version
  const post = createPosts(kit.ctx('zero'), { posts: [{ accountId: 'ac_zero_fb', title: 'Kode kampanye', caption: 'x' }] }).ids[0]
  const page = (await run('pages_create', { kind: 'landing', title: 'Kode kampanye', template: 'empty' })).id
  const { accountId } = (await run('live_list')).accounts[0]
  const live = { accountId, title: 'Kode kampanye', startsAt: '2027-01-20T19:00', minutes: 60 }
  const planned = (await run('live_plan', live)).id
  const order = (await run('orders_list', { ...month, kind: 'open' })).orders[0].id
  const kopi = version('campaigns', id)

  const asked: Record<string, (campaign: string) => Record<string, unknown>> = {
    posts_list: (campaign) => ({ campaign, limit: 5 }),
    analytics_overview: (campaign) => ({ campaign, ...month }),
    analytics_content: (campaign) => ({ campaign, ...month }),
    analytics_question: (campaign) => ({ campaign, measures: ['views', 'orders', 'net_sales'], ...month }),
    orders_list: (campaign) => ({ campaign, ...month }),
    campaigns_get: (campaign) => ({ campaign, ...month }),
    posts_create: (campaign) => ({ accounts: [{ account_id: 'ac_zero_fb' }], title: 'Dengan kode', caption: 'x', campaign }),
    posts_revise: (campaign) => ({ post_id: post, version: version('posts', post), note: 'x', campaign }),
    pages_create: (campaign) => ({ kind: 'landing', title: 'Dengan kode', template: 'empty', campaign }),
    pages_save: (campaign) => ({ page_id: page, version: version('pages', page), campaign }),
    live_plan: (campaignId) => ({ ...live, title: 'Dengan kode', campaignId }),
    live_change: (campaignId) => ({ id: planned, version: version('streams', planned), campaignId }),
    orders_assign_campaign: (campaign_id) => ({ order_id: order, campaign_id, reason: 'Pembeli bilang lewat chat' }),
    campaigns_change: (campaign) => ({ campaign, version: kopi, brief: 'x' }),
    campaigns_archive: (campaign) => ({ campaign, version: kopi }),
    links_create: (campaign) => ({ campaign, links: [{ placement: 'bio', accountId: 'ac_zero_ig' }] }),
    metrics_add: (campaign_id) => ({ campaign_id, ads_on: 'tiktok', day: '2026-12-27', numbers: [{ metric: 'impressions', value: 500 }] }),
  }
  const takes = kit.app.tools.list.filter((tool) => Object.keys(tool.input.properties ?? {}).some((name) => /^campaign(Id|_id)?$/.test(name)))
  assert.deepEqual(takes.map((tool) => tool.name).sort(), Object.keys(asked).sort(), 'a new tool that takes a campaign belongs in this list')

  for (const [name, args] of Object.entries(asked))
    for (const wrong of ['ZERO-9999', other.id, other.code, 'nonsense'])
      assert.deepEqual(await refusal(name, args(wrong)), { status: 404, message: 'This campaign is not here any more.', code: 'missing' }, `${name} with ${wrong}`)

  for (const { name } of takes.filter((tool) => tool.readOnly)) assert.deepEqual(await run(name, asked[name](code)), await run(name, asked[name](id)), name)
  assert.ok((await run('orders_list', asked.orders_list(code.toLowerCase()))).total > 50, 'also in small letters')
  // What is saved is the campaign itself, whatever it was called.
  await run('posts_revise', asked.posts_revise(code))
  await run('pages_save', asked.pages_save(code))
  await run('live_change', asked.live_change(code))
  assert.deepEqual(['posts', 'pages', 'streams'].map((table, i) => db().get(`SELECT campaign_id FROM ${table} WHERE id=?`, [post, page, planned][i])!.campaign_id), [id, id, id])
  assert.equal((await run('orders_assign_campaign', asked.orders_assign_campaign(code))).campaign.code, code)
  await run('orders_assign_campaign', { order_id: order, undo: true })
  assert.deepEqual(await run('metrics_add', asked.metrics_add(code.toLowerCase())), { saved: 1, replaced: 0, about: `${code} Kopi susu tanpa gula, TikTok Ads` })
})

test('an own formula is tried first, and saved only when somebody says so', async () => {
  const wish = { formula: '(shares + saves) / views * 1000', ...month }
  const tried = await run('metrics_formula', wish)
  const part = (key: string) => tried.used.find((one: { key: string }) => one.key === key).value
  assert.equal(tried.value, ((part('shares') + part('saves')) / part('views')) * 1000)
  assert.deepEqual([tried.saved, db().get('SELECT count(*) AS n FROM custom_metrics WHERE formula=?', wish.formula)!.n], [null, 0])
  assert.match((await refusal('metrics_formula', { ...wish, save: true })).message, /Give it a name/)
  assert.match((await refusal('metrics_formula', { formula: 'shares / viewz' })).message, /is not a number that the dashboard knows/)

  const { saved } = await run('metrics_formula', { ...wish, save: true, name: 'Nilai simpan', good: 'up' })
  const known = async () => (await run('analytics_definitions')).custom.find((one: { key: string }) => one.key === saved.id)
  assert.deepEqual([(await known()).label, (await known()).version], ['Nilai simpan', 1])
  assert.equal((await run('analytics_question', { measures: ['nilai simpan'], ...month })).rows[0].values[saved.id].value, tried.value, 'it can be asked by its name')
  // A change needs the version that somebody read, as everywhere.
  const change = { id: saved.id, formula: 'saves / views', unit: 'percent', save: true, ...month }
  assert.equal((await refusal('metrics_formula', change)).code, 'stale')
  const changed = await run('metrics_formula', { ...change, version: saved.version })
  assert.deepEqual([changed.saved.version, changed.saved.name, changed.text.endsWith('%')], [2, 'Nilai simpan', true])

  // Whoever may not see margins cannot work them out of a formula.
  const profit = { formula: 'contribution / orders', unit: 'idr', ...month }
  assert.match((await run('metrics_formula', profit)).text, /^Rp/)
  for (const wish of [{ who: 'creator' }, { scopes: ['read', 'metrics.write'] }] as Wish[]) assert.equal((await refusal('metrics_formula', profit, wish)).status, 403)
  assert.equal((await refusal('metrics_formula', { ...wish, save: true, name: 'Tanpa izin' }, { scopes: ['read'] })).code, 'no-scope')
})

test('an app gives a file its title, description and tags, and posts that use it stay as they are', async () => {
  const { asset_id: id, post_id } = db().get("SELECT m.asset_id, m.post_id FROM post_media m JOIN posts p ON p.id=m.post_id WHERE p.brand_id='zero' AND p.deleted_at IS NULL AND m.alt<>'' LIMIT 1")!
  const before = getPost(kit.ctx('zero'), post_id)
  const changed = await run('assets_change', { asset_id: id, title: 'Es kopi di dapur', tags: ['Kopi', 'dapur '] })
  assert.deepEqual([changed.title, changed.tags], ['Es kopi di dapur', ['kopi', 'dapur']])
  assert.equal((await run('assets_change', { asset_id: id, alt: 'Segelas es kopi di meja kayu.' })).title, 'Es kopi di dapur', 'what is left out stays')
  const now = await run('assets_get', { asset_id: id })
  assert.deepEqual([now.title, now.alt, now.tags], ['Es kopi di dapur', 'Segelas es kopi di meja kayu.', ['kopi', 'dapur']])
  assert.deepEqual([getPost(kit.ctx('zero'), post_id).media.map((m) => m.alt), getPost(kit.ctx('zero'), post_id).version], [before.media.map((m) => m.alt), before.version])
  const { actor_type, user_id } = db().get("SELECT actor_type, user_id FROM audit_log WHERE action='asset.changed' ORDER BY id DESC LIMIT 1")!
  assert.deepEqual([actor_type, user_id], ['agent', 'us_sari'])
  assert.equal((await refusal('assets_change', { asset_id: idsOf('assets', 'jenang-gemi')[0], title: 'x' })).code, 'missing')
  assert.equal((await refusal('assets_change', { asset_id: id, title: 'x' }, { scopes: ['read'] })).code, 'no-scope')
})

test('an app puts a campaign away, but never one that still runs', async () => {
  const made = await run('campaigns_create', { name: 'Salah buat', start: true })
  const running = await refusal('campaigns_archive', { campaign: made.code, version: made.version })
  assert.deepEqual([running.status, running.message], [409, 'This campaign is still running. End it first.'])
  const ended = await run('campaigns_change', { campaign: made.code, version: made.version, status: 'ended' })
  const away = await run('campaigns_archive', { campaign: made.code, version: ended.version })
  assert.deepEqual([away.archived, away.code], [true, made.code])
  const listed = async (archived = false) => (await run('campaigns_list', { archived })).items.some((c: { code: string }) => c.code === made.code)
  assert.deepEqual([await listed(), await listed(true)], [false, true])
  await run('campaigns_archive', { campaign: made.code, version: away.version, archived: false })
  assert.equal(await listed(), true)
})

test('a live post tells how it grew from day to day', async () => {
  const id = db().get("SELECT id FROM posts WHERE brand_id='zero' AND delivery='live' AND live_at < ? ORDER BY live_at LIMIT 1", NOW - 50 * DAY)!.id
  const { results_by_day: course } = await run('posts_get', { post_id: id })
  const { curves } = postReport(kit.ctx('zero'), id)
  const views = curves.find((c) => c.metric === 'views')!
  assert.deepEqual(course.days.slice(0, 15).map((d: { day: string; views: number }) => [d.day, d.views]), views.days.slice(0, 15).map((day, i) => [day, views.values[i]]), 'every day of the first two weeks')
  assert.deepEqual([course.days.at(-1).day, course.days.at(-1).views], [views.days.at(-1), views.values.at(-1)], 'and the last one')
  assert.equal(course.days[7].usual_views, views.usual![7])
  assert.ok(course.days.length <= 23 && JSON.stringify(course).length < 5000)
  const draft = db().get("SELECT id FROM posts WHERE brand_id='zero' AND status='draft' LIMIT 1")!.id
  assert.equal('results_by_day' in (await run('posts_get', { post_id: draft })), false)
})

/** The answer as an app gets it: with everything that is said about what is missing. */
const seen = async (name: string, args: Record<string, unknown>): Promise<any> => {
  const whole = await run(name, args)
  assert.deepEqual(fit(whole), whole, `${name} says itself what is missing, so nothing is cut afterwards`)
  assert.ok(JSON.stringify(whole).length + JSON.stringify(JSON.stringify(whole)).length <= 49_000)
  return whole
}

test('a long article is read to its end, and nothing of it is lost when an app saves it', async () => {
  const long = Array.from({ length: 11 }, (_, i) => ({ type: 'text', text: `Bagian ${i + 1}. ${'Kopi "enak" tanpa gula.\n\n'.repeat(110)}`.trim() }))
  const made = await run('pages_create', { kind: 'article', title: 'Panduan kopi yang sangat panjang', summary: 'Semua tentang kopi.', topic: TOPICS[0].id, blocks: long })
  const read = async () => {
    let part = await seen('pages_get', { page_id: made.id })
    const blocks = [...part.page.blocks]
    assert.equal(part.blocks_in_total, 11)
    assert.match(part.there_is_more, new RegExp(`These are blocks 1 to ${blocks.length} of 11\\. Read on with pages_get and from_block ${part.next_block}\\.`))
    for (let i = 0; part.next_block; i++) {
      assert.ok(i < 12)
      part = await seen('pages_get', { page_id: made.id, from_block: part.next_block })
      blocks.push(...part.page.blocks)
    }
    return { version: part.version as number, blocks }
  }
  const { version, blocks } = await read()
  assert.deepEqual(blocks.map((one: any) => one.text), long.map((one) => one.text))

  // An app that only saw the first part sends it back. The others would be gone.
  const [first] = blocks
  const lost = await refusal('pages_save', { page_id: made.id, version, blocks: blocks.slice(0, 8) })
  assert.deepEqual([lost.status, lost.code], [409, 'lost'])
  // One that stays needs only its id, one that changes only what changes, and one that goes has to be named.
  const saved = await run('pages_save', { page_id: made.id, version, blocks: [{ type: 'note', text: 'Baru di atas.' }, { id: first.id, text: 'Pembuka yang baru.' }, ...blocks.slice(1, 10).map(({ id }: any) => ({ id }))], remove_blocks: [blocks[10].id] })
  assert.equal(saved.version, version + 1)
  const now = (await read().catch(async () => ({ version: saved.version, blocks: (await run('pages_get', { page_id: made.id })).page.blocks }))).blocks
  assert.deepEqual(now.map((one: any) => one.text.slice(0, 12)), ['Baru di atas', 'Pembuka yang', ...long.slice(1, 10).map((one) => one.text.slice(0, 12))])
  assert.deepEqual(now.slice(2).map((one: any) => one.text), long.slice(1, 10).map((one) => one.text))

  for (const [args, code] of [
    [{ blocks: [{ id: 'nichtda' }] }, 'missing'],
    [{ blocks: [...now, { id: 'nichtda', text: 'x' }] }, 'invalid'],
    [{ remove_blocks: ['nichtda'] }, 'missing'],
    [{ blocks: now, remove_blocks: [now[0].id] }, 'invalid'],
  ] as const) assert.equal((await refusal('pages_save', { page_id: made.id, version: saved.version, ...args })).code, code, JSON.stringify(args).slice(0, 80))
  assert.equal((await refusal('pages_save', { page_id: made.id, version, blocks: [] })).code, 'stale', 'an old version is told first')
  const without = await run('pages_save', { page_id: made.id, version: saved.version, remove_blocks: now.slice(1).map((one: any) => one.id) })
  assert.deepEqual(without.page.blocks.map((one: any) => one.text), ['Baru di atas.'])

  // A list inside a block can be longer than an answer. Its title can change here, and the list stays.
  const items = Array.from({ length: 20 }, (_, i) => ({ title: `Pertanyaan ${i + 1}?`, text: 'Jawaban yang sangat panjang. '.repeat(65).trim() }))
  const faq = await run('pages_save', { page_id: made.id, version: without.version, blocks: [{ id: now[0].id }, { type: 'faq', title: 'Tanya', items }] })
  const block = getPage(kit.app.ctx(appOf(), 'zero'), made.id).doc.blocks[1]
  assert.equal((await refusal('pages_save', { page_id: made.id, version: faq.version, blocks: [{ id: now[0].id }, { id: block.id, items: items.slice(0, 8) }] })).code, 'cut')
  await run('pages_save', { page_id: made.id, version: faq.version, blocks: [{ id: now[0].id }, { id: block.id, title: 'Tanya jawab' }] })
  assert.deepEqual(getPage(kit.app.ctx(appOf(), 'zero'), made.id).doc.blocks[1], { ...block, title: 'Tanya jawab' })
})

test('an app gets every link of a campaign, also of one with sixty', async () => {
  const { id, code } = await run('campaigns_create', { name: 'Enam puluh kreator', landing: { kind: 'url', url: 'https://zerofoods.id/catalog/' } })
  const links = Array.from({ length: 60 }, (_, i) => ({ placement: 'creator', platform: 'instagram', label: `Kreator nomor ${i + 1}` }))
  const made = await seen('links_create', { campaign: code, links })
  const found = new Set<string>(made.links.map((one: any) => one.code))
  assert.ok(found.size >= 10 && found.size < 60, String(found.size))
  // What did not fit into that answer is read on from there.
  for (let next = made.next_link, i = 0; next; i++) {
    assert.ok(i < 10)
    const part = await seen('campaigns_get', { campaign: id, from_link: next })
    assert.equal(part.links_in_total, 60)
    for (const one of part.links) found.add(one.code)
    next = part.next_link
  }
  assert.equal(found.size, 60)
  const page = await seen('campaigns_get', { campaign: id })
  assert.deepEqual([page.links_in_total, page.links.every((one: any) => one.url.includes('mk='))], [60, true])
  assert.equal((await refusal('campaigns_get', { campaign: id, from_link: 'AAAAAA' })).code, 'missing')
  assert.equal((await run('campaigns_get', { campaign: 'ZERO-0002' })).next_link, undefined, 'a usual campaign fits as it is')
})

test('a long live plan is read whole, and an app cannot lose points of it unseen', async () => {
  const rundown = Array.from({ length: 60 }, (_, i) => ({ minute: i * 2, what: `${i + 1}. ${'Tunjukkan rasanya. '.repeat(10)}`.slice(0, 200).trim() }))
  const checks = Array.from({ length: 30 }, (_, i) => `${i + 1}. ${'Siapkan gelas dan es. '.repeat(5)}`.slice(0, 120).trim())
  const live = await run('live_plan', { accountId: 'ac_zero_yt', title: 'Dua jam ngopi', startsAt: '2027-01-20T19:00', minutes: 120, description: 'Teks panjang. '.repeat(300).trim(), rundown, checks })
  assert.match(live.there_is_more, /This plan is long\. Read its lists with live_get/)
  const only = async (part: string) => (await seen('live_get', { id: live.id, only: part }))[part]
  assert.deepEqual((await only('rundown')).map(({ minute, what }: any) => ({ minute, what })), rundown)
  assert.ok(checks.every((text) => live.checklist.some((one: any) => one.text === text)))
  assert.ok((await only('checklist')).length >= 30)

  const change = (args: Record<string, unknown>) => ({ id: live.id, version: live.version, ...args })
  const lost = await refusal('live_change', change({ rundown: rundown.slice(0, 48) }))
  assert.deepEqual([lost.status, lost.code], [409, 'lost'])
  assert.equal((await refusal('live_change', change({ rundown: rundown.slice(0, 48), remove_points: 3 }))).code, 'lost')
  const next = await run('live_change', change({ rundown: rundown.map((one, i) => (i === 5 ? { ...one, what: 'Bagi kode promo' } : one)).slice(0, 59), remove_points: 1 }))
  assert.equal(next.rundown.length, 59)
  // A short plan is seen whole, so it is replaced without a question.
  const short = await run('live_plan', { accountId: 'ac_zero_ig', title: 'Sebentar', startsAt: '2027-01-21T19:00', minutes: 30, rundown: rundown.slice(0, 3) })
  assert.equal((await run('live_change', { id: short.id, version: short.version, rundown: [{ minute: 1, what: 'Buka' }] })).rundown.length, 1)
})

test('orders say what they sold for, what went back and what is left', async () => {
  const all = await run('orders_list', { from: '2026-10-01', to: '2026-12-28', limit: 100 })
  assert.ok(all.refunds > 0, 'the demo has refunds')
  assert.equal(all.net_sales, all.sold - all.refunds)
  assert.ok(all.orders.every((one: any) => typeof one.sold === 'number' && one.net_sales === undefined))
  // A campaign that has nothing but its orders in this time says the same.
  let compared = 0
  for (const campaign of idsOf('campaigns')) {
    const mine = await run('orders_list', { campaign, from: '2026-10-01', to: '2026-12-28', limit: 100 })
    if (!mine.total || !mine.refunds) continue
    const page = await run('campaigns_get', { campaign, from: '2026-10-01', to: '2026-12-28' })
    assert.deepEqual([mine.sold - mine.refunds, mine.total], [page.confirmed_results.net_sales, page.confirmed_results.orders], page.code)
    compared++
  }
  assert.ok(compared, 'at least one campaign of the demo has a refund')
})

test('posts are only sorted by numbers that a post can have', async () => {
  for (const sort of ['orders', 'net_sales', 'visits', 'contribution', 'roas', 'followers', 'live_viewers']) assert.match((await refusal('analytics_content', { ...month, sort })).message, /A single post has no visits, orders or money/, sort)
  for (const sort of ['views', 'saves', 'engagement', 'usual', 'live']) assert.equal((await run('analytics_content', { ...month, sort })).not_sorted, undefined, sort)
  const nobody = await run('analytics_content', { ...month, accounts: ['ac_zero_ig'], sort: 'retention' })
  assert.match(nobody.not_sorted, /None of these posts has the number retention/)
})
