import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { actorFor, openSeed, type Seed } from '../../dev/seed/kit.ts'
import { LINK_CODE, PLANS, linkId, seed as seedCampaigns } from '../../dev/seed/campaigns.ts'
import { booksOf } from './books.kit.ts'
import * as campaigns from '../../server/modules/campaigns/service.ts'
import * as posts from '../../server/modules/posts/service.ts'
import * as pages from '../../server/modules/pages/service.ts'
import * as live from '../../server/modules/live/service.ts'
import { publicLink } from '../../server/modules/campaigns/facade.ts'
import { trackingUrl } from '../../server/modules/campaigns/links.ts'
import { campaignAttention } from '../../server/modules/campaigns/attention.ts'
import { addNumbers } from '../../server/modules/metrics/manual.ts'
import { known } from '../../server/modules/profit/contribution.ts'
import { profitPage } from '../../server/modules/profit/service.ts'
import { newLinkCode } from '../../server/core/ids.ts'
import { Problem } from '../../server/core/errors.ts'
import { validate } from '../../shared/schema.ts'
import { LINK_LETTERS, cleanPhone, cleanUtm, isLinkCode, ownAddress, shopAddress, utmFor, whatsAppAddress, withFields } from '../../shared/links.ts'
import { DAY, addDays, dayOf } from '../../shared/time.ts'
import { LONGEST, phaseOf, type TrackLink } from '../../shared/campaigns.ts'
import { newBlock, newButton, type PageFull } from '../../shared/pages.ts'
import type { BrandId } from '../../shared/brands.ts'
import { indonesian } from '../../client/i18n/index.ts'

const home = mkdtempSync(join(tmpdir(), 'zfm-campaigns-'))
let kit: Seed
let today = ''
before(async () => {
  kit = await openSeed({ APP_MODE: 'test', APP_HOME: home })
  today = dayOf(kit.now)
  const page = (id: string, brand: string, slug: string, live: number | null) =>
    kit.app.db.run(
      "INSERT INTO pages (id, brand_id, site, kind, slug, title, status, digest, live_revision, live_at, preview, created_by, created_at, updated_at) VALUES (?, ?, ?, 'landing', ?, ?, 'draft', '', ?, ?, ?, '{}', ?, ?)",
      id, brand, brand === 'jenang-gemi' ? brand : 'zero', slug, slug, live, live && kit.now, id, kit.now, kit.now,
    )
  page('pg_test_live', 'zero', 'kopi-susu', 1)
  page('pg_test_draft', 'zero', 'belum-jadi', null)
  page('pg_test_jg', 'jenang-gemi', 'sarapan', 1)
  for (const [id, brand] of [['pg_test_article', 'zero'], ['pg_test_artikel', 'jenang-gemi']]) {
    page(id, brand, 'label-gula', 1)
    kit.app.db.run("UPDATE pages SET kind='article' WHERE id=?", id)
    kit.app.db.run("INSERT INTO page_revisions (page_id, revision, brand_id, digest, content, actor, created_at) VALUES (?, 1, ?, '', ?, '{}', ?)", id, brand, JSON.stringify({ topic: 'nutrition', blocks: [] }), kit.now)
  }
})
after(() => {
  kit.app.db.close()
  rmSync(home, { recursive: true, force: true })
})

const refused = (status: number, code?: string) => (error: unknown) => {
  assert.ok(error instanceof Problem, String(error))
  assert.equal(error.status, status, error.message)
  if (code) assert.equal(error.code, code)
  return true
}
const site = 'https://zerofoods.id'
const hosts = ['zerofoods.id', 'www.zerofoods.id']
const make = (name = 'Percobaan', extra: Parameters<typeof campaigns.createCampaign>[1] = {}) => campaigns.createCampaign(kit.ctx('zero'), { name, landing: { kind: 'url', url: '/' }, ...extra })

describe('addresses', () => {
  it('adds fields and leaves the rest of the address alone', () => {
    const add = (address: string) => withFields(address, { utm_source: 'tiktok', mk: 'k7m2qd' })
    assert.equal(add(`${site}/p/kopi/`), `${site}/p/kopi/?utm_source=tiktok&mk=k7m2qd`)
    assert.equal(add(`${site}/p/kopi/?rasa=es%20kopi&b=1#pesan`), `${site}/p/kopi/?rasa=es%20kopi&b=1&utm_source=tiktok&mk=k7m2qd#pesan`)
    assert.equal(add(`${site}/?#bawah`), `${site}/?utm_source=tiktok&mk=k7m2qd#bawah`)
    assert.equal(add(`${site}/#/a?b=c`), `${site}/?utm_source=tiktok&mk=k7m2qd#/a?b=c`, 'a question mark inside an anchor belongs to the anchor')
  })
  it('never carries the fields of an older click along', () => {
    assert.equal(withFields(`${site}/?utm_source=lama&UTM_Campaign=x&mk=abcdef&fbclid=1&warna=hijau`, { mk: 'k7m2qd' }), `${site}/?warna=hijau&mk=k7m2qd`)
  })
  it('takes only pages of the own website', () => {
    assert.deepEqual(ownAddress('/produk/?a=1#b', site, hosts), { ok: true, url: `${site}/produk/?a=1#b` })
    assert.deepEqual(ownAddress('www.zerofoods.id/produk', site, hosts), { ok: true, url: `${site}/produk` })
    assert.deepEqual(ownAddress('http://zerofoods.id/', site, hosts), { ok: true, url: `${site}/` })
    for (const bad of [
      '', 'https://zerofoods.id.jahat.example/', 'https://jahat.example/zerofoods.id', 'https://zerofoods.id@jahat.example/', '//jahat.example', '/\\jahat.example', 'javascript:alert(1)', 'data:text/html,hi',
      'https://zerofoods.id:8443/', 'https://user:pw@zerofoods.id/', 'ftp://zerofoods.id/', 'https://zerofoods.id./', 'https://zerofoods.id/a b', 'https://xn--zerofoods-.id/', 'https://jenanggemi.com/',
      '/go/k7m2qd', '/api/x', '/%61dmin/', '/masuk?next=https://jahat.example/', '/masuk?next=%2F%2Fjahat.example', '/masuk?next=https%253A%252F%252Fjahat.example', '/a#https://jahat.example',
    ])
      assert.equal(ownAddress(bad, site, hosts).ok, false, `${bad} must be refused`)
    assert.equal(ownAddress('/masuk?next=https://zerofoods.id/akun', site, hosts).ok, true)
  })
  it('takes only the three marketplaces', () => {
    for (const good of ['https://shopee.co.id/Sirup-i.123.456?sp_atk=1', 'shp.ee/abc12', 'https://id.shp.ee/abc12', 'https://www.tokopedia.com/toko/sirup', 'https://tokopedia.link/xYz', 'https://shop.tiktok.com/view/product/1', 'https://vt.tiktok.com/ZS1/', 'https://www.tiktok.com/view/product/17?x=1'])
      assert.equal(shopAddress(good).ok, true, `${good} must be fine`)
    for (const bad of ['https://shopee.co.id.jahat.example/', 'https://jahatshopee.co.id/', 'https://www.tiktok.com/@orang/video/1', 'https://lazada.co.id/x', 'https://zerofoods.id/', 'https://seller.shopee.co.id/x', 'https://shopee.co.id/universal-link?deep_and_web=https://jahat.example/', 'https://shopee.co.id:444/x', 'javascript:1'])
      assert.equal(shopAddress(bad).ok, false, `${bad} must be refused`)
  })
  it('writes WhatsApp numbers in one way', () => {
    for (const phone of ['0812-3456-7890', '+62 812 3456 7890', '62812 34567890', '812 3456 7890', '0062 812 3456 7890', '+62 0812 3456 7890']) assert.equal(cleanPhone(phone), '6281234567890', phone)
    for (const phone of ['', 'abc', '123', '+62/812', '08123456789012345']) assert.equal(cleanPhone(phone), '', phone)
    assert.deepEqual(whatsAppAddress('0812 3456 7890', 'Halo & pesan #1?'), { ok: true, url: 'https://wa.me/6281234567890?text=Halo%20%26%20pesan%20%231%3F' })
    assert.equal(whatsAppAddress('0812 3456 7890', 'a'.repeat(601)).ok, false)
  })
  it('cleans the utm fields', () => {
    assert.equal(cleanUtm('  Promo Lebaran!  '), 'promo-lebaran')
    assert.equal(cleanUtm('Café & Résto — 50%'), 'cafe-resto-50')
    assert.equal(cleanUtm('a&utm_source=b#c?d=e'), 'a-utm_source-b-c-d-e')
    assert.equal(cleanUtm('\u0000../..//'), '')
    assert.equal(cleanUtm('x'.repeat(90)).length, 60)
    assert.deepEqual(utmFor({ placement: 'story', platform: 'instagram', campaignCode: 'ZERO-0012', creative: 'Es Kopi', account: 'zerofoods' }), { source: 'instagram', medium: 'story', campaign: 'ZERO-0012', content: 'es-kopi', term: '' })
    assert.deepEqual(utmFor({ placement: 'print', platform: '', campaignCode: 'ZERO-0012' }), { source: 'print', medium: 'print', campaign: 'ZERO-0012', content: '', term: '' })
  })
})

describe('codes', () => {
  it('uses only letters that nobody mixes up', () => {
    assert.ok(!/[ilo01]/.test(LINK_LETTERS))
    const seen = new Set(Array.from({ length: 4000 }, newLinkCode))
    assert.ok([...seen].every(isLinkCode))
    assert.ok(seen.size > 3990)
    assert.ok([...LINK_LETTERS].every((letter) => [...seen].some((code) => code.includes(letter))), 'every letter is used')
    for (const code of ['K7M2QD', 'k7m2q', 'k7m2qdd', 'k7m2q0', '', null]) assert.equal(isLinkCode(code), false)
  })
  it('counts up per brand and never gives a number twice', () => {
    const a = make('Satu').campaign
    const b = make('Dua').campaign
    const other = campaigns.createCampaign(kit.ctx('jenang-gemi'), { name: 'Tiga' }).campaign
    assert.match(a.code, /^ZERO-\d{4}$/)
    assert.equal(Number(b.code.slice(5)), Number(a.code.slice(5)) + 1)
    assert.equal(other.code, 'JG-0001')
    campaigns.archiveCampaign(kit.ctx('zero'), b.id, { version: b.version, archived: true })
    assert.equal(Number(make('Empat').campaign.code.slice(5)), Number(b.code.slice(5)) + 1)
  })
  it('takes the number back when a link is refused', () => {
    const last = make('Lima').campaign
    assert.throws(() => make('Enam', { links: [{ placement: 'print' }, { placement: 'print', to: { kind: 'url', url: 'https://jahat.example' } }] }), refused(422, 'destination'))
    const count = kit.app.db.get('SELECT count(*) AS n FROM campaigns WHERE name=?', 'Enam')!.n
    assert.equal(count, 0)
    assert.equal(Number(make('Tujuh').campaign.code.slice(5)), Number(last.code.slice(5)) + 1)
  })
})

describe('campaigns', () => {
  it('refuses what makes no sense', () => {
    const bad = (extra: object, status = 400) => assert.throws(() => make('Percobaan', extra), refused(status))
    bad({ name: ' ' })
    bad({ name: 'a'.repeat(81) })
    bad({ startsOn: '2026-12-31', endsOn: '2026-12-01' })
    bad({ startsOn: '2026-02-30' })
    bad({ budget: -1 })
    bad({ budget: 1.5 })
    bad({ targetRoas: 0 })
    bad({ goal: 'viral' })
    bad({ landing: { kind: 'page', pageId: 'pg_test_jg' } }, 404)
    bad({ landing: { kind: 'page', pageId: 'pg_none' } }, 404)
    bad({ landing: { kind: 'marketplace', url: 'https://jahat.example' } }, 422)
  })
  it('refuses an old version and keeps what the other person wrote', () => {
    const { id, version } = make().campaign
    const next = campaigns.changeCampaign(kit.ctx('zero'), id, { version, name: 'Nama baru' }).campaign
    assert.equal(next.version, version + 1)
    assert.throws(() => campaigns.changeCampaign(kit.ctx('zero', 'manager'), id, { version, name: 'Nama lain' }), refused(409, 'stale'))
    assert.throws(() => campaigns.setStatus(kit.ctx('zero'), id, { version, status: 'active' }), refused(409, 'stale'))
    assert.throws(() => campaigns.archiveCampaign(kit.ctx('zero'), id, { version, archived: true }), refused(409, 'stale'))
    assert.equal(campaigns.getCampaign(kit.ctx('zero'), id).campaign.name, 'Nama baru')
  })
  it('does not count a change that changes nothing', () => {
    const { id, version } = make().campaign
    assert.equal(campaigns.changeCampaign(kit.ctx('zero'), id, { version, name: 'Percobaan' }).campaign.version, version)
  })
  it('starts, pauses, resumes, ends and comes back', () => {
    const ctx = kit.ctx('zero')
    let c = make().campaign
    assert.equal(c.status, 'draft')
    const go = (status: 'active' | 'paused' | 'ended') => (c = campaigns.setStatus(ctx, c.id, { version: c.version, status }).campaign)
    assert.throws(() => go('paused'), refused(409))
    assert.equal(go('active').startsOn, today)
    assert.throws(() => campaigns.archiveCampaign(ctx, c.id, { version: c.version, archived: true }), refused(409))
    go('paused')
    go('active')
    assert.equal(go('ended').endsOn, today)
    c = campaigns.archiveCampaign(ctx, c.id, { version: c.version, archived: true }).campaign
    assert.throws(() => go('active'), refused(409))
    assert.equal(campaigns.listCampaigns(ctx).items.some((one) => one.id === c.id), false)
    assert.equal(campaigns.listCampaigns(ctx, { archived: true }).items.some((one) => one.id === c.id), true)
    c = campaigns.archiveCampaign(ctx, c.id, { version: c.version, archived: false }).campaign
    assert.equal(c.archived, false)
    const actions = campaigns.getCampaign(ctx, c.id).activity.map((e) => e.action)
    assert.deepEqual(actions, ['campaign.restored', 'campaign.archived', 'campaign.ended', 'campaign.resumed', 'campaign.paused', 'campaign.started', 'campaign.created'])
  })
  it('starts today when nobody chose a first day', () => {
    assert.equal(make('Mulai sekarang', { start: true }).campaign.startsOn, today)
    assert.equal(make('Belum mulai').campaign.startsOn, null)
    assert.throws(() => make('Sudah lewat', { start: true, endsOn: addDays(today, -1) }), refused(422, 'dates'))
  })
  it('does not start a campaign whose last day has passed', () => {
    const c = make('Lewat', { startsOn: addDays(today, -9), endsOn: addDays(today, -1) }).campaign
    assert.throws(() => campaigns.setStatus(kit.ctx('zero'), c.id, { version: c.version, status: 'active' }), refused(422, 'dates'))
  })
  it('knows where a campaign stands today', () => {
    const phase = (status: 'draft' | 'active', startsOn: string | null, endsOn: string | null) => phaseOf({ status, startsOn, endsOn }, '2026-12-10')
    assert.deepEqual([phase('active', '2026-12-11', null), phase('active', '2026-12-10', '2026-12-10'), phase('active', null, '2026-12-09'), phase('draft', null, null)], ['planned', 'running', 'over', 'draft'])
  })
  it('says that a number is unknown instead of zero', () => {
    const data = make('Tanpa angka', { links: [{ placement: 'email' }] })
    assert.equal(data.values.orders ?? null, null)
    assert.equal(data.values.ad_spend ?? null, null)
    assert.equal(data.campaign.spent, null)
    assert.ok(data.notes.length > 0)
  })
  it('takes a missing ad spend for unknown, and an assigned one as it is', () => {
    const sold = { orders: 4, net_sales: 400_000, ad_spend: 0, campaign_costs: 0, roas: null, cost_per_order: 0 }
    assert.deepEqual(known(sold, undefined), { orders: 4, net_sales: 400_000, ad_spend: null, campaign_costs: null, roas: null, cost_per_order: null, cac: null })
    assert.equal(known(sold, new Set(['ads'])).ad_spend, 0, 'spent earlier, but not in this period')
    const creator = known({ ...sold, campaign_costs: 90_000, cost_per_order: 22_500 }, new Set(['campaign_cost']))
    assert.deepEqual([creator.ad_spend, creator.campaign_costs, creator.cost_per_order], [null, 90_000, 22_500])
    assert.equal(known({ orders: 0, net_sales: 0, contribution: 0 }, undefined).contribution, null, 'nothing sold and nothing assigned is no result')
    assert.equal(known({ orders: 1, net_sales: 9_000, contribution: 0 }, undefined).contribution, 0)
  })
  it('asks for the campaign list to be shared after every change', () => {
    const waiting = () => kit.app.db.get("SELECT count(*) AS n FROM jobs WHERE kind='campaigns.share'")?.n
    make()
    assert.equal(waiting(), 1, 'one job is enough for many changes')
  })
})

describe('numbers', () => {
  const books = booksOf(() => kit)
  const ago = (days: number) => addDays(today, -days)
  /** A campaign that began forty days ago, with one link to our website. */
  const running = (name: string) => {
    const { campaign, links } = kit.at(kit.now - 40 * DAY, () => make(name, { start: true, links: [{ placement: 'email' }] }))
    return { ...campaign, link: links[0] }
  }
  const page = (id: string, span?: { from: string; to: string }) => campaigns.getCampaign(kit.ctx('zero', 'manager'), id, span)
  const inList = (id: string, span?: { from: string; to: string }) => campaigns.listCampaigns(kit.ctx('zero', 'manager'), span).items.find((c) => c.id === id)!
  beforeEach(() => books.clear())
  after(() => books.clear())

  it('divides orders by visits only over the days on which both are known', () => {
    const c = running('Dari kunjungan ke pesanan')
    books.executive(ago(39))
    for (const days of [30, 20, 10, 2, 1]) books.sold(ago(days), 100_000, { campaign: c.id, link: c.link.id })
    books.visits(ago(2), c.link.code, 40)
    books.visits(ago(1), c.link.code, 60)
    const { values, way, links, notes, complete } = page(c.id)
    assert.deepEqual([values.orders, values.visits], [5, 100])
    assert.deepEqual([values.order_rate, links[0].values!.order_rate, inList(c.id).values!.order_rate], [0.02, 0.02, 0.02], 'two orders, not five')
    assert.deepEqual(way, { days: { from: ago(2), to: today }, values: { visits: 100, carts: 0, checkouts: 0, orders: 2 } })
    assert.deepEqual(notes.find((n) => n.text === 'Visits are only known from {day} on.')?.vars, { day: ago(2) })
    assert.equal(complete, false)
  })
  it('calls the days that nobody read unknown, for the campaign, its links and the list', () => {
    const c = running('Sebelum terbaca')
    books.executive(ago(20))
    const early = { from: ago(35), to: ago(25) }
    for (const values of [page(c.id, early).values, page(c.id, early).links[0].values!, inList(c.id, early).values!]) assert.deepEqual([values.orders ?? null, values.net_sales ?? null, values.ad_spend ?? null, values.contribution ?? null], [null, null, null, null])
    const why = 'Sales and costs are only known from {day} on.'
    assert.equal(page(c.id, early).complete, false)
    assert.ok(page(c.id, early).notes.some((n) => n.text === why))
    assert.ok(campaigns.listCampaigns(kit.ctx('zero'), early).notes.some((n) => n.text === why))
    assert.equal(page(c.id, { from: ago(15), to: ago(10) }).values.orders, 0, 'these days were read, so nothing really is nothing')
  })
  it('does not set the costs of this week against orders that stopped arriving', () => {
    const c = running('Setengah terbaca')
    books.executive(ago(39), { orders: kit.now - 5 * DAY })
    books.sold(ago(12), 300_000, { campaign: c.id, link: c.link.id })
    books.spent(ago(10), 100_000, c.id)
    books.spent(ago(1), 900_000, c.id)
    const { values, notes, campaign } = page(c.id)
    assert.deepEqual([values.ad_spend, values.roas, campaign.spent], [100_000, 3, 100_000])
    assert.ok(notes.some((n) => n.text.startsWith('Website orders are only known until {day}.')))
  })
  it('shows a bill that nobody paid yet, and does not count it', () => {
    const c = running('Tagihan')
    books.executive(ago(39))
    books.spent(ago(3), 400_000, c.id)
    books.bill(addDays(today, 9), 900_000, c.code)
    books.bill(addDays(today, 9), 70_000, 'ZERO-9999')
    const { costs, campaign, values } = page(c.id)
    assert.deepEqual(costs.items.map((i) => [i.kind, i.amount, i.counted, i.pending]), [['bill', 900_000, false, true], ['ads', 400_000, true, false]])
    assert.deepEqual([costs.pending, campaign.spent, values.ad_spend], [900_000, 400_000, 400_000])
  })
  it('names the same costs without a campaign as the profit page', () => {
    const c = running('Biaya terbuka')
    books.executive(ago(60))
    books.spent(ago(5), 100_000)
    books.spent(ago(5), 11_000, null, 'zero', { kind: 'tax' })
    books.spent(ago(4), 50_000, null, 'zero', { kind: 'campaign_cost' })
    books.spent(ago(4), 70_000, null, 'zero', { settled: true })
    books.spent(ago(4), 90_000, null, 'zero', { state: 'pending' })
    books.spent(ago(50), 80_000)
    assert.equal(page(c.id).costs.unassigned, 161_000)
    const { spend, ads } = profitPage(kit.ctx('zero', 'manager'), { from: ago(40), to: today }).unassigned!
    assert.deepEqual([spend.amount, ads], [161_000, 111_000], 'and says how much of it went for ads')
    // The card follows the period that somebody chose, like every other number of the page.
    const chosen = [[ago(5), ago(5)], [ago(4), today], [ago(3), today], [ago(60), ago(45)]].map(([from, to]) => ({ from, to }))
    assert.deepEqual(chosen.map((span) => page(c.id, span).costs.unassigned), [111_000, 50_000, 0, 80_000])
    for (const span of chosen) assert.equal(page(c.id, span).costs.unassigned, profitPage(kit.ctx('zero', 'manager'), span).unassigned!.spend.amount, span.from)
  })
  it('says which months are not complete only for the period of the page', () => {
    const c = running('Dompet')
    books.executive(ago(60))
    const months = [ago(35), today].map((day) => day.slice(0, 7))
    for (const month of months) kit.app.db.run("INSERT INTO ex_gaps (id, brand_id, source, month, note, seen_at) VALUES (?, '', 'shopee', ?, 'x', ?)", `wallet:${month}`, month, kit.now)
    const named = (span?: { from: string; to: string }) => page(c.id, span).costs.gaps.map((gap) => gap.month)
    assert.deepEqual([named(), named({ from: ago(2), to: today }), named({ from: ago(35), to: ago(35) })], [[months[1], months[0]], [months[1]], [months[0]]])
  })
  it('keeps the last numbers when somebody takes the connection away, and says so', () => {
    const c = running('Terputus')
    books.executive(ago(39))
    books.sold(ago(10), 300_000, { campaign: c.id })
    const { values, fresh } = page(c.id)
    assert.equal(values.orders, 1)
    assert.deepEqual([fresh.state, fresh.note], ['failed', 'Executive is not connected any more. These are the last numbers that arrived.'])
  })
  it('begins with the first results of ads when they are older than the campaign, so that what somebody saved is there to see', () => {
    const c = kit.at(kit.now - 3 * DAY, () => make('Iklan lebih dulu', { start: true })).campaign
    const other = kit.at(kit.now - 3 * DAY, () => make('Tanpa iklan', { start: true })).campaign
    const type = (day: string, impressions: number) => addNumbers(kit.ctx('zero', 'manager'), { campaignId: c.id, network: 'meta', day, values: { impressions } })
    assert.equal(page(c.id).span.from, ago(3))
    type(ago(1), 700)
    assert.equal(page(c.id).span.from, ago(3), 'later results change nothing')
    type(ago(9), 5000)
    const { span, estimates } = page(c.id)
    assert.deepEqual([span, estimates.ads.impressions, estimates.days], [{ from: ago(9), to: today }, 5700, { from: ago(9), to: ago(1) }])
    assert.equal(page(other.id).span.from, ago(3))
    // A period that somebody chose stays as it is, and one that ends before the campaign still finds what came before.
    assert.equal(page(c.id, { from: ago(3), to: today }).estimates.ads.impressions, 700)
    const early = campaigns.getCampaign(kit.ctx('zero', 'manager'), c.id, { to: ago(5) })
    assert.deepEqual([early.span, early.estimates.ads.impressions], [{ from: ago(9), to: ago(5) }, 5000])
    // Older than the longest period: the page shows as much as it can.
    type(ago(LONGEST + 5), 1)
    assert.deepEqual(page(c.id).span, { from: ago(LONGEST - 1), to: today })
  })
  it('reads a period by the same rules as every other page', () => {
    const c = running('Periode')
    const list = (from: string, to: string) => campaigns.listCampaigns(kit.ctx('zero'), { from, to })
    assert.deepEqual(page(c.id, { from: ago(5), to: addDays(today, 10) }).span, { from: ago(5), to: today })
    assert.deepEqual(list(ago(5), addDays(today, 10)).span, { from: ago(5), to: today })
    assert.throws(() => list(ago(1), ago(5)), /comes after/)
    assert.throws(() => list(addDays(today, 3), addDays(today, 5)), /not started/)
    assert.throws(() => list('kemarin', today), /first and a last day/)
    assert.deepEqual(campaigns.listCampaigns(kit.ctx('zero')).span, { from: ago(89), to: today })
    const forever = kit.at(kit.now - 2000 * DAY, () => make('Selalu')).campaign
    assert.equal(page(forever.id).span.from, ago(LONGEST - 1), 'a campaign that runs for years still opens')
  })
})

describe('links', () => {
  it('makes one link for each placement, each with its own code and name', () => {
    const c = make('Banyak tautan', { landing: { kind: 'page', pageId: 'pg_test_live' } }).campaign
    const coffee = kit.asset('zero', 'zero-coffee')
    const { links } = campaigns.createLinks(kit.ctx('zero'), c.id, {
      links: [
        { placement: 'bio', accountId: 'ac_zero_ig' },
        { placement: 'story', accountId: 'ac_zero_ig', assetId: coffee },
        { placement: 'story', accountId: 'ac_zero_ig', assetId: coffee },
        { placement: 'creator', platform: 'tiktok', label: 'Kreator Tia' },
        { placement: 'other', to: { kind: 'marketplace', url: 'https://shopee.co.id/contoh' } },
        { placement: 'whatsapp', to: { kind: 'whatsapp', phone: '0812 0000 0011', message: 'Halo' } },
      ],
    })
    assert.equal(new Set(links.map((l) => l.code)).size, 6)
    assert.equal(new Set(links.map((l) => l.label)).size, 6)
    assert.equal(links[0].url, `${site}/p/kopi-susu/?utm_source=instagram&utm_medium=bio&utm_campaign=${c.code}&utm_content=zerofoods.demo&mk=${links[0].code}`)
    assert.equal(links[1].utm.content, 'zero-coffee')
    assert.equal(links[2].label, 'Instagram story: zero-coffee 2')
    assert.equal(links[3].utm.content, 'kreator-tia')
    assert.equal(links[4].url, `${site}/go/${links[4].code}`, 'a marketplace drops our fields, so the click is counted on our own website')
    assert.equal(links[5].destUrl, 'https://wa.me/6281200000011?text=Halo')
  })
  it('knows the address of an article on each website', () => {
    const lead = (brand: 'zero' | 'jenang-gemi', pageId: string) => campaigns.createCampaign(kit.ctx(brand), { name: 'Artikel', landing: { kind: 'page', pageId }, links: [{ placement: 'email' }] })
    const zero = lead('zero', 'pg_test_article')
    assert.equal(zero.links[0].destUrl, `${site}/articles/nutrition/label-gula/`)
    assert.equal(zero.campaign.landing?.url, zero.links[0].destUrl)
    assert.equal(zero.pages[0].url, zero.links[0].destUrl)
    assert.equal(publicLink(kit.app, 'zero', zero.links[0].code)?.url, zero.links[0].url)
    assert.equal(lead('jenang-gemi', 'pg_test_artikel').links[0].destUrl, 'https://jenanggemi.com/artikel/label-gula/')
  })
  it('lets the feed send visitors of an offline page home, with the tracking kept', () => {
    const { links } = campaigns.createCampaign(kit.ctx('zero'), { name: 'Pulang', landing: { kind: 'page', pageId: 'pg_test_article' }, links: [{ placement: 'email' }] })
    const row = kit.app.db.get('SELECT * FROM links WHERE id=?', links[0].id)!
    assert.equal(trackingUrl(kit.app, row), links[0].url)
    const home = new URL(trackingUrl(kit.app, { ...row, dest_url: `${site}/` }))
    assert.deepEqual([home.pathname, home.searchParams.get('mk')], ['/', links[0].code])
  })
  it('needs an account of this brand', () => {
    const c = make().campaign
    const add = (link: campaigns.NewLink) => () => campaigns.createLinks(kit.ctx('zero'), c.id, { links: [link] })
    assert.throws(add({ placement: 'bio' }), refused(400))
    assert.throws(add({ placement: 'bio', accountId: 'ac_jg_ig' }), refused(404))
    assert.throws(add({ placement: 'print', assetId: kit.asset('jenang-gemi', 'jg-bowl') }), refused(404))
    assert.throws(add({ placement: 'print', to: { kind: 'page', pageId: 'pg_test_jg' } }), refused(404))
    assert.throws(() => campaigns.createLinks(kit.ctx('zero'), c.id, { links: [] }), refused(400))
    assert.throws(() => campaigns.createLinks(kit.ctx('zero'), c.id, { links: Array.from({ length: 61 }, () => ({ placement: 'print' })) }), refused(400))
  })
  it('keeps the code and the campaign when a link changes', () => {
    const c = make('Ubah', { links: [{ placement: 'bio', accountId: 'ac_zero_ig' }] })
    const link = c.links[0]
    const moved = campaigns.changeLink(kit.ctx('zero'), link.id, { version: link.version, placement: 'story', accountId: 'ac_zero_tt', to: { kind: 'page', pageId: 'pg_test_live' } })
    assert.equal(moved.code, link.code)
    assert.deepEqual([moved.utm.source, moved.utm.medium, moved.utm.campaign], ['tiktok', 'story', c.campaign.code])
    assert.throws(() => campaigns.changeLink(kit.ctx('zero'), link.id, { version: link.version, label: 'Lama' }), refused(409, 'stale'))
    const own = campaigns.changeLink(kit.ctx('zero'), link.id, { version: moved.version, utm: { source: 'Mitra Kami' } })
    assert.equal(own.utm.source, 'mitra-kami')
    assert.equal(campaigns.changeLink(kit.ctx('zero'), link.id, { version: own.version, placement: 'post' }).utm.source, 'mitra-kami', 'what somebody wrote by hand stays')
    assert.throws(() => campaigns.changeLink(kit.ctx('zero'), link.id, { version: own.version + 1, utm: { source: '!!!' } }), refused(400))
    assert.throws(() => campaigns.changeLink(kit.ctx('zero'), link.id, { version: own.version + 1, to: { kind: 'url', url: 'https://jahat.example' } }), refused(422, 'destination'))
  })
  it('deletes only what nobody used', () => {
    const c = make('Hapus', { links: [{ placement: 'email' }, { placement: 'print' }] })
    const [fresh, used] = c.links
    kit.app.db.run("INSERT INTO site_counts (brand_id, day, link_code, event, page_id, n) VALUES ('zero', ?, ?, 'visit', '', 1)", today, used.code)
    assert.throws(() => campaigns.removeLink(kit.ctx('zero'), used.id, { version: used.version }), refused(409, 'used'))
    assert.throws(() => campaigns.removeLink(kit.ctx('zero', 'claude'), fresh.id, { version: fresh.version }), refused(403, 'person-only'))
    campaigns.removeLink(kit.ctx('zero'), fresh.id, { version: fresh.version })
    assert.equal(campaigns.getCampaign(kit.ctx('zero'), c.campaign.id).links.length, 1)
    const off = campaigns.changeLink(kit.ctx('zero'), used.id, { version: used.version, active: false })
    assert.equal(off.active, false)
    assert.equal(publicLink(kit.app, 'zero', used.code), null)
  })
  it('sends a short address only to places that are allowed', () => {
    const c = make('Pendek', { landing: { kind: 'page', pageId: 'pg_test_live' }, links: [{ placement: 'print' }, { placement: 'email', to: { kind: 'page', pageId: 'pg_test_draft' } }, { placement: 'other', to: { kind: 'marketplace', url: 'https://shopee.co.id/contoh' } }] })
    const [print, email, shop] = c.links
    assert.equal(publicLink(kit.app, 'zero', print.code)?.url, print.url)
    assert.equal(publicLink(kit.app, 'jenang-gemi', print.code), null, 'the other website does not know this code')
    assert.equal(publicLink(kit.app, 'zero', 'zzzzzz'), null)
    assert.equal(publicLink(kit.app, 'zero', "' OR 1=1"), null)
    assert.equal(new URL(publicLink(kit.app, 'zero', email.code)!.url).pathname, '/', 'a page that is offline must not end in an error')
    assert.equal(new URL(publicLink(kit.app, 'zero', email.code)!.url).searchParams.get('mk'), email.code)
    assert.equal(publicLink(kit.app, 'zero', shop.code)?.url, 'https://shopee.co.id/contoh')
    kit.app.db.run("UPDATE links SET dest_url='https://jahat.example/' WHERE id=?", shop.id)
    assert.equal(publicLink(kit.app, 'zero', shop.code), null, 'a damaged row leads nowhere')
  })
})

describe('a link that people already use', () => {
  const shop = { kind: 'marketplace' as const, url: 'https://shopee.co.id/contoh' }
  const away = { kind: 'whatsapp' as const, phone: '0899 1111 2222', message: 'Halo' }
  const fresh = (n = 1) => make('Dipakai', { links: Array.from({ length: n }, () => ({ placement: 'other', to: shop })) }).links
  const now = (link: TrackLink) => campaigns.listLinks(kit.ctx('zero'), { q: link.code, off: true }).items[0]
  const change = (who: 'creator' | 'claude' | 'approver', link: TrackLink, what: Omit<campaigns.LinkChange, 'version'>) => campaigns.changeLink(kit.ctx('zero', who), link.id, { version: now(link).version, ...what })
  /** Neither a creator nor an app gets it to another place. An approver does, and puts it back. */
  const belongsToApprovers = (link: TrackLink, also: { switch: boolean }, what: string) => {
    for (const who of ['creator', 'claude'] as const) {
      assert.throws(() => change(who, link, { to: away }), refused(403, 'approver-only'), `${what}: ${who}`)
      if (also.switch) assert.throws(() => change(who, link, { active: false }), refused(403, 'approver-only'), `${what}: ${who}`)
      assert.equal(change(who, link, { label: `Nama dari ${who} ${link.code}`, to: shop, active: true }).destUrl, shop.url, 'the rest stays free')
    }
    assert.equal(publicLink(kit.app, 'zero', link.code)?.url, shop.url, what)
    assert.match(change('approver', link, { to: away }).destUrl, /^https:\/\/wa\.me\//)
    change('approver', link, { to: shop })
  }
  const free = (link: TrackLink) => {
    assert.match(change('claude', link, { to: away, active: false }).destUrl, /^https:\/\/wa\.me\//)
    change('creator', link, { to: shop, active: true })
  }
  const page = (brand: BrandId, button: TrackLink | null, words: string) =>
    pages.createPage(kit.ctx(brand), {
      kind: 'landing', title: `Halaman ${words}`, summary: 'Ringkasan halaman ini.',
      blocks: [
        newBlock('hero', { title: 'Kopi susu', image: { assetId: kit.asset(brand, brand === 'zero' ? 'zero-coffee' : 'zfit-acvs-1'), alt: 'Foto' }, buttons: [button ? newButton('link', button.id, 'Pesan') : newButton('product', 'syrup', 'Beli')] }),
        newBlock('text', { text: words }),
      ],
    } as any)
  const publish = (brand: BrandId, draft: PageFull) => {
    const asked = pages.submitPage(kit.ctx(brand), draft.id, { version: draft.version })
    const approved = pages.approvePage(kit.ctx(brand, 'approver'), draft.id, { version: asked.version, revision: asked.revision })
    return pages.publishPage(kit.ctx(brand, 'approver'), draft.id, { version: approved.version, revision: approved.revision })
  }

  it('stays where a reviewer saw it on a page, from the question on', () => {
    const [button, text, other] = fresh(3)
    const draft = page('zero', button, `Pesan di [sini](/go/${text.code}) ya.`)
    for (const link of [button, text]) {
      free(link)
      assert.throws(() => campaigns.removeLink(kit.ctx('zero'), link.id, { version: now(link).version }), refused(409, 'used'), 'the button would lead nowhere')
    }
    const asked = pages.submitPage(kit.ctx('zero'), draft.id, { version: draft.version })
    for (const link of [button, text]) belongsToApprovers(link, { switch: true }, 'waits for approval')
    pages.approvePage(kit.ctx('zero', 'approver'), draft.id, { version: asked.version, revision: asked.revision })
    for (const link of [button, text]) belongsToApprovers(link, { switch: true }, 'approved')
    const ready = pages.getPage(kit.ctx('zero'), draft.id)
    const online = pages.publishPage(kit.ctx('zero', 'approver'), draft.id, { version: ready.version, revision: ready.revision })
    // A new version without the links changes nothing for the one that people see.
    const next = pages.savePage(kit.ctx('zero', 'claude'), draft.id, { version: online.version, blocks: [newBlock('text', { text: `Lihat [ini](/go/${other.code}).` })] as any })
    assert.equal(next.status, 'draft')
    for (const link of [button, text]) belongsToApprovers(link, { switch: true }, 'online')
    free(other)
  })
  it('knows pages of the other brand on the same website once they are online, and not before', () => {
    const [link] = fresh()
    const draft = page('zfit', null, `Juga di [ZERO](/go/${link.code}).`)
    pages.submitPage(kit.ctx('zfit'), draft.id, { version: draft.version })
    free(link)
    campaigns.removeLink(kit.ctx('zero'), fresh()[0].id, { version: 1 })
    const second = page('zfit', null, `Sekali lagi di [ZERO](/go/${link.code}).`)
    publish('zfit', second)
    belongsToApprovers(link, { switch: true }, 'online at ZFIT')
  })
  it('stays where it was in an approved post, also while that is on hold, and in a live', async () => {
    const [field, caption, stream] = fresh(3)
    const ctx = kit.ctx('zero')
    const { ids } = posts.createPosts(ctx, {
      posts: [
        { accountId: kit.account('zero', 'facebook'), title: 'Kolom', caption: 'Coba', link: field.shortUrl, media: [{ assetId: kit.asset('zero', 'zero-coffee'), alt: 'Kopi' }] },
        { accountId: kit.account('zero', 'instagram'), title: 'Teks', caption: `Pesan di zerofoods.id/go/${caption.code}`, media: [{ assetId: kit.asset('zero', 'zero-coffee'), alt: 'Kopi' }] },
      ],
    })
    for (const link of [field, caption]) free(link)
    for (const [i, link] of [field, caption].entries()) {
      const asked = posts.submitPost(ctx, ids[i], { version: posts.getPost(ctx, ids[i]).version })
      belongsToApprovers(link, { switch: true }, 'waits for approval')
      const approved = posts.approvePost(kit.ctx('zero', 'approver'), ids[i], { version: asked.version, revision: asked.revision })
      belongsToApprovers(link, { switch: true }, 'approved')
      const held = await posts.holdPost(kit.ctx('zero', 'approver'), ids[i], { version: approved.version })
      belongsToApprovers(link, { switch: true }, 'on hold')
      await posts.removePost(kit.ctx('zero', 'approver'), ids[i], { version: held.version })
      free(link)
    }
    const planned = live.planLive(ctx, { accountId: kit.account('zero', 'tiktok'), title: 'Live kopi', startsAt: kit.now + 86_400_000, linkId: stream.id } as any)
    free(stream)
    kit.app.db.run("UPDATE streams SET state='live' WHERE id=?", planned.id)
    belongsToApprovers(stream, { switch: true }, 'live')
  })
  it('leads to the same place for everybody who has opened it before', () => {
    const [link] = fresh()
    kit.app.db.run("INSERT INTO site_counts (brand_id, day, link_code, event, page_id, n) VALUES ('zero', ?, ?, 'handoff', '', 1)", today, link.code)
    belongsToApprovers(link, { switch: false }, 'opened')
    assert.equal(change('creator', link, { active: false }).active, false, 'visitors then land on the home page')
  })
})

describe('who may do what', () => {
  it('keeps brands apart', () => {
    const c = make('Rahasia ZERO', { links: [{ placement: 'print' }] })
    const other = kit.ctx('jenang-gemi', 'manager')
    assert.throws(() => campaigns.getCampaign(other, c.campaign.id), refused(404))
    assert.throws(() => campaigns.getCampaign(other, c.campaign.code), refused(404))
    assert.throws(() => campaigns.changeCampaign(other, c.campaign.id, { version: 1, name: 'Punya saya' }), refused(404))
    assert.throws(() => campaigns.createLinks(other, c.campaign.id, { links: [{ placement: 'print' }] }), refused(404))
    assert.throws(() => campaigns.changeLink(other, c.links[0].id, { version: 1, active: false }), refused(404))
    assert.throws(() => campaigns.removeLink(other, c.links[0].code, { version: 1 }), refused(404))
    assert.equal(campaigns.listCampaigns(other).items.some((one) => one.name === 'Rahasia ZERO'), false)
    assert.equal(campaigns.listLinks(other, { q: 'rahasia' }).items.length, 0)
    const foreign = kit.app.ctx(actorFor('jenang-gemi', 'manager'), 'zero')
    assert.throws(() => campaigns.listCampaigns(foreign), refused(404))
    assert.throws(() => campaigns.createCampaign(foreign, { name: 'Menyusup' }), refused(404))
  })
  it('lets a viewer look, but not touch', () => {
    const viewer = kit.app.ctx({ type: 'user', id: 'us_view', name: 'Tamu', owner: false, memberships: { zero: { role: 'viewer', profit: false } }, sessionId: 's' }, 'zero')
    const c = make().campaign
    assert.equal(campaigns.getCampaign(viewer, c.id).campaign.id, c.id)
    assert.throws(() => campaigns.createCampaign(viewer, { name: 'Tidak boleh' }), refused(403))
    assert.throws(() => campaigns.setStatus(viewer, c.id, { version: c.version, status: 'active' }), refused(403))
  })
  it('gives an agent only what its connection includes', () => {
    const actor = actorFor('zero', 'claude') as Extract<ReturnType<typeof actorFor>, { type: 'agent' }>
    const only = (scopes: typeof actor.scopes) => kit.app.ctx({ ...actor, scopes }, 'zero')
    const c = campaigns.createCampaign(only(['read', 'campaigns.write']), { name: 'Dari Claude' }).campaign
    assert.equal(c.createdBy.type, 'agent')
    assert.equal(c.createdBy.userName, 'Putri')
    assert.throws(() => campaigns.createCampaign(only(['read']), { name: 'Tanpa izin' }), refused(403, 'no-scope'))
    assert.throws(() => campaigns.listCampaigns(only(['campaigns.write'])), refused(403, 'no-scope'))
    const values = campaigns.getCampaign(only(['read']), c.id).values
    assert.equal('contribution' in values, false)
    assert.equal(values.ad_spend ?? null, null)
  })
  it('offers tools that match the rules', async () => {
    const tools = kit.app.tools.list.filter((tool) => /^(campaigns|links)_/.test(tool.name))
    assert.deepEqual(tools.map((tool) => tool.name).sort(), ['campaigns_archive', 'campaigns_change', 'campaigns_create', 'campaigns_get', 'campaigns_list', 'links_change', 'links_create'])
    for (const tool of tools) assert.equal(tool.scope, tool.readOnly ? 'read' : 'campaigns.write')
    const run = async (name: string, args: object): Promise<any> => {
      const tool = kit.app.tools.find(name)!
      assert.equal(validate(tool.input, args), null, name)
      return tool.run(kit.ctx('zero', 'claude'), args)
    }
    const made = await run('campaigns_create', { name: 'Lewat alat', landing: { kind: 'url', url: '/' }, links: [{ placement: 'bio', accountId: 'ac_zero_ig' }] })
    assert.equal(made.status, 'draft')
    assert.match(made.links[0].url, /mk=/)
    const changed = await run('campaigns_change', { campaign: made.code, version: made.version, name: 'Lewat alat dua', status: 'active' })
    assert.deepEqual([changed.name, changed.status], ['Lewat alat dua', 'active'])
    await assert.rejects(run('campaigns_change', { campaign: made.code, version: made.version, name: 'Terlambat' }), refused(409, 'stale'))
    const { links } = await run('links_create', { campaign: made.id, links: [{ placement: 'print' }] })
    assert.equal((await run('links_change', { link: links[0].code, version: 1, active: false })).active, false)
    assert.ok((await run('campaigns_list', { q: 'lewat alat' })).items.length === 1)
  })
})

describe('a post with a tracking link', () => {
  const linksOf = (n: number) => make(`Kopi ${n}`, { links: [{ placement: 'bio', accountId: kit.account('zero', 'instagram') }, { placement: 'print' }] }).links
  const write = async (platform: 'facebook' | 'instagram', link: string, caption = 'Coba sekarang') => {
    const ctx = kit.ctx('zero', 'claude')
    return posts.getPost(ctx, posts.createPosts(ctx, { posts: [{ accountId: kit.account('zero', platform), title: 'Kopi', caption, link, media: [{ assetId: kit.asset('zero', 'zero-coffee'), alt: '' }] }] }).ids[0])
  }
  it('knows its link by the address alone, whoever wrote the post', async () => {
    const [link] = linksOf(1)
    const post = await write('facebook', link.url)
    assert.equal(post.linkId, link.id)
    assert.equal(post.trackingUrl, link.url)
    assert.equal((await write('facebook', `${site}/go/${link.code}`)).linkId, link.id)
    // Another website with our code in its address, another brand, a code that nobody made, and an ordinary address.
    for (const other of [`https://zerofoods.id.contoh.com/?mk=${link.code}`, `https://jenanggemi.com/?mk=${link.code}`, `${site}/?mk=zzzzzz`, `${site}/p/kopi/`]) assert.equal((await write('facebook', other)).linkId, null, other)
  })
  it('stands in the text where people can tap it there, and changes with the link', async () => {
    const [first, second] = linksOf(2)
    const post = await write('facebook', first.url)
    assert.equal(post.caption, `Coba sekarang\n\n${first.url}`)
    assert.equal((await write('instagram', first.url)).caption, 'Coba sekarang')
    assert.equal((await write('facebook', first.url, `Pesan di ${first.url} ya`)).caption, `Pesan di ${first.url} ya`)
    const ctx = kit.ctx('zero', 'claude')
    const other = await posts.revisePost(ctx, post.id, { version: post.version, link: second.url })
    assert.deepEqual([other.caption, other.linkId], [`Coba sekarang\n\n${second.url}`, second.id])
    const renamed = await posts.revisePost(ctx, post.id, { version: other.version, title: 'Nama lain' })
    assert.deepEqual([renamed.caption, renamed.linkId, renamed.revision], [other.caption, second.id, other.revision])
    const without = await posts.revisePost(ctx, post.id, { version: renamed.version, link: '' })
    assert.deepEqual([without.caption, without.linkId], ['Coba sekarang', null])
  })
})

describe('a link that something approved uses', () => {
  const linked = (name: string, more: object = {}) => make(name, { links: [{ placement: 'print', to: { kind: 'url', url: '/lab-tests/' } }], ...more }).links[0]
  /** A post on Facebook, where the link stands in the text, up to its approval. */
  const approved = (link: string, more: object = {}) => {
    const { ids } = posts.createPosts(kit.ctx('zero'), { submit: true, posts: [{ accountId: kit.account('zero', 'facebook'), title: 'Es kopi pagi', caption: 'Coba resepnya', link, media: [{ assetId: kit.asset('zero', 'zero-coffee'), alt: 'Es kopi' }], ...more }] })
    const { version, revision } = posts.getPost(kit.ctx('zero'), ids[0])
    return posts.approvePost(kit.ctx('zero', 'approver'), ids[0], { version, revision })
  }
  const elsewhere = { kind: 'whatsapp' as const, phone: '0899 9999 9999', message: 'halo' }

  it('is redirected or switched off by an approver only', async () => {
    let link = linked('Dipakai posting')
    link = campaigns.changeLink(kit.ctx('zero', 'claude'), link.id, { version: link.version, to: { kind: 'url', url: '/lab-tests/#kopi' } })
    const post = approved(link.shortUrl)
    const before = publicLink(kit.app, 'zero', link.code)!.url
    for (const who of ['creator', 'claude'] as const) {
      assert.throws(() => campaigns.changeLink(kit.ctx('zero', who), link.id, { version: link.version, to: elsewhere }), refused(403, 'approver-only'), who)
      assert.throws(() => campaigns.changeLink(kit.ctx('zero', who), link.id, { version: link.version, active: false }), refused(403, 'approver-only'), who)
    }
    // An app is an app, also when the person behind it may approve.
    const strong = { ...kit.ctx('zero', 'claude') }
    strong.actor = { ...(strong.actor as any), memberships: { zero: { role: 'manager', profit: true } } }
    assert.throws(() => campaigns.changeLink(strong, link.id, { version: link.version, active: false }), refused(403, 'approver-only'))
    assert.equal(publicLink(kit.app, 'zero', link.code)!.url, before)
    assert.throws(() => campaigns.removeLink(kit.ctx('zero'), link.id, { version: link.version }), refused(409, 'used'))
    // What does not change where people end up stays free.
    link = campaigns.changeLink(kit.ctx('zero'), link.id, { version: link.version, label: 'Nama lain' })
    // On hold, the approval still stands.
    await posts.holdPost(kit.ctx('zero', 'approver'), post.id, { version: post.version, note: 'Tunggu stok' })
    assert.throws(() => campaigns.changeLink(kit.ctx('zero'), link.id, { version: link.version, active: false }), refused(403, 'approver-only'))
    const moved = campaigns.changeLink(kit.ctx('zero', 'approver'), link.id, { version: link.version, to: elsewhere })
    assert.equal(moved.uses, 1)
    assert.equal(publicLink(kit.app, 'zero', link.code)!.url, 'https://wa.me/6289999999999?text=halo')
  })
  it('that leads to nothing stops a post before anybody approves it', async () => {
    const off = linked('Mati')
    campaigns.changeLink(kit.ctx('zero'), off.id, { version: off.version, active: false })
    const { ids } = posts.createPosts(kit.ctx('zero'), { posts: [{ accountId: kit.account('zero', 'facebook'), title: 'Tautan mati', caption: `Lihat ${off.shortUrl}.`, media: [{ assetId: kit.asset('zero', 'zero-coffee'), alt: '' }] }] })
    const post = posts.getPost(kit.ctx('zero'), ids[0])
    assert.deepEqual(post.issues.filter((one) => one.level === 'block').map((one) => [one.message, one.vars?.name]), [['The link “{name}” is switched off. Choose another one, or switch it on again.', off.label]])
    assert.throws(() => posts.submitPost(kit.ctx('zero'), post.id, { version: post.version }), refused(422))
    // A page that comes online later is fine. The reviewer reads that it is not there yet.
    const early = linked('Terlalu cepat', { links: [{ placement: 'print', to: { kind: 'page', pageId: 'pg_test_draft' } }] })
    const waits = approved(early.url)
    assert.deepEqual(waits.issues.map((one) => [one.level, one.message]).filter(([, message]) => message.includes('not online')), [['warn', 'The link leads to “{name}”, which is not online. Publish that page before this goes out.']])
    await posts.removePost(kit.ctx('zero', 'approver'), waits.id, { version: waits.version })
  })
  it('that leads to nothing afterwards is on the overview until somebody repairs it', () => {
    const link = linked('Hilang nanti')
    const post = approved(link.url, { scheduledAt: kit.now + 3 * 3_600_000 })
    const about = () => campaignAttention(kit.ctx('zero')).filter((one) => one.key === `lead.off:${link.id}`)
    assert.deepEqual(about(), [])
    const off = campaigns.changeLink(kit.ctx('zero', 'approver'), link.id, { version: link.version, active: false })
    const [said] = about()
    assert.deepEqual([said.level, said.title, said.vars?.title, said.to], ['red', '“{title}” uses the link “{place}”, which is switched off', 'Es kopi pagi', `/review/${post.id}`])
    campaigns.changeLink(kit.ctx('zero', 'approver'), link.id, { version: off.version, active: true })
    assert.deepEqual(about(), [])
  })
})

describe('a campaign with many posts', () => {
  it('counts the views of all of them, and lists the ones closest to now', () => {
    const { campaign } = make('Setahun penuh')
    const ctx = kit.ctx('zero')
    const media = [{ assetId: kit.asset('zero', 'zero-coffee'), alt: '' }]
    const account = { accountId: kit.account('zero', 'facebook'), caption: 'Setiap hari satu', media }
    const past = Array.from({ length: 70 }, (_, i) => i).flatMap((i) => (i % 20 ? [] : [posts.createPosts(ctx, { campaignId: campaign.id, posts: Array.from({ length: Math.min(20, 70 - i) }, (_, n) => ({ ...account, title: `Hari ke-${i + n}` })) }).ids])).flat()
    for (const [i, id] of past.entries()) {
      kit.app.db.run("UPDATE posts SET status='approved', delivery='live', live_at=? WHERE id=?", kit.now - (i + 1) * DAY, id)
      kit.app.db.run("INSERT INTO metric_points (brand_id, subject, subject_id, metric, kind, day, value, source, read_at) VALUES ('zero', 'post', ?, 'views', 'total', ?, 100, 'buffer', ?)", id, today, kit.now)
    }
    const [soon] = posts.createPosts(ctx, { campaignId: campaign.id, posts: [{ ...account, title: 'Besok', scheduledAt: kit.now + DAY }] }).ids
    const data = campaigns.getCampaign(ctx, campaign.id)
    assert.equal(data.estimates.posts.views, 7_000)
    assert.deepEqual([data.posts.length, data.postCount], [60, 71])
    const shown = new Set(data.posts.map((p) => p.id))
    assert.ok(shown.has(soon) && past.slice(0, 59).every((id) => shown.has(id)), 'what is planned and what is newest')
    for (const id of [...past, soon]) kit.app.db.run('UPDATE posts SET deleted_at=? WHERE id=?', kit.now, id)
    assert.deepEqual([campaigns.getCampaign(ctx, campaign.id).postCount, campaigns.getCampaign(ctx, campaign.id).estimates.posts], [0, {}])
  })
})

describe('the demo', () => {
  it('uses codes that are allowed and never the same one twice', () => {
    const codes = Object.values(LINK_CODE)
    assert.ok(codes.every(isLinkCode))
    assert.equal(new Set(codes).size, codes.length)
    const keys = PLANS.flatMap((plan) => plan.links.map((link) => link.key))
    assert.deepEqual([...keys].sort(), Object.keys(LINK_CODE).sort())
    for (const plan of PLANS) assert.ok(plan.links.length >= 3 && plan.links.length <= 8, plan.name)
  })
  it('fills the dashboard and shows what needs a person', async () => {
    await seedCampaigns(kit)
    await seedCampaigns(kit)
    const c = campaigns.getCampaign(kit.ctx('zero', 'manager'), 'ca_zero_kopi')
    assert.equal(c.links.length, 8)
    assert.equal(c.links.find((l) => l.id === linkId('zero_kopi_bio'))?.code, LINK_CODE.zero_kopi_bio)
    const steps = ['visit', 'product', 'cart', 'checkout'].map((event) => kit.app.db.get("SELECT sum(n) AS n FROM site_counts WHERE link_code=? AND event=?", LINK_CODE.zero_kopi_bio, event)!.n)
    assert.ok(steps.every((n, i) => n > 0 && (i === 0 || n < steps[i - 1])), steps.join(' > '))
    // What its ads claim came in as a file of the ads manager, by the same way as a real one.
    assert.deepEqual([c.estimates.networks, c.estimates.typedAds, c.estimates.sources], [['meta'], [], ['file']])
    assert.ok(c.activity.some((e) => e.action === 'metrics.imported' && e.note === 'Meta-Ads-Manager-campaigns-by-day.csv'))
    const keys = campaignAttention(kit.ctx('jenang-gemi', 'manager')).map((one) => one.key)
    assert.ok(keys.includes('campaign.over:ca_jg_klepon'), keys.join(', '))
  })
  it('reminds of a link that leads to a page that is not online', () => {
    const c = make('Halaman mati', { start: true, landing: { kind: 'page', pageId: 'pg_test_draft' }, links: [{ placement: 'print' }] }).campaign
    const bare = make('Tanpa tautan', { start: true }).campaign
    const keys = campaignAttention(kit.ctx('zero')).map((one) => one.key)
    assert.ok(keys.includes(`campaign.page:${c.id}`))
    assert.ok(keys.includes(`campaign.links:${bare.id}`))
  })
})

describe('words', () => {
  const folder = new URL('../../client/features/campaigns/', import.meta.url)
  const sources = readdirSync(folder).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(new URL(f, folder), 'utf8'))
  const server = ['service', 'attention'].map((f) => readFileSync(new URL(`../../server/modules/campaigns/${f}.ts`, import.meta.url), 'utf8'))
  const rules = readFileSync(new URL('../../shared/links.ts', import.meta.url), 'utf8')
  const missing = (texts: Iterable<string>) => [...new Set(texts)].filter((text) => !indonesian[text])
  const unquote = (raw: string) => raw.replace(/\\'/g, "'")
  it('has every text of these screens in Indonesian', () => {
    const texts = sources.flatMap((code) => [...code.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)+)'/g), ...code.matchAll(/\btn\([^,]+,\s*'((?:[^'\\]|\\.)+)',\s*'((?:[^'\\]|\\.)+)'/g)].flatMap((m) => m.slice(1).map(unquote)))
    assert.deepEqual(missing(texts), [])
  })
  it('has every refusal of the server in Indonesian', () => {
    const texts = [
      ...server.flatMap((code) => [...code.matchAll(/\bcheck\([^\n]*?,\s*'((?:[^'\\]|\\.)+\.)'/g), ...code.matchAll(/new Problem\(\d+, '((?:[^'\\]|\\.)+)'/g), ...code.matchAll(/(?:text|title|note|action): '((?:[^'\\]|\\.)+)'/g)].map((m) => unquote(m[1]))),
      ...[...rules.matchAll(/\bno\('((?:[^'\\]|\\.)+)'/g)].map((m) => unquote(m[1])),
    ]
    assert.ok(texts.length > 40, String(texts.length))
    assert.deepEqual(missing(texts), [])
  })
})
