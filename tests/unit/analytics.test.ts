import { createHmac } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { actorFor, openSeed, type Seed } from '../../dev/seed/kit.ts'
import { booksOf } from './books.kit.ts'
import type { Ctx } from '../../server/core/ctx.ts'
import { Problem } from '../../server/core/errors.ts'
import { seal } from '../../server/core/seal.ts'
import { accept } from '../../server/core/tools.ts'
import type { BrandId } from '../../shared/brands.ts'
import { DAY, HOUR, addDays, at, dayOf, type Day } from '../../shared/time.ts'
import { ACCOUNT_KEYS, comparison, median } from '../../shared/analytics.ts'
import { METRICS, METRIC_KEYS, ratio, type MetricKey } from '../../shared/metrics.ts'
import { FormulaError, formulaNotes, parseFormula, runFormula } from '../../shared/formula.ts'
import { percent, plain } from '../../shared/money.ts'
import { dateOrder, decimalMark, decodeText, momentIn, readCsv, readDate, readDuration, readNumber, toCsv } from '../../shared/csv.ts'
import type { ImportSettings } from '../../shared/imports.ts'
import { againstUsual, cellsOf, postValues, saveCoverage, savePoints, siteValues } from '../../server/modules/metrics/facade.ts'
import { growthOf } from '../../server/modules/metrics/grid.ts'
import { report, saveStrip, series } from '../../server/modules/metrics/service.ts'
import { content, lives, postReport, works } from '../../server/modules/metrics/content.ts'
import { addCustom, changeCustom, listCustom, mixesChannels, ownPart, testFormula, valuesOf } from '../../server/modules/metrics/custom.ts'
import { ask, buckets, definitions } from '../../server/modules/metrics/question.ts'
import { listImports, previewImport, saveImport, template, undoImport } from '../../server/modules/metrics/import.ts'
import { guessRole, unstack } from '../../server/modules/metrics/table.ts'
import { exportCsv } from '../../server/modules/metrics/export.ts'
import { addNumbers } from '../../server/modules/metrics/manual.ts'
import { attention } from '../../server/modules/metrics/attention.ts'
import { assign } from '../../server/modules/metrics/match.ts'
import { word } from '../../server/modules/metrics/words.ts'
import { rateOf } from '../../server/modules/metrics/scope.ts'
import { due } from '../../server/modules/metrics/collect/net.ts'
import { readMetrics } from '../../server/modules/metrics/collect/buffer.ts'
import { renewWith } from '../../server/modules/metrics/collect/keys.ts'
import { readAccount, readNow, sources } from '../../server/modules/metrics/collect/run.ts'
import { overview } from '../../server/modules/overview/service.ts'
import { getCampaign } from '../../server/modules/campaigns/service.ts'
import { moneyOfBrand } from '../../server/modules/profit/facade.ts'

type Who = Parameters<typeof actorFor>[1]
const NOW = at('2026-12-28', '15:00')
const ZERO = { ig: 'ac_zero_ig', tt: 'ac_zero_tt', fb: 'ac_zero_fb', yt: 'ac_zero_yt' }

let home: string
let kit: Seed
let outside: Server
/** What the stand-in networks answer. Each test puts its own answers here. */
let answers: (path: string, params: URLSearchParams, body: any, req: IncomingMessage) => { status?: number; headers?: Record<string, string>; body: unknown }
let asked: string[] = []
const realError = console.error

const ctx = (brand: BrandId = 'zero', who: Who = 'manager'): Ctx => kit.app.ctx(actorFor(brand, who), brand)
const db = () => kit.app.db
function refuses(work: () => unknown, code: number | RegExp) {
  assert.throws(work, (error: unknown) => {
    assert.ok(error instanceof Problem, String((error as Error)?.stack ?? error))
    if (typeof code === 'number') assert.equal(error.status, code, error.message)
    else assert.match(error.message, code)
    return true
  })
}

/** Numbers of an account, one per day from `from` on. null is a day that nobody reported. */
function days(account: string, metric: string, from: Day, values: (number | null)[], { kind = 'day', part = false, brand = 'zero' as BrandId, source = 'test' }: { kind?: 'day' | 'total'; part?: boolean; brand?: BrandId; source?: string } = {}) {
  const list = values.map((value, i) => ({ day: addDays(from, i), value })).filter((v): v is { day: Day; value: number } => v.value !== null)
  savePoints(ctx(brand, 'system'), source, list.map(({ day, value }) => ({ subject: 'account', subjectId: account, accountId: account, metric, kind, day, value })))
  saveCoverage(ctx(brand, 'system'), account, source, list.map(({ day }) => ({ day, part })))
}
let made = 0
type PostInput = { account?: string; brand?: BrandId; format?: string; live?: number; title?: string; caption?: string; url?: string; external?: string; campaign?: string | null }
function post({ account = ZERO.ig, brand = 'zero', format = 'reel', live = NOW - 5 * DAY, title = `Posting ${++made}`, caption = '', url = '', external = '', campaign = null }: PostInput = {}): string {
  const id = `po_${String(++made).padStart(16, '0')}`
  db().run(
    `INSERT INTO posts (id, brand_id, set_id, account_id, format, title, caption, status, digest, delivery, live_at, live_url, external_id, campaign_id, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', 'x', 'live', ?, ?, ?, ?, '{}', ?, ?)`,
    id, brand, id, account, format, title, caption, live, url, external || null, campaign, live, live,
  )
  return id
}
/** What a post had collected on each of these days since it went live: { 1: 100, 7: 900 }. */
function collected(id: string, metric: string, values: Record<number, number>, brand: BrandId = 'zero') {
  const row = db().get('SELECT account_id, live_at FROM posts WHERE id=?', id)!
  savePoints(ctx(brand, 'system'), 'test', Object.entries(values).map(([age, value]) => ({ subject: 'post', subjectId: id, accountId: row.account_id, metric, kind: 'total', day: addDays(dayOf(row.live_at), Number(age)), value })))
}
function campaign(name: string, code: string, brand: BrandId = 'zero'): string {
  const id = `ca_${String(++made).padStart(16, '0')}`
  db().run("INSERT INTO campaigns (id, brand_id, seq, code, name, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', '{}', ?, ?)", id, brand, made, code, name, NOW, NOW)
  return id
}
function link(campaignId: string, code: string, account: string | null, brand: BrandId = 'zero'): string {
  const id = `li_${String(++made).padStart(16, '0')}`
  db().run("INSERT INTO links (id, brand_id, campaign_id, code, label, placement, account_id, dest_kind, dest_url, utm_source, utm_medium, utm_campaign, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'Bio', 'bio', ?, 'url', 'https://example.com/', 'instagram', 'social', 'x', '{}', ?, ?)", id, brand, campaignId, code, account, NOW, NOW)
  return id
}
function live(start: number, title: string, linkId: string | null, account = ZERO.tt): string {
  const id = `st_${++made}`
  db().run("INSERT INTO streams (id, brand_id, account_id, title, link_id, starts_at, started_at, ended_at, state, created_by, created_at, updated_at) VALUES (?, 'zero', ?, ?, ?, ?, ?, ?, 'ended', '{}', ?, ?)", id, account, title, linkId, start, start, start + HOUR, NOW, NOW)
  return id
}
const { executive, sold, spent, visits, clear } = booksOf(() => kit)
const file = (...rows: string[]) => Buffer.from(rows.join('\r\n') + '\r\n')
const bring = (bytes: Buffer, name: string, wish: Partial<ImportSettings> = {}, who: Who = 'manager', brand: BrandId = 'zero') => {
  const look = previewImport(ctx(brand, who), bytes, name, wish)
  return saveImport(ctx(brand, who), bytes, name, look.settings)
}
const point = (subject: string, id: string, metric: string, day: Day): number | null => db().get<{ value: number }>('SELECT value FROM metric_points WHERE subject=? AND subject_id=? AND metric=? AND day=?', subject, id, metric, day)?.value ?? null

before(async () => {
  outside = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      const url = new URL(req.url!, 'http://x')
      asked.push(url.pathname + url.search)
      const text = Buffer.concat(chunks).toString()
      const answer = answers(url.pathname, url.searchParams, text ? JSON.parse(text) : null, req)
      res.writeHead(answer.status ?? 200, { 'Content-Type': 'application/json', ...answer.headers }).end(JSON.stringify(answer.body))
    })
  })
  await new Promise<void>((done) => outside.listen(0, '127.0.0.1', done))
  const there = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`
  home = mkdtempSync(join(tmpdir(), 'zfm-analytics-'))
  kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, APP_ORIGIN: 'http://localhost:4549', ENDPOINT_BUFFER: `${there}/buffer`, ENDPOINT_META: there + '/meta', ENDPOINT_YOUTUBE: there + '/yt', ENDPOINT_YOUTUBE_ANALYTICS: there + '/yta', ENDPOINT_TIKTOK: there + '/tt' }, NOW)
})
after(async () => {
  console.error = realError
  await new Promise<void>((done) => outside.close(() => done()))
  db().raw.close()
  rmSync(home, { recursive: true, force: true })
})
beforeEach(() => {
  asked = []
  answers = () => ({ status: 500, body: {} })
  for (const table of ['metric_points', 'metric_coverage', 'sync_runs', 'custom_metrics', 'streams', 'links', 'posts', 'campaigns', 'jobs']) db().run(`DELETE FROM ${table}`)
  db().run("DELETE FROM settings WHERE name LIKE 'strip:%' OR name LIKE 'undo:%' OR name LIKE 'metrics:%'")
  clear()
  db().run('UPDATE accounts SET connection_id=NULL, external_id=NULL, archived_at=NULL')
  db().run('DELETE FROM connections')
  db().run('DELETE FROM limits WHERE 1')
})

describe('periods', () => {
  it('compares whole months with whole months, also over short ones and the turn of the year', () => {
    assert.deepEqual(comparison({ from: '2026-03-01', to: '2026-03-31' }, 'before'), { from: '2026-02-01', to: '2026-02-28' })
    assert.deepEqual(comparison({ from: '2027-01-01', to: '2027-01-31' }, 'before'), { from: '2026-12-01', to: '2026-12-31' })
    assert.deepEqual(comparison({ from: '2026-10-01', to: '2026-12-31' }, 'before'), { from: '2026-07-01', to: '2026-09-30' })
    assert.deepEqual(comparison({ from: '2026-02-01', to: '2026-02-28' }, 'before'), { from: '2026-01-01', to: '2026-01-31' })
  })
  it('compares a month that is still running with the same days of the month before', () => {
    assert.deepEqual(comparison({ from: '2026-12-01', to: '2026-12-27' }, 'before'), { from: '2026-11-01', to: '2026-11-27' })
    assert.deepEqual(comparison({ from: '2026-03-01', to: '2026-03-30' }, 'before'), { from: '2026-02-01', to: '2026-02-28' })
  })
  it('compares everything else with the same number of days just before, or a year earlier', () => {
    assert.deepEqual(comparison({ from: '2026-12-22', to: '2026-12-28' }, 'before'), { from: '2026-12-15', to: '2026-12-21' })
    // The last 28 days, on a day on which they begin with the month.
    assert.deepEqual(comparison({ from: '2026-12-01', to: '2026-12-28' }, 'before'), { from: '2026-11-03', to: '2026-11-30' })
    assert.deepEqual(comparison({ from: '2028-02-01', to: '2028-02-29' }, 'year'), { from: '2027-02-01', to: '2027-02-28' })
    assert.deepEqual(comparison({ from: '2026-12-22', to: '2026-12-28' }, 'year'), { from: '2025-12-22', to: '2025-12-28' })
    assert.equal(comparison({ from: '2026-12-22', to: '2026-12-28' }, 'none'), null)
  })
  it('cuts a period into months without losing a day', () => {
    assert.deepEqual(buckets({ from: '2026-10-15', to: '2026-12-03' }, 'month'), [{ from: '2026-10-15', to: '2026-10-31' }, { from: '2026-11-01', to: '2026-11-30' }, { from: '2026-12-01', to: '2026-12-03' }])
  })
  it('refuses a period that makes no sense and ends a running one today', () => {
    refuses(() => report(ctx(), { from: '2026-12-10', to: '2026-12-01' }), /comes after/)
    refuses(() => report(ctx(), { from: '2027-02-01', to: '2027-02-02' }), /not started/)
    refuses(() => report(ctx(), { from: '2020-01-01', to: '2026-12-01' }), /shorter period/)
    assert.equal(report(ctx(), { from: '2026-12-01', to: '2026-12-31' }).period.to, '2026-12-28')
  })
})

describe('adding up', () => {
  const span = { from: '2026-12-01', to: '2026-12-04', compare: 'none' as const }
  it('adds what may be added, and says which days and accounts are in it', () => {
    days(ZERO.ig, 'views', '2026-12-01', [100, 200, 300, 400])
    days(ZERO.tt, 'views', '2026-12-01', [10, null, 30, null])
    const { totals, accounts } = report(ctx(), span)
    assert.equal(totals.views.value, 1040)
    assert.deepEqual(totals.views.from, [ZERO.ig, ZERO.tt])
    assert.equal(totals.views.days, 6)
    assert.equal(totals.views.of, 16)
    assert.equal(accounts.find((a) => a.id === ZERO.tt)!.known, 2)
    assert.equal(accounts.find((a) => a.id === ZERO.tt)!.of, 4)
  })
  it('never adds people: the highest single day, or the number of the network for the whole period', () => {
    days(ZERO.ig, 'reach', '2026-12-01', [80, 90, 70, 60])
    days(ZERO.fb, 'reach', '2026-12-01', [50, 40, 95, 20])
    const best = report(ctx(), span).totals.reach
    assert.equal(best.value, 95)
    assert.equal(best.how, 'best')
    assert.deepEqual(best.best, { account: ZERO.fb, day: '2026-12-03' })
    const week = { from: '2026-12-08', to: '2026-12-14', compare: 'before' as const }
    days(ZERO.ig, 'reach:7', '2026-12-14', [210])
    days(ZERO.ig, 'reach:7', '2026-12-07', [200])
    const own = report(ctx(), week).totals.reach
    assert.equal(own.value, 210)
    assert.equal(own.how, 'period')
    assert.equal(own.before, 200)
  })
  it('does not compare the best day with a number for a whole period', () => {
    days(ZERO.ig, 'reach', '2026-11-24', [80, 90, 70, 60, 50, 40, 30])
    days(ZERO.ig, 'reach:7', '2026-12-07', [210])
    const cell = report(ctx(), { from: '2026-12-01', to: '2026-12-07' }).totals.reach
    assert.equal(cell.value, 210)
    assert.equal(cell.before, null)
    assert.equal(cell.fair, null)
  })
  it('never reaches fewer people in a longer period: it holds the days that the network counted as one', () => {
    days(ZERO.ig, 'reach', '2026-11-29', Array(30).fill(900))
    days(ZERO.ig, 'reach:28', '2026-12-26', [40_000, 41_000, 42_000])
    days(ZERO.ig, 'reach:28', '2026-11-26', [43_000, 39_000, 38_000])
    days(ZERO.ig, 'reach:7', '2026-12-26', [12_000, 12_500, 13_000])
    const of = (from: Day, to: Day) => report(ctx(), { from, to }).totals.reach
    const month = of('2026-12-01', '2026-12-28')
    assert.deepEqual([month.value, month.how], [42_000, 'period'])
    const longer = of('2026-11-29', '2026-12-28')
    assert.deepEqual([longer.value, longer.how, longer.best], [42_000, 'best', { account: ZERO.ig, day: '2026-12-28', days: 28 }])
    assert.deepEqual([longer.fair!.now, longer.fair!.before], [42_000, 43_000])
    // Seven days inside nine: more than the best single day. And seven days are never compared with one.
    const nine = of('2026-12-20', '2026-12-28')
    assert.deepEqual([nine.value, nine.best!.days, nine.fair], [13_000, 7, null])
    // The number of seven days that began before this period says nothing about it.
    assert.equal(of('2026-12-22', '2026-12-25').value, 900)
  })
  it('keeps unknown apart from zero', () => {
    days(ZERO.ig, 'saves', '2026-12-01', [0, 0, 0, 0])
    const { totals } = report(ctx(), span)
    assert.equal(totals.saves.value, 0)
    assert.equal(totals.shares.value, null)
    // Facebook has no saves at all, so it is not a gap.
    assert.ok(totals.saves.silent.includes(ZERO.fb))
    const line = series(ctx(), span, 'saves').accounts
    assert.deepEqual(line.map((l) => l.values), [[0, 0, 0, 0]])
    days(ZERO.tt, 'views', '2026-12-01', [5, null, 0, 7])
    assert.deepEqual(series(ctx(), { ...span, accounts: [ZERO.tt] }, 'views').accounts[0].values, [5, null, 0, 7])
  })
  it('works rates out from sums, and only over accounts and days that know both parts', () => {
    days(ZERO.ig, 'views', '2026-12-01', [1000, 10, 500, 500])
    days(ZERO.ig, 'interactions', '2026-12-01', [10, 5, null, null])
    // Views without interactions must not make the rate smaller.
    days(ZERO.yt, 'views', '2026-12-01', [90_000, 90_000, 90_000, 90_000])
    const cell = report(ctx(), span).totals.engagement
    assert.equal(cell.value, 15 / 1010)
    assert.deepEqual(cell.from, [ZERO.ig])
    assert.notEqual(cell.value, (10 / 1000 + 5 / 10) / 2)
  })
  it('knows a rate as soon as its parts are known, also on a network that reports no rate itself', () => {
    // A file from Facebook with impressions and link clicks. Its views have no clicks, and Instagram has no impressions.
    bring(file('Date,Impressions,Link clicks', '2026-12-01,1000,20', '2026-12-02,3000,20', '2026-12-03,5000,'), 'fb.csv', { accountId: ZERO.fb })
    days(ZERO.ig, 'clicks', '2026-12-01', [500, 500, 500, 500])
    const { totals, accounts } = report(ctx(), span)
    assert.deepEqual([totals.ctr.value, totals.ctr.from, totals.ctr.days], [40 / 4000, [ZERO.fb], 2])
    assert.equal(accounts.find((a) => a.id === ZERO.fb)!.cells.ctr!.value, 40 / 4000)
    assert.deepEqual(series(ctx(), { ...span, accounts: [ZERO.fb] }, 'ctr').accounts[0].values, [0.02, 20 / 3000, null, null])
    const own = addCustom(ctx(), { name: 'Klik per tayangan', formula: 'clicks / impressions' })
    assert.equal(report(ctx(), span).totals[own.id].value, 40 / 4000)
  })
  it('says nothing about an account that the filters leave out, not even “0 posts”', () => {
    post({ live: at('2026-12-02', '10:00') })
    const posts = (ask: object) => report(ctx(), { ...span, ...ask }).accounts.map((a) => a.posts)
    assert.deepEqual(posts({}), [1, 0, 0, 0])
    assert.deepEqual(posts({ accounts: [ZERO.ig, ZERO.fb] }), [1, null, 0, null])
  })
  it('leaves a day out of the interactions when one of its kinds is missing, and does not wait for a kind that came only once', () => {
    days(ZERO.fb, 'likes', '2026-12-01', [10, 10, 10, 10])
    days(ZERO.fb, 'comments', '2026-12-01', [2, null, 2, 2])
    days(ZERO.fb, 'shares', '2026-12-04', [50])
    const found = report(ctx(), { from: '2026-12-01', to: '2026-12-04', accounts: [ZERO.fb], compare: 'none' }).totals.interactions
    assert.deepEqual([found.value, found.days], [36, 3])
  })
  it('adds likes, comments, shares and saves when a network has no number for all interactions', () => {
    days(ZERO.tt, 'likes', '2026-12-01', [10, 20])
    days(ZERO.tt, 'comments', '2026-12-01', [1, 2])
    assert.equal(report(ctx(), span).totals.interactions.value, 33)
    // Likes alone are not all the interactions.
    days(ZERO.yt, 'likes', '2026-12-01', [500, 500])
    assert.equal(report(ctx(), { ...span, accounts: [ZERO.yt] }).totals.interactions.value, null)
  })
  it('compares only days that both periods know', () => {
    days(ZERO.ig, 'views', '2026-12-01', [100, 100, 100, 100, 100, 100])
    days(ZERO.ig, 'views', '2026-11-25', [50, 50, null, 50, 50, 50])
    const cell = report(ctx(), { from: '2026-12-01', to: '2026-12-06' }).totals.views
    // 1 to 6 December is a running month and is measured against 1 to 6 November, which nobody reported.
    assert.equal(cell.fair, null)
    const own = report(ctx(), { from: '2026-12-02', to: '2026-12-06' }).totals.views
    assert.equal(own.value, 500)
    // 27 November is unknown, so 2 December is left out of the change as well.
    assert.equal(own.before, 250)
    assert.deepEqual(own.fair, { now: 400, before: 250, days: 4, all: false })
  })
  it('does not call an unfinished day a loss', () => {
    days(ZERO.ig, 'views', '2026-12-21', [100, 100, 100, 100, 100, 100, 100])
    days(ZERO.ig, 'views', '2026-12-28', [3], { part: true })
    days(ZERO.ig, 'views', '2026-12-13', [100, 100, 100, 100, 100, 100, 100, 100])
    const cell = report(ctx(), { from: '2026-12-21', to: '2026-12-28' }).totals.views
    assert.equal(cell.value, 703)
    assert.deepEqual(cell.fair, { now: 700, before: 700, days: 7, all: false })
    const line = series(ctx(), { from: '2026-12-21', to: '2026-12-28', accounts: [ZERO.ig] }, 'views')
    assert.equal(line.accounts[0].openFrom, 7)
  })
  it('leaves a gap in the common line when one account is missing', () => {
    days(ZERO.ig, 'views', '2026-12-01', [100, 100, 100, 100])
    days(ZERO.tt, 'views', '2026-12-01', [10, null, 10, 10])
    const line = series(ctx(), span, 'views')
    assert.deepEqual(line.together!.values, [110, null, 110, 110])
    assert.deepEqual(line.missing, { '2026-12-02': ['TikTok'] })
  })
})

describe('numbers that only lives have', () => {
  const span = { from: '2026-12-01', to: '2026-12-14', compare: 'before' as const }
  const by = { type: 'user', id: 'sari', name: 'Sari' }
  /** A live of one hour with what the platform or a person said about it. */
  const aired = (day: Day, results: Record<string, number>, account = ZERO.tt, typed = false) => {
    const id = live(at(day, '19:00'), 'Live', null, account)
    db().run('UPDATE streams SET results=? WHERE id=?', JSON.stringify(Object.fromEntries(Object.entries(results).map(([key, value]) => [key, typed ? { value, source: 'person', by } : { value, source: 'test' }]))), id)
    return id
  }
  it('adds up time on air and claims, and takes the highest live for viewers', () => {
    aired('2026-12-02', { live_viewers: 1800, live_peak: 130, est_orders: 20, est_sales: 1_900_000 }, ZERO.tt, true)
    aired('2026-12-09', { live_viewers: 700, live_peak: 180, est_orders: 5, est_sales: 400_000 })
    aired('2026-12-10', { live_peak: 60 }, ZERO.yt)
    const { totals } = report(ctx(), span)
    assert.deepEqual(['live_viewers', 'live_peak', 'live_minutes', 'est_orders', 'est_sales'].map((k) => totals[k].value), [1800, 180, 3 * HOUR, 25, 2_300_000])
    assert.deepEqual([totals.live_peak.how, totals.live_peak.best], ['top', { account: ZERO.tt, day: '2026-12-09' }])
    // The same person can watch two lives, so this is at least what the best one had.
    assert.deepEqual([totals.live_viewers.how, totals.live_viewers.lives], ['best', { known: 2, all: 3 }])
    // YouTube has no shop, so its live does not lack orders.
    assert.deepEqual([totals.est_orders.lives, totals.est_orders.typed], [{ known: 2, all: 2 }, [ZERO.tt]])
    assert.equal(report(ctx(), { ...span, accounts: [ZERO.yt] }).totals.est_orders.value, null)
    assert.equal(report(ctx(), { ...span, accounts: [ZERO.yt] }).totals.live_peak.value, 60)
    // A period without a live knows nothing about lives. That is not zero.
    assert.deepEqual([report(ctx(), { from: '2026-12-03', to: '2026-12-05' }).totals.live_peak.value, report(ctx(), { from: '2026-12-03', to: '2026-12-05' }).totals.live_minutes.lives], [null, { known: 0, all: 0 }])
  })
  it('compares lives with lives that have the number too, and draws them on their day', () => {
    aired('2026-11-10', { est_orders: 10, live_peak: 100 })
    aired('2026-12-02', { est_orders: 15, live_peak: 150 })
    const { totals } = report(ctx(), span)
    assert.deepEqual([totals.est_orders.before, totals.est_orders.fair!.now, totals.est_orders.fair!.before], [10, 15, 10])
    aired('2026-12-03', {})
    assert.deepEqual([report(ctx(), span).totals.est_orders.value, report(ctx(), span).totals.est_orders.fair], [15, null])
    const line = series(ctx(), { ...span, to: '2026-12-05' }, 'est_orders')
    // Nothing was sold live on a day without a live. On the day of a live that nobody wrote down it is not known.
    assert.deepEqual(line.accounts[0].values, [0, 15, null, 0, 0])
    assert.deepEqual(line.missing, { '2026-12-03': ['TikTok'] })
    assert.deepEqual(series(ctx(), { ...span, to: '2026-12-05' }, 'live_peak').accounts[0].values, [null, 150, null, null, null])
  })
  it('works in own formulas, over the lives that know every part', () => {
    aired('2026-12-02', { est_orders: 20, est_sales: 2_000_000 })
    aired('2026-12-03', { est_orders: 30 })
    const own = addCustom(ctx(), { name: 'Nilai per pesanan live', formula: 'est_sales / est_orders', unit: 'idr' })
    const cell = report(ctx(), span).totals[own.id]
    assert.deepEqual([cell.value, cell.lives], [100_000, { known: 1, all: 2 }])
    assert.deepEqual(testFormula(ctx(), { ...span, formula: 'est_sales / est_orders' }).parts, [{ key: 'est_sales', value: 2_000_000 }, { key: 'est_orders', value: 20 }])
    assert.deepEqual(series(ctx(), { ...span, to: '2026-12-04' }, own.id).together!.values, [null, 100_000, null, null])
    // With numbers of accounts only those count that have both.
    days(ZERO.tt, 'views', '2026-12-01', Array(14).fill(1000))
    days(ZERO.ig, 'views', '2026-12-01', Array(14).fill(9000))
    assert.equal(testFormula(ctx(), { ...span, formula: 'est_orders / views' }).value, 50 / 14_000)
    assert.deepEqual(testFormula(ctx(), { ...span, formula: 'est_orders / views' }).silent.find((s) => s.account.startsWith('Instagram'))!.lacks, ['est_orders'])
  })
  it('divides by the minutes on air, for people and for apps', () => {
    db().run('UPDATE streams SET ended_at=? WHERE id=?', at('2026-12-02', '19:47'), aired('2026-12-02', { est_sales: 1_932_000 }))
    const formula = 'est_sales / live_minutes * 60'
    const own = addCustom(ctx(), { name: 'Penjualan per jam live', formula, unit: 'idr' })
    const hour = (1_932_000 / 47) * 60
    const same = (value: number | null) => assert.ok(value !== null && Math.abs(value - hour) < 1e-6, String(value))
    same(report(ctx(), span).totals[own.id].value)
    same(series(ctx(), span, own.id).together!.values[1])
    same(testFormula(ctx(), { ...span, formula }).value)
    // The page shows the time as a time. An app reads it as the formula counted it.
    assert.deepEqual(testFormula(ctx(), { ...span, formula }).parts, [{ key: 'est_sales', value: 1_932_000 }, { key: 'live_minutes', value: 47 * 60_000 }])
    const told = kit.app.tools.find('metrics_formula')!.run(ctx(), { formula, unit: 'idr', from: span.from, to: span.to }) as { text: string; used: { key: string; value: number; text: string }[] }
    assert.deepEqual([told.text, told.used.map((u) => [u.key, u.value, u.text])], ['Rp2.466.383', [['est_sales', 1_932_000, 'Rp1.932.000'], ['live_minutes', 47, '47:00']]])
    const length = kit.app.tools.find('metrics_formula')!.run(ctx(), { formula: 'live_minutes / 2', unit: 'ms', from: span.from, to: span.to }) as { value: number; text: string }
    assert.deepEqual([length.value, length.text], [23.5 * 60_000, '23:30'])
  })
  it('gives one day the same value in every period and in every answer', () => {
    aired('2026-12-02', { est_orders: 20 })
    // YouTube has no shop, so its views have nothing to do with the claims. Neither do those of another account on another day.
    aired('2026-12-04', { live_peak: 50 }, ZERO.yt)
    aired('2026-12-06', { est_orders: 9 }, ZERO.ig)
    for (const account of [ZERO.tt, ZERO.yt, ZERO.ig]) days(account, 'views', '2026-11-20', Array(25).fill(1000))
    const own = addCustom(ctx(), { name: 'Pesanan live per 1.000 tayangan', formula: 'est_orders / views * 1000' })
    const on = (from: Day, to: Day, compare: 'none' | 'before' = 'none') => series(ctx(), { from, to, compare }, own.id)
    const { days: all, together } = on('2026-12-01', '2026-12-07')
    assert.deepEqual(together!.values, [null, 20, null, null, null, 9, null])
    assert.deepEqual(all.map((day) => report(ctx(), { from: day, to: day, compare: 'none' }).totals[own.id].value), together!.values)
    assert.deepEqual(ask(ctx(), { from: '2026-12-01', to: '2026-12-07', measures: [own.id], by: 'day' }).rows.map((r) => r.values[own.id].value), together!.values)
    for (const to of ['2026-12-02', '2026-12-03', '2026-12-05'] as Day[]) assert.equal(on('2026-12-02', to).together!.values[0], 20, to)
    assert.deepEqual(on('2026-12-08', '2026-12-14', 'before').before!.values, together!.values)
  })
  it('answers a question about them, and keeps what a platform claims away from the overview', () => {
    aired('2026-12-02', { live_viewers: 1800, est_orders: 20 })
    const found = ask(ctx(), { ...span, measures: ['live_viewers', 'est_orders', 'live_peak'], by: 'platform' })
    const tiktok = found.rows.find((r) => r.key === 'tiktok')!.values
    assert.deepEqual([tiktok.live_viewers.value, tiktok.live_viewers.lives, tiktok.est_orders.value], [1800, { known: 1, all: 1 }, 20])
    assert.match(tiktok.live_viewers.about!, /best single live/)
    assert.equal(tiktok.live_peak.value, null)
    assert.match(found.rows.find((r) => r.key === 'instagram')!.values.est_orders.about!, /no live/)
    assert.ok(found.warnings.some((w) => /not confirmed money/.test(w.text)))
    assert.equal('est_orders' in cellsOf(ctx(), span), false)
  })
})

describe('growth from running totals', () => {
  const period = { from: '2026-12-01', to: '2026-12-05' }
  const read = (...list: [Day, number][]) => list.map(([day, value]) => ({ day, value }))
  it('takes the reading before away, and lets a total fall', () => {
    const line = growthOf(read(['2026-12-01', 1010], ['2026-12-02', 1005], ['2026-12-03', 1005], ['2026-12-04', 990], ['2026-12-05', 1000]), { day: '2026-11-30', value: 1000 }, period)
    assert.deepEqual(line.values, [10, -5, 0, -15, 10])
    assert.equal(line.sum, 0)
  })
  it('knows several days between two readings only together', () => {
    const line = growthOf(read(['2026-12-01', 1010], ['2026-12-04', 1040]), { day: '2026-11-30', value: 1000 }, period)
    assert.deepEqual(line.values, [10, null, null, null, null])
    assert.deepEqual(line.covered, [true, true, true, true, false])
    assert.equal(line.sum, 40)
  })
  it('leaves out a step that began before the period, and a first reading is no growth', () => {
    assert.equal(growthOf(read(['2026-12-02', 1010], ['2026-12-03', 1020]), { day: '2026-11-20', value: 0 }, period).sum, 10)
    assert.equal(growthOf(read(['2026-12-02', 1010]), null, period).sum, null)
  })
  it('makes follower growth from the level, and the level is the newest value', () => {
    days(ZERO.ig, 'followers', '2026-11-30', [1000, 1010, 1005, 1020], { kind: 'total' })
    days(ZERO.tt, 'followers', '2026-11-30', [500, 510, 520, 530], { kind: 'total' })
    const { totals } = report(ctx(), { from: '2026-12-01', to: '2026-12-03', compare: 'none' })
    assert.equal(totals.growth.value, 50)
    assert.equal(totals.followers.value, 1550)
  })
  it('counts what older posts collected in the period and not their whole life', () => {
    const old = post({ account: ZERO.yt, format: 'short', live: at('2026-11-01', '10:00') })
    savePoints(ctx('zero', 'system'), 'test', [['2026-11-30', 900], ['2026-12-01', 910], ['2026-12-02', 930]].map(([day, value]) => ({ subject: 'post', subjectId: old, accountId: ZERO.yt, metric: 'shares', kind: 'total', day: day as Day, value: value as number })))
    const cell = report(ctx(), { from: '2026-12-01', to: '2026-12-02', compare: 'none', accounts: [ZERO.yt] }).totals.shares
    assert.equal(cell.value, 30)
    assert.equal(cell.posts, true)
  })
})

describe('posts', () => {
  /** Eight reels with 100, 200, … 800 views after 7 days. */
  const reels = (n = 8, account = ZERO.ig) =>
    Array.from({ length: n }, (_, i) => {
      const id = post({ account, live: at(addDays('2026-11-02', i * 3), '19:00') })
      collected(id, 'views', { 1: (i + 1) * 40, 7: (i + 1) * 100, 28: (i + 1) * 150 })
      return id
    })
  it('gives the newest total of each number and works out the rates', () => {
    const id = post()
    collected(id, 'views', { 0: 10, 1: 100, 3: 250 })
    collected(id, 'likes', { 1: 5, 3: 20 })
    collected(id, 'comments', { 3: 5 })
    const values = postValues(ctx(), [id]).get(id)!
    assert.equal(values.views, 250)
    assert.equal(values.interactions, 25)
    assert.equal(values.engagement, 0.1)
    assert.equal(values.saves ?? null, null)
  })
  it('measures a post against the usual one at the same age, and only with enough others', () => {
    reels(5)
    const young = post({ live: at('2026-12-26', '10:00'), title: 'Baru' })
    collected(young, 'views', { 0: 50, 1: 360, 2: 500 })
    const row = content(ctx(), { from: '2026-12-20', to: '2026-12-28' }).rows[0]
    // The middle of 40, 80, 120, 160 and 200 after one day.
    assert.deepEqual(row.usual, { times: 3, n: 5, age: 1 })
    assert.deepEqual(againstUsual(ctx(), [young]).get(young), { times: 3, n: 5, age: 1, metric: 'views', value: 360, median: 120 })
    assert.equal(againstUsual(ctx('zfit'), [young]).size, 0)
    db().run("DELETE FROM posts WHERE id=(SELECT id FROM posts WHERE title<>'Baru' LIMIT 1)")
    assert.equal(content(ctx(), { from: '2026-12-20', to: '2026-12-28' }).rows[0].usual, null)
  })
  it('sorts by any number and keeps unknown ones at the end', () => {
    const [a, b, c] = [post({ title: 'Satu' }), post({ title: 'Dua' }), post({ title: 'Tiga' })]
    collected(a, 'saves', { 1: 5 })
    collected(b, 'saves', { 1: 9 })
    collected(c, 'views', { 1: 9 })
    assert.deepEqual(content(ctx(), { sort: 'saves' }).rows.map((r) => r.id), [b, a, c])
    assert.deepEqual(content(ctx(), { sort: 'saves', order: 'up' }).rows.map((r) => r.id), [a, b, c])
    assert.deepEqual(content(ctx(), { q: 'dua' }).rows.map((r) => r.id), [b])
  })
  it('says what works only when there are enough posts, and shows how many', () => {
    for (let i = 0; i < 6; i++) {
      const [morning, evening] = [post({ live: at(addDays('2026-11-02', i * 5), '07:00'), format: 'feed' }), post({ live: at(addDays('2026-11-03', i * 5), '19:00') })]
      collected(morning, 'views', { 1: 40, 7: 100 })
      collected(evening, 'views', { 1: 90, 7: 300 })
    }
    const found = works(ctx(), {})
    assert.equal(found.posts, 12)
    assert.equal(found.sameAge, true)
    const formats = found.sets.find((s) => s.id === 'format')!
    assert.equal(formats.best, 'reel')
    assert.deepEqual(formats.groups.map((g) => [g.key, g.n, g.times]).sort(), [['feed', 6, 0.5], ['reel', 6, 1.5]])
    db().run("DELETE FROM posts WHERE id=(SELECT id FROM posts LIMIT 1)")
    const less = works(ctx(), {})
    assert.equal(less.posts, 11)
    assert.ok(less.sets.every((s) => s.best === null && s.groups.every((g) => g.times === null)))
  })
  it('compares the length of videos, and leaves out posts without a known length', () => {
    const clip = (ms: number) => {
      const id = `as_${String(++made).padStart(16, '0')}`
      db().run("INSERT INTO assets (id, brand_id, sha256, kind, mime, ext, bytes, duration_ms, title, created_by, created_at) VALUES (?, 'zero', ?, 'video', 'video/mp4', 'mp4', 1, ?, 'Klip', '{}', 1)", id, id, ms)
      return id
    }
    const [short, long] = [clip(12_000), clip(45_000)]
    for (let i = 0; i < 6; i++) {
      for (const [asset, views] of [[short, 300], [long, 100], [null, 200]] as const) {
        const id = post({ live: at(addDays('2026-11-02', i * 5), '19:00') })
        if (asset) db().run('INSERT INTO post_media (post_id, position, asset_id) VALUES (?, 0, ?)', id, asset)
        collected(id, 'views', { 1: 10, 7: views })
      }
    }
    const found = works(ctx(), {}).sets.find((s) => s.id === 'length')!
    assert.deepEqual(found.groups.map((g) => [g.label, g.n, g.times]), [['Up to 15 seconds', 6, 1.5], ['30 to 60 seconds', 6, 0.5]])
    assert.equal(found.best, 'tiny')
  })
  it('looks back 90 days for a pattern, whatever the chosen period', () => {
    reels(8)
    const found = works(ctx(), { from: '2026-12-22', to: '2026-12-28' })
    assert.deepEqual(found.period, { from: '2026-09-30', to: '2026-12-28' })
    assert.equal(found.posts, 8)
  })
  it('shows a post over time since it went live, next to the usual one', () => {
    reels(6)
    const id = post({ live: at('2026-12-20', '10:00'), title: 'Kopi susu' })
    collected(id, 'views', { 0: 10, 1: 100, 2: 180, 3: 240 })
    const found = postReport(ctx(), id)
    assert.equal(found.post.title, 'Kopi susu')
    assert.equal(found.post.values.views, 240)
    refuses(() => postReport(ctx('jenang-gemi'), id), 404)
  })
  it('counts a campaign as zero before its first post, and a format as unknown before our first post of the account', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const period = { from: '2026-12-01', to: '2026-12-20' }
    const [insta, tiktok] = [post({ campaign: launch, live: at('2026-12-05', '10:00') }), post({ campaign: launch, account: ZERO.tt, format: 'video', live: at('2026-12-15', '10:00') })]
    const daily = (from: number, to: number, step: number) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [i, (i + 1) * step]))
    for (const metric of ['views', 'likes', 'comments']) collected(insta, metric, daily(5, 20, metric === 'views' ? 100 : 5)), collected(tiktok, metric, daily(15, 20, metric === 'views' ? 200 : 10))
    const found = report(ctx(), { ...period, campaign: launch })
    // 16 days of 100 and 6 days of 200. Both accounts are known for all 20 days.
    assert.deepEqual([found.totals.views.value, found.totals.views.days, found.totals.views.of], [2800, 40, 40])
    // Nobody saw a post in November, because there was none.
    assert.equal(found.totals.views.before, 0)
    const line = series(ctx(), { ...period, campaign: launch }, 'views')
    assert.deepEqual([line.together!.values[0], line.together!.values[4], line.together!.values[14]], [0, 100, 300])
    assert.deepEqual([line.missing, line.before], [{}, null])
    // 0 interactions out of 0 views is no rate, but nothing is missing either.
    const rate = series(ctx(), { ...period, campaign: launch }, 'engagement')
    assert.deepEqual([rate.together!.values[0], rate.together!.values[4], rate.missing], [null, 0.1, {}])
    // Reels from before we used this app are unknown. This one is our first post on Instagram, so the days before it are a gap.
    const reel = report(ctx(), { ...period, formats: ['reel'] })
    assert.deepEqual([reel.totals.views.days, reel.totals.views.of], [16, 20])
    // With an older post of another format it is certain that there was no reel.
    post({ format: 'feed', live: at('2026-12-02', '10:00') })
    assert.equal(report(ctx(), { ...period, formats: ['reel'] }).totals.views.days, 19)
  })
  it('keeps a campaign unknown when its posts were never read', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    post({ campaign: launch, live: at('2026-12-10', '10:00') })
    const found = report(ctx(), { from: '2026-12-01', to: '2026-12-20', campaign: launch })
    assert.deepEqual([found.totals.views.value, found.totals.views.days, found.totals.views.of], [null, 0, 20])
  })
  it('adds the interactions of each post from its parts when the network gives no number for all of them', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const [a, b, old] = [post({ campaign: launch, live: at('2026-12-10', '10:00') }), post({ campaign: launch, account: ZERO.tt, format: 'video', live: at('2026-12-10', '10:00') }), post({ campaign: launch, account: ZERO.tt, format: 'video', live: at('2026-11-28', '10:00') })]
    collected(a, 'interactions', { 0: 10, 1: 30 })
    collected(b, 'likes', { 0: 100, 1: 150 })
    collected(b, 'shares', { 0: 5, 1: 20 })
    // On the second day the comments are missing, so this day is not used.
    collected(old, 'likes', { 0: 40, 1: 50, 4: 80 })
    collected(old, 'comments', { 0: 4, 4: 8 })
    const span = { from: '2026-12-01', to: '2026-12-11' }
    const found = report(ctx(), { ...span, campaign: launch })
    // 30, then 150 + 20, and of the older one two of the four days between 28 November (44) and 2 December (88).
    const share = ((88 - 44) / 4) * 2
    assert.equal(found.totals.interactions.value, 30 + 170 + share)
    assert.deepEqual(found.totals.interactions.from.sort(), [ZERO.ig, ZERO.tt].sort())
    // The account itself gives none either, so its posts are added up there too.
    const whole = report(ctx(), span).totals.interactions
    assert.deepEqual([whole.value, whole.posts], [30 + 170 + share, true])
  })
  it('gives only the posts of a format or a campaign, and no numbers that cannot be split', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const [mine, other] = [post({ campaign: launch, live: at('2026-12-10', '10:00') }), post({ format: 'feed', live: at('2026-12-10', '10:00') })]
    collected(mine, 'views', { 0: 100, 1: 300 })
    collected(other, 'views', { 0: 50, 1: 70 })
    days(ZERO.ig, 'views', '2026-12-10', [5000, 5000])
    days(ZERO.ig, 'growth', '2026-12-10', [5, 5])
    visits('2026-12-10', '', 40)
    const span = { from: '2026-12-01', to: '2026-12-28' }
    const byCampaign = report(ctx(), { ...span, campaign: launch })
    assert.equal(byCampaign.basis, 'posts')
    assert.equal(byCampaign.totals.views.value, 300)
    assert.equal(byCampaign.totals.growth.value, null)
    const byFormat = report(ctx(), { ...span, formats: ['feed'] })
    assert.equal(byFormat.totals.views.value, 70)
    assert.equal(byFormat.totals.visits?.value ?? null, null)
    // Only Instagram has such a post. The other accounts have nothing to report, which is not a gap.
    assert.deepEqual([byFormat.totals.views.of, byFormat.totals.views.silent], [28, []])
    assert.equal(report(ctx(), span).totals.views.value, 10_000)
    const table = ask(ctx(), { ...span, by: 'campaign', measures: ['views'] })
    assert.deepEqual(table.rows.map((r) => [r.label, r.values.views.value]), [['ZERO-0001 Peluncuran', 300], ['Without a campaign', 70]])
  })
  it('finds the post that a network talks about by address, number, minute or first words, and never guesses', () => {
    const list = [
      { id: 'a', url: 'https://www.instagram.com/reel/DAbc_123/', externalId: '', bornAt: 1_000_000_000, title: 'Kopi susu rasa karamel', caption: '' },
      { id: 'b', url: 'https://www.tiktok.com/@x/video/7300000000000000001', externalId: '', bornAt: 2_000_000_000, title: 'Tiga cara pakai sirup', caption: 'Tiga cara pakai sirup tanpa gula' },
      { id: 'c', url: '', externalId: '123_456789012', bornAt: 2_000_100_000, title: 'Tiga cara pakai sirup', caption: '' },
    ]
    const find = (...clues: Parameters<typeof assign>[1]) => assign(list, clues).map((f) => f.post?.id ?? (f.unsure ? '?' : null))
    assert.deepEqual(find({ url: 'https://instagram.com/p/DAbc_123?igsh=1' }), ['a'])
    assert.deepEqual(find({ url: 'https://m.tiktok.com/@y/video/7300000000000000001?lang=id' }), ['b'])
    assert.deepEqual(find({ id: '456789012' }), ['c'])
    assert.deepEqual(find({ at: 1_000_060_000 }), ['a'])
    assert.deepEqual(find({ text: 'Kopi susu rasa karamel' }), ['a'])
    // Two posts begin with the same words, and two went live within minutes.
    assert.deepEqual(find({ text: 'Tiga cara pakai sirup' }), [null])
    assert.deepEqual(find({ at: 2_000_050_000 }), [null])
    // Another address is another post, even in the same minute.
    assert.deepEqual(find({ url: 'https://instagram.com/p/ZZZ_999', at: 1_000_060_000 }), [null])
    // A row that names the post wins, wherever it stands. Two rows that are equally unsure mean none.
    assert.deepEqual(find({ id: 'x1', at: 1_000_000_000 }, { url: 'https://instagram.com/p/DAbc_123' }), [null, 'a'])
    assert.deepEqual(find({ id: 'x1', at: 1_000_000_000 }, { id: 'x2', at: 1_000_010_000 }), ['?', '?'])
    assert.deepEqual(find({ at: 1_000_000_000, spot: '2026-12-01' }, { at: 1_000_000_000, spot: '2026-12-02' }), ['a', 'a'])
  })
})

describe('formulas', () => {
  const run = (text: string, values: Partial<Record<MetricKey, number | null>>) => runFormula(parseFormula(text), values)
  it('works a formula out from values', () => {
    assert.equal(run('(shares + saves) / views * 1000', { shares: 30, saves: 20, views: 10_000 }), 5)
    assert.equal(run('shares × 2 ÷ views', { shares: 5, views: 100 }), 0.1)
    assert.equal(run('0,5 * views - -likes', { views: 10, likes: 1 }), 6)
    assert.equal(run('views - likes - comments', { views: 10, likes: 3, comments: 2 }), 5)
    assert.equal(run('VIEWS / likes / comments', { views: 100, likes: 5, comments: 2 }), 10)
  })
  it('counts a time in minutes, and shows a result that is a time as one', () => {
    assert.equal(run('est_sales / live_minutes', { est_sales: 1_932_000, live_minutes: 47 * 60_000 }), 1_932_000 / 47)
    assert.equal(run('avg_watch_ms * 60', { avg_watch_ms: 12_000 }), 12)
    assert.equal(run('watch_ms / views', { watch_ms: 3_000_000, views: 100 }), 0.5)
    // Every number of the dashboard keeps a time in milliseconds, and so does a formula whose result is a time.
    assert.equal(valuesOf('watch_ms / views', 'ms').run({ watch_ms: 3_000_000, views: 100 }), 30_000)
    assert.equal(valuesOf('avg_watch_ms', 'ms').run({ watch_ms: 3_000_000, plays: 200 }), 15_000)
    assert.equal(valuesOf('watch_ms / views', 'ms').run({ views: 100 }), null)
    days(ZERO.ig, 'views', '2026-12-01', [100, 100])
    days(ZERO.ig, 'watch_ms', '2026-12-01', [600_000, 1_200_000])
    const span = { from: '2026-12-01', to: '2026-12-02', compare: 'before' as const }
    const [time, plain] = (['ms', 'number'] as const).map((unit) => addCustom(ctx(), { name: `Ditonton ${unit}`, formula: 'watch_ms / views', unit }))
    const { totals } = report(ctx(), span)
    assert.deepEqual([totals[time.id].value, totals[plain.id].value], [9000, 0.15])
    assert.deepEqual([series(ctx(), span, time.id).together!.values, series(ctx(), span, plain.id).together!.values], [[6000, 12_000], [0.1, 0.2]])
    assert.deepEqual([testFormula(ctx(), { ...span, formula: 'watch_ms / views', unit: 'ms' }).value, testFormula(ctx(), { ...span, formula: 'watch_ms / views' }).value], [9000, 0.15])
    const id = post({ live: at('2026-12-01', '10:00') })
    collected(id, 'views', { 1: 100 })
    collected(id, 'watch_ms', { 1: 600_000 })
    assert.deepEqual(ask(ctx(), { ...span, measures: [time.id, plain.id], by: 'post' }).rows.map((r) => [r.values[time.id].value, r.values[plain.id].value]), [[6000, 0.1]])
  })
  it('gives nothing when a part is unknown or something is divided by zero', () => {
    assert.equal(run('(shares + saves) / views', { shares: 30, views: 100 }), null)
    assert.equal(run('(shares + saves) / views', { shares: 30, saves: null, views: 100 }), null)
    assert.equal(run('shares / views', { shares: 30, views: 0 }), null)
    assert.equal(run('shares / views', { shares: 0, views: 30 }), 0)
  })
  it('is never code, and says in words what is wrong', () => {
    const bad = ['', 'views;', 'views; process.exit()', 'constructor', '__proto__', 'toString', 'views.constructor', 'require("fs")', 'views ** 2', '`x`', 'views[0]', 'views = 1', '=views', 'views views', '(views', 'views)', 'views +', '*', '5 / 2', 'x'.repeat(301), '('.repeat(13) + 'views' + ')'.repeat(13), Array(40).fill('views').join('+')]
    for (const text of bad) {
      assert.throws(() => parseFormula(text), (e: unknown) => e instanceof FormulaError && /^[A-Z“]/.test(e.message) && e.message.endsWith('.'), text)
      if (text) refuses(() => addCustom(ctx(), { name: 'Coba', formula: text }), 400)
    }
    assert.equal(db().get<{ n: number }>('SELECT count(*) AS n FROM custom_metrics')!.n, 0)
  })
  it('warns about people and about the claims of a platform', () => {
    assert.match(formulaNotes(parseFormula('likes / reach'))[0], /cannot be added up/)
    assert.match(formulaNotes(parseFormula('est_orders / views'))[0], /not confirmed/)
    assert.deepEqual(formulaNotes(parseFormula('likes / views')), [])
  })
  it('adds every part up for the period first, over accounts that know all of them', () => {
    days(ZERO.ig, 'views', '2026-12-01', [1000, 100])
    days(ZERO.ig, 'saves', '2026-12-01', [10, 10])
    days(ZERO.fb, 'views', '2026-12-01', [9000, 9000])
    const span = { from: '2026-12-01', to: '2026-12-02', compare: 'none' as const }
    const own = addCustom(ctx(), { name: 'Disimpan per 1.000', formula: 'saves / views * 1000' })
    const cell = report(ctx(), span).totals[own.id]
    assert.equal(cell.value, (20 / 1100) * 1000)
    assert.deepEqual(cell.from, [ZERO.ig])
    const tried = testFormula(ctx(), { ...span, formula: 'saves / views * 1000' })
    assert.equal(tried.value, cell.value)
    assert.deepEqual(tried.parts, [{ key: 'saves', value: 20 }, { key: 'views', value: 1100 }])
    assert.deepEqual(tried.silent.find((x) => x.account.startsWith('Facebook')), { account: 'Facebook ZERO Foods Demo', lacks: ['saves'] })
    assert.equal(db().get<{ n: number }>('SELECT count(*) AS n FROM custom_metrics')!.n, 1)
  })
  it('compares like with like, exactly as the number itself', () => {
    days(ZERO.ig, 'views', '2026-12-02', [100, 100, 100, 100, 100])
    days(ZERO.ig, 'views', '2026-11-27', [null, 50, 50, 50, 50])
    days(ZERO.ig, 'saves', '2026-12-02', [1, 1, 1, 1, 1])
    days(ZERO.ig, 'saves', '2026-11-27', [null, 1, 1, 1, 1])
    const again = addCustom(ctx(), { name: 'Tayangan lagi', formula: 'views' })
    const rate = addCustom(ctx(), { name: 'Disimpan', formula: 'saves / views' })
    const { totals } = report(ctx(), { from: '2026-12-02', to: '2026-12-06' })
    assert.deepEqual(totals.views.fair, { now: 400, before: 200, days: 4, all: false })
    assert.deepEqual([totals[again.id].value, totals[again.id].fair], [totals.views.value, totals.views.fair])
    assert.deepEqual([totals[rate.id].value, totals[rate.id].fair!.now, totals[rate.id].fair!.before], [0.01, 0.01, 0.02])
  })
  it('reads and shows numbers the way people here write them', () => {
    assert.equal(run('views * 1.000', { views: 2 }), 2000)
    assert.equal(run('views * 1.250.000', { views: 1 }), 1_250_000)
    assert.equal(run('views * 1.000,5', { views: 1 }), 1000.5)
    assert.equal(run('views * 0.001', { views: 1000 }), 1)
    assert.equal(run('views * 1.5', { views: 2 }), 3)
    // A small rate is small, and not nothing.
    assert.equal(plain(0.0064), '0,0064')
    assert.equal(plain(6.35), '6,4')
    assert.equal(plain(0), '0')
    assert.equal(percent(0.00004), '0,004%')
  })
  it('is changed, put away and brought back, and never over the change of somebody else', () => {
    const own = addCustom(ctx(), { name: 'Obrolan', formula: 'comments / views' })
    refuses(() => addCustom(ctx(), { name: 'obrolan', formula: 'likes / views' }), 409)
    const changed = changeCustom(ctx('zero', 'creator'), own.id, { version: 1, formula: 'comments / likes' })
    assert.equal(changed.version, 2)
    refuses(() => changeCustom(ctx(), own.id, { version: 1, name: 'Lain' }), 409)
    const away = changeCustom(ctx(), own.id, { version: 2, archived: true })
    assert.equal(report(ctx(), {}).totals[own.id], undefined)
    assert.ok(report(ctx(), {}).custom.some((m) => m.id === own.id && m.archived))
    addCustom(ctx(), { name: 'Obrolan', formula: 'likes / views' })
    refuses(() => changeCustom(ctx(), own.id, { version: away.version, archived: false }), 409)
    refuses(() => changeCustom(ctx('zfit'), own.id, { version: away.version, name: 'Curi' }), 404)
    refuses(() => addCustom(ctx('zero', 'viewer'), { name: 'x', formula: 'views' }), 400)
    assert.deepEqual(db().all<{ action: string }>("SELECT action FROM audit_log WHERE target_id=? ORDER BY id", own.id).map((r) => r.action), ['metric.added', 'metric.changed', 'metric.archived'])
  })
  it('uses the sales of the website when a formula also needs what only the website counts', () => {
    assert.equal(mixesChannels(['net_sales', 'visits']), true)
    assert.equal(mixesChannels(['net_sales', 'ad_spend']), false)
    assert.match(testFormula(ctx(), { formula: 'net_sales / visits' }).notes.join(' '), /only known for our own website/)
    const website = { net_sales: 400, contribution: 200, ad_spend: 0, campaign_costs: 0 }
    const all = { net_sales: 1000, contribution: 300, ad_spend: 100, campaign_costs: 20, visits: 50 }
    assert.equal(ownPart(['net_sales', 'visits'], all, website).net_sales, 400)
    assert.equal(ownPart(['contribution', 'visits'], all, website).contribution, 80)
    assert.equal(ownPart(['net_sales', 'ad_spend'], all, website).net_sales, 1000)
  })
  it('takes rates over money as the profit part gives them', () => {
    assert.equal(rateOf('roas', { roas: 2, net_sales: 100, ad_spend: 10 }), 2)
    assert.equal(rateOf('roas', { roas: null, net_sales: 100, ad_spend: 10 }), null)
    assert.deepEqual(valuesOf('cac * 2').brand, ['cac'])
    assert.deepEqual(new Set(valuesOf('engagement * 2').platform), new Set(['interactions', 'views']))
  })
})

describe('reading a file', () => {
  it('reads numbers in every spelling, and nothing is not zero', () => {
    const same: [string, number | null][] = [['1.234', 1234], ['1,234', 1234], ['1.234.567', 1234567], ['1,234.5', 1234.5], ['1.234,5', 1234.5], ['12,5%', 0.125], ['4,2 rb', 4200], ['1.2K', 1200], ['3 jt', 3e6], ['Rp 15.000', 15000], ['-20', -20], ['0', 0], ['', null], ['-', null], ['n/a', null], ['abc', null], ['12 kucing', null]]
    for (const [text, value] of same) assert.equal(readNumber(text), value, text)
    assert.equal(readNumber('1.234', '.'), 1.234)
    assert.equal(decimalMark(['1.234', '12,5']), ',')
    assert.equal(decimalMark(['1,234', '12.5']), '.')
    assert.equal(decimalMark(['1.234', '2.345']), '')
  })
  it('reads lengths of time', () => {
    assert.equal(readDuration('0:12'), 12_000)
    assert.equal(readDuration('1:02:03'), 3_723_000)
    assert.equal(readDuration('1h 3m'), 3_780_000)
    assert.equal(readDuration('2 jam 5 menit'), 7_500_000)
    assert.equal(readDuration('12.5', 's'), 12_500)
    assert.equal(readDuration('1,5', 'h', ','), 5_400_000)
    assert.equal(readDuration('', 'h'), null)
  })
  it('reads dates in the spellings of the networks and of Excel', () => {
    const day = (text: string, order: 'dmy' | 'mdy' = 'dmy') => readDate(text, order, '2026-12-28')?.day ?? null
    for (const text of ['2026-12-03', '03/12/2026', '3.12.26', '3 Desember 2026', '03 Des 2026', 'Dec 3, 2026', 'December 3', '20261203', '2026-12-03T10:15:00+0000', 'Kamis, 3 Desember 2026']) assert.equal(day(text), '2026-12-03', text)
    assert.equal(day('12/03/2026', 'mdy'), '2026-12-03')
    assert.equal(day('46359'), '2026-12-03')
    // A day without a year that would be in the future belongs to last year.
    assert.equal(day('December 30'), '2025-12-30')
    for (const text of ['31/02/2026', '2026-13-01', 'kemarin', '99/99/2026']) assert.equal(day(text), null, text)
    assert.deepEqual(readDate('12/03/2026 09:05 PM', 'mdy'), { day: '2026-12-03', clock: '21:05', zone: null })
  })
  it('finds out whether the day or the month comes first', () => {
    assert.deepEqual(dateOrder(['03/04/2026', '13/04/2026']), { order: 'dmy', sure: true })
    assert.deepEqual(dateOrder(['04/03/2026', '04/13/2026']), { order: 'mdy', sure: true })
    assert.deepEqual(dateOrder(['04/03/2026', '04/04/2026', '04/05/2026']), { order: 'mdy', sure: true })
    assert.deepEqual(dateOrder(['04/03/2026']), { order: 'dmy', sure: false })
  })
  it('knows the clock of California in summer and in winter', () => {
    assert.equal(new Date(momentIn('America/Los_Angeles', '2026-07-01', '00:00')).toISOString(), '2026-07-01T07:00:00.000Z')
    assert.equal(new Date(momentIn('America/Los_Angeles', '2026-12-01', '00:00')).toISOString(), '2026-12-01T08:00:00.000Z')
    assert.equal(new Date(momentIn('Asia/Jakarta', '2026-12-01', '00:00')).toISOString(), '2026-11-30T17:00:00.000Z')
  })
  it('writes files that an Indonesian Excel opens, and that cannot run a formula', () => {
    const csv = toCsv([['Judul', 'Tayangan', 'Rasio'], ['=HYPERLINK("x")', 1234567, 0.125], ['Halo; "dunia"', null, -3]])
    assert.ok(csv.startsWith('\ufeff'))
    assert.deepEqual(csv.slice(1).split('\r\n'), ['Judul;Tayangan;Rasio', `"'=HYPERLINK(""x"")";1234567;0,125`, '"Halo; ""dunia""";;-3', ''])
    assert.deepEqual(readCsv(csv)[2], ['Halo; "dunia"', '', '-3'])
  })
  it('knows columns in English and Indonesian', () => {
    for (const [name, role] of [['Tayangan', 'views'], ['Jangkauan Instagram', 'reach'], ['Video views', 'views'], ['Disimpan', 'saves'], ['Watch time (hours)', 'watch_ms'], ['Tanggal tayang', 'posted'], ['Tanggal', 'day'], ['Berat badan', 'skip']] as const) assert.equal(guessRole(name, 'instagram'), role, name)
    assert.equal(guessRole('Subscribers', 'youtube'), 'growth')
    assert.equal(guessRole('Subscribers', 'instagram'), 'followers')
  })
})

/** A small but real workbook, so that the reader is tested on what Excel writes. */
/** A sheet is a list of rows, or the text that Excel would write for them. */
function workbook(sheets: Record<string, (string | number)[][] | string>, texts: string[] = []): Buffer {
  const names = Object.keys(sheets)
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const letter = (i: number) => String.fromCharCode(65 + i)
  const parts: [string, string][] = [
    ['xl/workbook.xml', `<workbook xmlns:r="r"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ['xl/sharedStrings.xml', `<sst>${texts.map((text) => `<si><t>${esc(text)}</t></si>`).join('')}</sst>`],
    ...names.map((n, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, typeof sheets[n] === 'string' ? sheets[n] : `<worksheet><sheetData>${sheets[n].map((row, y) => `<row r="${y + 1}">${row.map((v, x) => (typeof v === 'number' ? `<c r="${letter(x)}${y + 1}"><v>${v}</v></c>` : `<c r="${letter(x)}${y + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ]
  const locals: Buffer[] = []
  const heads: Buffer[] = []
  let at = 0
  for (const [name, text] of parts) {
    const raw = Buffer.from(text)
    const data = deflateRawSync(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    const head = Buffer.alloc(46)
    head.writeUInt32LE(0x02014b50, 0)
    head.writeUInt16LE(8, 10)
    head.writeUInt32LE(data.length, 20)
    head.writeUInt32LE(raw.length, 24)
    head.writeUInt16LE(name.length, 28)
    head.writeUInt32LE(at, 42)
    locals.push(local, Buffer.from(name), data)
    heads.push(head, Buffer.from(name))
    at += 30 + name.length + data.length
  }
  const index = Buffer.concat(heads)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(parts.length, 10)
  end.writeUInt32LE(index.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...locals, index, end])
}

describe('importing', () => {
  it('takes a file for the network in its name, and does not read the names of columns out of it', () => {
    const account = (name: string, heads: string) => previewImport(ctx(), file(heads, heads.split(',').map((head) => (/date|tanggal/i.test(head) ? '2026-12-21' : '7')).join()), name).settings.accountId
    for (const name of ['Facebook video views.csv', 'facebook subscribers.csv']) assert.equal(account(name, 'Tanggal,Tayangan'), ZERO.fb, name)
    assert.equal(account('Instagram video views.csv', 'Tanggal,Video views'), ZERO.ig)
    assert.equal(account('TikTok page name.csv', 'Tanggal,Tayangan'), ZERO.tt)
    assert.deepEqual([account('Data.csv', 'Date,Video views'), account('Table data.csv', 'Date,Views'), account('Data.csv', 'Date,Subscribers')], [ZERO.tt, ZERO.yt, ZERO.yt])
    assert.deepEqual([account('Video views Desember.csv', 'Tanggal,Tayangan'), account('Instagram dan TikTok.csv', 'Tanggal,Tayangan')], ['', ''], 'nobody can say it, so a person has to')
  })
  const daily = file('Tanggal;Tayangan;Suka;Pengikut', '01/12/2026;1.200;45;10.050', '02/12/2026;1.350;;10.075', '03/12/2026;0;-;', 'Total;2.550;45;')
  it('brings in days from an Indonesian Excel file; an empty cell stays unknown and a 0 stays a 0', () => {
    const look = previewImport(ctx(), daily, 'rekap.csv', { accountId: ZERO.ig })
    assert.equal(look.settings.kind, 'days')
    assert.deepEqual(look.counts, { rows: 3, ready: 3, values: 6, left: 0, replaced: 0, same: 0, twice: 0 })
    assert.equal(db().get<{ n: number }>('SELECT count(*) AS n FROM metric_points')!.n, 0)
    const done = bring(daily, 'rekap.csv', { accountId: ZERO.ig })
    assert.equal(done.values, 6)
    assert.deepEqual(done.span, { from: '2026-12-01', to: '2026-12-03' })
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-01'), 1200)
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-03'), 0)
    assert.equal(point('account', ZERO.ig, 'likes', '2026-12-02'), null)
    assert.equal(point('account', ZERO.ig, 'followers', '2026-12-02'), 10_075)
    assert.equal(report(ctx(), { from: '2026-12-01', to: '2026-12-03', accounts: [ZERO.ig] }).accounts.find((a) => a.id === ZERO.ig)!.known, 3)
  })
  it('replaces what a day already had, never doubles it, and can be undone', () => {
    bring(daily, 'satu.csv', { accountId: ZERO.ig })
    refuses(() => bring(daily, 'satu lagi.csv', { accountId: ZERO.ig }), /already here/)
    const second = bring(file('Tanggal;Tayangan', '01/12/2026;1.500', '04/12/2026;900'), 'dua.csv', { accountId: ZERO.ig })
    assert.equal(second.replaced, 1)
    const third = bring(file('Tanggal;Tayangan', '01/12/2026;1.700'), 'tiga.csv', { accountId: ZERO.ig })
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-01'), 1700)
    // The middle file goes first, so the last one has to bring back what the first file said.
    assert.deepEqual(undoImport(ctx(), second.run), { removed: 1, restored: 0 })
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-01'), 1700)
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-04'), null)
    assert.deepEqual(undoImport(ctx(), third.run), { removed: 1, restored: 1 })
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-01'), 1200)
    refuses(() => undoImport(ctx('zfit'), third.run), 404)
    assert.equal(listImports(ctx()).length, 3)
    assert.equal(listImports(ctx('zfit')).length, 0)
  })
  it('can be taken back in any order: what the files that stay say is there, also when they say the same', () => {
    const rows = { satu: ['1;1000', '2;2000'], dua: ['1;1000', '2;2500', '3;3000'], tiga: ['2;2500', '3;3000', '4;4000'] }
    const said = { satu: [1000, 2000, null, null], dua: [1000, 2500, 3000, null], tiga: [null, 2500, 3000, 4000] }
    const names = ['satu', 'dua', 'tiga'] as const
    const read = () => ['01', '02', '03', '04'].map((day) => point('account', ZERO.tt, 'views', `2026-12-${day}`))
    for (const order of ['satu dua tiga', 'satu tiga dua', 'dua satu tiga', 'dua tiga satu', 'tiga satu dua', 'tiga dua satu'].map((o) => o.split(' ') as (typeof names)[number][])) {
      const run = Object.fromEntries(names.map((name) => [name, bring(file('Tanggal;Tayangan', ...rows[name].map((r) => `0${r[0]}/12/2026${r.slice(1)}`)), `${name}.csv`, { accountId: ZERO.tt }).run]))
      const stay = new Set<(typeof names)[number]>(names)
      for (const name of order) {
        // Every file that was not taken back yet still has its way back, also when a newer one says all of its numbers too.
        assert.deepEqual(listImports(ctx()).filter((x) => x.left).map((x) => x.name).reverse(), [...stay].map((n) => `${n}.csv`), order.join())
        undoImport(ctx(), run[name])
        stay.delete(name)
        assert.deepEqual(read(), [0, 1, 2, 3].map((i) => [...stay].reduce<number | null>((value, n) => said[n][i] ?? value, null)), `${order.join()}: without ${name}`)
      }
    }
    assert.equal(db().get<{ n: number }>("SELECT count(*) AS n FROM settings WHERE name LIKE 'undo:%'")!.n, 0)
  })
  it('offers no way back for numbers that gave way to the network for good', () => {
    const left = () => listImports(ctx()).map((one) => one.left)
    const type = (day: Day, views: number) => addNumbers(ctx(), { accountId: ZERO.tt, day, values: { views } })
    type('2026-12-01', 100)
    type('2026-12-01', 200)
    type('2026-12-01', 300)
    assert.deepEqual(left(), [1, 1, 1], 'each of them would return')
    days(ZERO.tt, 'views', '2026-12-01', [150])
    assert.deepEqual([left(), point('account', ZERO.tt, 'views', '2026-12-01')], [[0, 0, 0], 150])
  })
  it('remembers what was there before as long as the file is in the list', () => {
    const week = (name: string, ...rows: string[]) => bring(file('Tanggal;Tayangan', ...rows), name, { accountId: ZERO.tt }).run
    week('satu.csv', '01/12/2026;1000')
    const second = week('dua.csv', '01/12/2026;1000', '02/12/2026;2000')
    db().run("UPDATE settings SET updated_at=? WHERE name LIKE 'undo:%'", NOW - 200 * DAY)
    week('tiga.csv', '02/12/2026;2500')
    undoImport(ctx(), second)
    assert.deepEqual(['2026-12-01', '2026-12-02'].map((day) => point('account', ZERO.tt, 'views', day)), [1000, 2500])
    // What nobody finds in the list any more does not fill the database for ever, but it stays for 90 days.
    const kept = () => db().all<{ name: string }>("SELECT name FROM settings WHERE name LIKE 'undo:%'").map((r) => r.name)
    const fourth = `undo:${week('empat.csv', '02/12/2026;2600')}`
    for (let i = 0; i < 31; i++) week(`${i}.csv`, `03/12/2026;${i}`)
    assert.ok(kept().includes(fourth))
    db().run("UPDATE settings SET updated_at=? WHERE name LIKE 'undo:%'", NOW - 200 * DAY)
    week('akhir.csv', '03/12/2026;99')
    assert.deepEqual([listImports(ctx()).length, kept().length, kept().includes(fourth)], [30, 30, false])
  })
  it('keeps what stays through many files, typed numbers and ways back, for accounts, posts and results of ads', () => {
    const [reel, kopi] = [post({ live: at('2026-11-25', '10:00'), url: 'https://www.instagram.com/reel/DAbc_123/' }), campaign('Kopi susu', 'ZERO-0002')]
    const places = [
      { id: ZERO.tt, keys: ['views', 'likes'], file: (rows: string[]) => bring(file('Date,Views,Likes', ...rows), 'tiktok.csv', { accountId: ZERO.tt }), row: (day: Day) => day, type: (day: Day, value: number) => addNumbers(ctx(), { accountId: ZERO.tt, day, values: { views: value } }) },
      { id: reel, keys: ['views', 'likes'], file: (rows: string[]) => bring(file('Permalink,Date,Views,Likes', ...rows), 'posts.csv', { accountId: ZERO.ig }), row: (day: Day) => `https://www.instagram.com/p/DAbc_123/,${day}`, type: (day: Day, value: number) => addNumbers(ctx(), { postId: reel, day, values: { views: value } }) },
      { id: kopi, keys: ['impressions:meta', 'clicks:meta'], file: (rows: string[]) => bring(file('Campaign name,Day,Impressions,Link clicks', ...rows), 'Meta.csv'), row: (day: Day) => `ZERO-0002,${day}`, type: (day: Day, value: number) => addNumbers(ctx(), { campaignId: kopi, network: 'meta', day, values: { impressions: value } }) },
    ]
    // The same steps every time. They use only two values, because two files about the same days mostly say the same.
    let seed = 5
    const dice = (n: number) => Math.floor((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 65_536) % n
    for (const place of places) {
      const sets: { run: number; says: Map<string, number>; undone: boolean }[] = []
      let steps = ''
      for (let step = 0; step < 90; step++) {
        const what = dice(10)
        const open = sets.filter((s) => !s.undone)
        const day = () => addDays('2026-12-01', dice(4))
        if (what < 5 || !open.length) {
          const says = new Map<string, number>()
          const rows = [...new Set([day(), day(), day()])].map((d) => [place.row(d), ...place.keys.map((key) => (says.set(`${key} ${d}`, 1 + dice(2)), says.get(`${key} ${d}`)))].join())
          steps += ` file ${[...says.values()].join('')}`
          const here = [...says].every(([spot, value]) => point(place.id === ZERO.tt ? 'account' : place.id === reel ? 'post' : 'campaign', place.id, ...(spot.split(' ') as [string, Day])) === value)
          if (here) refuses(() => place.file(rows), /already here/)
          else sets.push({ run: place.file(rows).run, says, undone: false })
        } else if (what < 7) {
          const [d, value] = [day(), 1 + dice(2)]
          steps += ` typed ${d.slice(-2)}=${value}`
          sets.push({ run: place.type(d, value).run, says: new Map([[`${place.keys[0]} ${d}`, value]]), undone: false })
        } else {
          const one = open[dice(open.length)]
          steps += ` undo ${sets.indexOf(one)}`
          undoImport(ctx(), one.run)
          one.undone = true
        }
        const should = new Map(sets.filter((s) => !s.undone).flatMap((s) => [...s.says]))
        const is = db().all<{ metric: string; day: Day; value: number }>('SELECT metric, day, value FROM metric_points WHERE subject_id=?', place.id).map((p): [string, number] => [`${p.metric} ${p.day}`, p.value])
        assert.deepEqual(is.sort(), [...should].sort(), steps)
      }
    }
  })
  it('reads the files of Meta: UTF-16, a table per number under each other', () => {
    const text = ['sep=,', '"Views"', '"Date","Primary"', '"2026-12-01T00:00:00","1200"', '"2026-12-02T00:00:00","1300"', '', '"Reach"', '"Date","Primary"', '"2026-12-01T00:00:00","800"', '"2026-12-02T00:00:00","900"', ''].join('\r\n')
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
    assert.ok(decodeText(bytes).includes('Primary'))
    assert.deepEqual(unstack([['Views'], ['Date', 'Primary'], ['2026-12-01', '5'], ['Reach'], ['Date', 'Primary'], ['2026-12-01', '3']]), [['Date', 'Views', 'Reach'], ['2026-12-01', '5', '3']])
    const done = bring(bytes, 'Instagram insights.csv')
    assert.equal(done.values, 4)
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-02'), 1300)
    assert.equal(point('account', ZERO.ig, 'reach', '2026-12-02'), 900)
  })
  it('finds posts by link, by the minute or by their first words, and leaves out the ones it does not know', () => {
    const [a, b] = [post({ url: 'https://www.instagram.com/reel/DAbc_123/', title: 'Kopi susu' }), post({ title: 'Tiga cara membuat sirup lebih segar', live: NOW - 9 * DAY })]
    const done = bring(file('Post ID,Description,Permalink,Publish time,Date,Views,Saves', '1799,"Kopi, susu",https://www.instagram.com/p/DAbc_123/,12/23/2026 03:00,Lifetime,"5,200",31', '1800,Tiga cara membuat sirup lebih segar,,,Lifetime,"1,100",', '1801,Milik orang lain,https://www.instagram.com/p/ZZZZZZZ/,,Lifetime,9,9'), 'Instagram posts.csv')
    assert.equal(done.rows, 2)
    assert.equal(postValues(ctx(), [a]).get(a)!.views, 5200)
    assert.equal(postValues(ctx(), [b]).get(b)!.views, 1100)
    assert.equal(postValues(ctx(), [b]).get(b)!.saves ?? null, null)
    const look = previewImport(ctx(), file('Permalink,Views', 'https://www.instagram.com/p/ZZZZZZZ/,9'), 'Instagram posts.csv')
    assert.equal(look.counts.left, 1)
    assert.ok(look.problems.some((p) => p.text === 'This post is not in the dashboard.'))
    // The post of somebody else began with the same words. The row with the right link counts, although it comes first.
    const both = previewImport(ctx(), file('Description,Permalink,Views', 'Tiga cara membuat sirup lebih segar,https://www.instagram.com/p/DAbc_123/,70', 'Tiga cara membuat sirup lebih segar,,50', 'Tiga cara membuat sirup lebih segar,,60'), 'Instagram posts.csv')
    assert.deepEqual(both.rows.map((r) => r.postId), [a, null, null])
    assert.ok(both.problems.some((p) => p.text.startsWith('Several rows could be the same post.') && p.n === 2))
  })
  it('opens a workbook at the sheet with the numbers and reads the days of Excel', () => {
    const book = workbook({ Catatan: [['Dibuat oleh tim & admin']], Data: [['Date', 'Video views', 'Watch time (hours)'], [46357, 1200, 3.5], [46358, 1300, 4]] })
    // The examples show the dates that people see in Excel, not the numbers behind them.
    assert.deepEqual(previewImport(ctx(), book, 'tiktok.xlsx', {}).columns.map((c) => c.samples), [['2026-12-01', '2026-12-02'], ['1200', '1300'], ['3.5', '4']])
    const done = bring(book, 'tiktok.xlsx', { accountId: ZERO.tt })
    assert.equal(done.values, 4)
    assert.equal(point('account', ZERO.tt, 'views', '2026-12-01'), 1200)
    assert.equal(point('account', ZERO.tt, 'watch_ms', '2026-12-02'), 4 * 3_600_000)
  })
  it('reads its own template back, for the right account', () => {
    const empty = template(ctx(), { accountId: ZERO.tt, kind: 'days', lang: 'id' })
    refuses(() => bring(Buffer.from(empty.csv), empty.name), /nothing to import/)
    const lines = empty.csv.trim().split('\r\n')
    const at = readCsv(empty.csv)[0].findIndex((n) => guessRole(n, 'tiktok') === 'views')
    assert.ok(at > 0)
    const cells = lines[1].split(';')
    cells[at] = '1500'
    const done = bring(Buffer.from([lines[0], cells.join(';')].join('\r\n')), empty.name)
    assert.equal(done.values, 1)
    assert.equal(point('account', ZERO.tt, 'views', cells[0]), 1500)
  })
  it('says what is wrong with a row and never guesses', () => {
    const look = previewImport(ctx(), file('Tanggal;Tayangan;Suka', '01/12/2026;banyak;3', '01/02/2027;5;5', 'kemarin;5;5', '02/12/2026;-5;1'), 'x.csv', { accountId: ZERO.ig })
    assert.equal(look.counts.ready, 2)
    assert.equal(look.counts.left, 2)
    assert.deepEqual(look.problems.map((p) => p.text).sort(), ['This day is in the future.', 'This is not a date.', '{column}: a number below zero cannot be right.', '{column}: “{value}” is not a number.'])
    assert.deepEqual(previewImport(ctx(), file('Date,Views', '04/03/2026,5'), 'x.csv', { accountId: ZERO.ig }).unsure, ['order'])
  })
  it('refuses what is not a table', () => {
    refuses(() => previewImport(ctx(), Buffer.alloc(0), 'x.csv'), /empty/)
    refuses(() => previewImport(ctx(), Buffer.from('a'), 'x.csv'), 400)
    refuses(() => previewImport(ctx(), Buffer.from('%PDF-1.7 something'), 'x.pdf'), /PDF/)
    // A screenshot of the numbers holds none that anybody could read. So begin a PNG, a JPG, a GIF, a HEIC and a MOV.
    const starts = { picture: ['89504e470d0a1a0a0000000d', 'ffd8ffe000104a4649460001', '474946383961010001008000', '000000186674797068656963'], video: ['000000186674797071742020'] }
    for (const [what, all] of Object.entries(starts)) for (const start of all) refuses(() => previewImport(ctx(), Buffer.from(start + '0a312c320a332c34', 'hex'), 'statistik.csv'), new RegExp(`^This is a ${what}\\.`))
    refuses(() => previewImport(ctx(), Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), 'x.xls'), /old Excel/)
    refuses(() => previewImport(ctx(), Buffer.from('PK\x03\x04 broken'), 'x.xlsx'), 400)
    refuses(() => previewImport(ctx(), daily, 'x.csv', { roles: { 1: 'views', 2: 'views' } }), /same meaning/)
  })
  it('takes only the days of a small file from it, and leaves what the posts collected on all others', () => {
    // Buffer gives running totals of posts and nothing about the account.
    const id = post({ account: ZERO.tt, format: 'video', live: at('2026-12-01', '10:00') })
    collected(id, 'views', { 0: 1000, 1: 1500, 2: 1800, 3: 2000, 4: 2100 })
    collected(id, 'likes', { 0: 10, 1: 20, 2: 30, 3: 40, 4: 50 })
    collected(id, 'comments', { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5 })
    const span = { from: '2026-12-01', to: '2026-12-05', accounts: [ZERO.tt], compare: 'none' as const }
    assert.deepEqual([report(ctx(), span).totals.views.value, report(ctx(), span).totals.views.days], [2100, 5])
    bring(file('Date,Video views', '2026-12-02,900', '2026-12-03,"1,100"'), 'tiktok.csv', { accountId: ZERO.tt })
    const { totals } = report(ctx(), span)
    assert.deepEqual(series(ctx(), span, 'views').accounts[0].values, [1000, 900, 1100, 200, 100])
    assert.deepEqual([totals.views.value, totals.views.days, totals.views.posts], [3300, 5, true])
    assert.equal(totals.interactions.value, 55)
    // What the network said about each post stays, also with a file beside it, so nobody can type the day of the whole account.
    refuses(() => addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-05', values: { views: 700 } }), 409)
    // The day of the file and the same day of the posts are two different numbers, so no change is made out of them.
    assert.equal(report(ctx(), { from: '2026-12-03', to: '2026-12-04', accounts: [ZERO.tt] }).totals.views.fair, null)
    // When the network itself reports the account, a day without a number is a gap that the posts do not hide.
    days(ZERO.tt, 'views', '2026-12-01', [5000, null, null, 6000, null], { source: 'tiktok' })
    assert.deepEqual(series(ctx(), span, 'views').accounts[0].values, [5000, 900, 1100, 6000, null])
    db().run("DELETE FROM metric_points WHERE source='file'")
    assert.deepEqual(series(ctx(), span, 'views').accounts[0].values, [5000, null, null, 6000, null])
  })
  it('is done with a hostile file before anybody notices', () => {
    // Everybody waits while a file is read. Each of these takes a few kilobytes and used to take from seconds to minutes.
    const quick = (bytes: Buffer, name: string, answer: RegExp | null = null) => {
      const start = performance.now()
      if (answer) refuses(() => previewImport(ctx(), bytes, name, { accountId: ZERO.ig }), answer)
      else previewImport(ctx(), bytes, name, { accountId: ZERO.ig })
      const took = Math.round(performance.now() - start)
      assert.ok(took < 3000, `${name} took ${took} ms`)
    }
    const heads = '<row><c t="inlineStr"><is><t>Date</t></is></c><c t="inlineStr"><is><t>Views</t></is></c></row>'
    // All sheets of a file share one limit, and what is empty counts too.
    const empty = heads + '<row/>'.repeat(400_000)
    quick(workbook({ A: empty, B: empty, C: empty, D: empty }), 'empty rows.xlsx', /too large/)
    quick(workbook({ A: heads + `<row>${'<c s="1"/>'.repeat(200)}</row>`.repeat(8000) }), 'empty cells.xlsx', /too large/)
    // One long text, to which thousands of rows point.
    const rows = (n: number) => Array.from({ length: n }, () => '<row><c><v>46357</v></c><c t="s"><v>0</v></c></row>').join('')
    quick(workbook({ A: '<row><c t="inlineStr"><is><t>Date</t></is></c><c t="inlineStr"><is><t>Watch time</t></is></c></row>' + rows(5000) }, ['1'.repeat(100_000) + 'x']), 'one text.xlsx')
    quick(file(`${'('.repeat(100_000)},Views`, '1,2'), 'one name.csv')
    quick(file('Date,Views', `x${'"'.repeat(300_000)},2`), 'quotes.csv')
    // The limits themselves: 20.000 rows are read, one more is refused, also when Excel wrote them.
    const days = (n: number) => Array.from({ length: n }, (_, i) => `2026-12-01,${i}`)
    assert.equal(previewImport(ctx(), file('Date,Views', ...days(19_999)), 'x.csv', { accountId: ZERO.ig }).file.rows, 19_999)
    refuses(() => previewImport(ctx(), file('Date,Views', ...days(20_000)), 'x.csv', { accountId: ZERO.ig }), /too large/)
    refuses(() => previewImport(ctx(), workbook({ A: heads + rows(20_000) }, ['5']), 'x.xlsx', { accountId: ZERO.ig }), /too large/)
    // Such a sheet does no harm next to the one with the numbers.
    assert.equal(previewImport(ctx(), workbook({ Mentah: heads.replace('Views', 'Lain') + rows(20_000), Data: [['Date', 'Views', 'Likes'], [46357, 5, 1]] }, ['5']), 'x.xlsx', { accountId: ZERO.ig }).settings.sheet, 'Data')
  })
  it('asks for the stored numbers once, and not for every cell of a file', () => {
    let asked = 0
    const db = ctx().db
    const counting = { ...ctx(), db: { ...db, get: (...a: Parameters<typeof db.get>) => (asked++, db.get(...a)), all: (...a: Parameters<typeof db.all>) => (asked++, db.all(...a)) } } as ReturnType<typeof ctx>
    const look = previewImport(counting, file('Date,Views,Likes,Followers', ...Array.from({ length: 400 }, (_, i) => `${addDays('2025-11-01', i)},${i},1,${i}`)), 'x.csv', { accountId: ZERO.tt })
    assert.equal(look.counts.values, 1200)
    assert.ok(asked < 40, `${asked} questions to the database`)
    // A year of posts and a long list of titles.
    const posts = Array.from({ length: 2000 }, (_, i) => ({ id: `p${i}`, url: '', externalId: '', bornAt: i * 3_600_000, title: `Judul nomor ${i} tentang sirup`, caption: 'Teks yang panjang. '.repeat(50) + i }))
    const start = performance.now()
    assert.equal(assign(posts, posts.map((p) => ({ text: p.title }))).filter((f, i) => f.post === posts[i]).length, 2000)
    assert.ok(performance.now() - start < 3000)
  })
  it('keeps numbers that a person types, and marks who gave them', () => {
    assert.equal(addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-20', values: { views: 500, followers: 9000 } }).saved, 2)
    assert.equal(addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-20', values: { views: 600 } }).replaced, 1)
    assert.equal(point('account', ZERO.tt, 'views', '2026-12-20'), 600)
    assert.equal(db().get("SELECT source FROM metric_points WHERE metric='views'")!.source, 'person')
    addNumbers(ctx(), { accountId: ZERO.ig, day: '2026-12-20', reachDays: 28, values: { reach: 4000 } })
    assert.equal(point('account', ZERO.ig, 'reach:28', '2026-12-20'), 4000)
    refuses(() => addNumbers(ctx(), { accountId: ZERO.tt, day: '2027-01-01', values: { views: 1 } }), /future/)
    refuses(() => addNumbers(ctx(), { accountId: ZERO.tt, values: { views: -1 } }), /below zero/)
    refuses(() => addNumbers(ctx(), { accountId: ZERO.tt, values: { net_sales: 1 } }), /cannot be typed/)
    refuses(() => addNumbers(ctx(), { accountId: 'ac_zfit_ig', values: { views: 1 } }), 404)
    const old = post({ live: at('2026-12-20', '10:00') })
    refuses(() => addNumbers(ctx(), { postId: old, day: '2026-12-19', values: { views: 1 } }), /not live yet/)
  })
  it('never puts a typed number or a file in the place of what a network reported', () => {
    const app = ctx('zero', 'claude')
    const reel = post({ live: at('2026-12-20', '10:00') })
    collected(reel, 'views', { 1: 900, 7: 5200 })
    days(ZERO.ig, 'views', '2026-12-25', [1000, 1100])
    days(ZERO.ig, 'followers', '2026-12-25', [10_000, 10_010], { kind: 'total' })
    for (const who of [ctx(), app]) {
      refuses(() => addNumbers(who, { postId: reel, day: '2026-12-27', values: { views: 9_999_999 } }), /reported this itself/)
      // A total of today would hide the one that was read yesterday.
      refuses(() => addNumbers(who, { postId: reel, values: { views: 9_999_999 } }), 409)
      refuses(() => addNumbers(who, { accountId: ZERO.ig, day: '2026-12-26', values: { views: 8_888_888 } }), 409)
      refuses(() => addNumbers(who, { accountId: ZERO.ig, values: { followers: 1 } }), 409)
    }
    assert.deepEqual([point('post', reel, 'views', '2026-12-27'), point('post', reel, 'views', '2026-12-28')], [5200, null])
    // What the network did not say can still be typed, and the answer names what stayed.
    const done = addNumbers(ctx(), { accountId: ZERO.ig, day: '2026-12-26', values: { views: 7, clicks: 40 } })
    assert.deepEqual([done.saved, done.kept, done.platform], [1, ['views'], 'Instagram'])
    assert.deepEqual([point('account', ZERO.ig, 'views', '2026-12-26'), point('account', ZERO.ig, 'clicks', '2026-12-26')], [1100, 40])
    addNumbers(ctx(), { accountId: ZERO.ig, day: '2026-12-10', values: { followers: 9000 } })
    // Weeks after the last reading the network says nothing any more, so people go on by hand.
    const old = post({ live: at('2026-11-20', '10:00') })
    collected(old, 'views', { 1: 300 })
    assert.equal(addNumbers(ctx(), { postId: old, values: { views: 800 } }).saved, 1)
    // The same rule for a file, and a later reading of the network takes the place of a typed number.
    const look = previewImport(ctx(), file('Tanggal;Tayangan;Suka', '26/12/2026;5;6', '27/12/2026;5;6'), 'rekap.csv', { accountId: ZERO.ig })
    assert.equal(look.counts.values, 3)
    assert.ok(look.problems.some((p) => p.text === '{column}: {platform} reported this itself, so its number stays.' && p.n === 1))
    days(ZERO.ig, 'clicks', '2026-12-26', [31])
    assert.equal(point('account', ZERO.ig, 'clicks', '2026-12-26'), 31)
    assert.deepEqual(undoImport(ctx(), done.run), { removed: 0, restored: 0 })
    assert.equal(point('account', ZERO.ig, 'clicks', '2026-12-26'), 31)
  })
  it('lays the given days of interactions and growth over what follows from the reports, and takes no other day away', () => {
    const app = ctx('zero', 'claude')
    const span = { from: '2026-12-20', to: '2026-12-28', compare: 'none' as const }
    const cell = (id: string, key: MetricKey) => {
      const { value, days, typed } = report(ctx(), { ...span, accounts: [id] }).totals[key]
      return [value, days, !!typed]
    }
    const line = (id: string, key: MetricKey) => series(ctx(), { ...span, accounts: [id] }, key).accounts[0].values
    // TikTok gives each kind, who came and who left, all some days late, and the followers of today. Instagram gives its followers.
    const kinds = { likes: [10, 20, 30, 40, 50, 60, 70], comments: [1, 2, 3, 4, 5, 6, 7], shares: [1, 1, 1, 1, 1, 1, 1], follows: [9, 9, 9, 9, 9, 9, 9], unfollows: [2, 2, 2, 2, 2, 2, 2] }
    for (const [key, list] of Object.entries(kinds)) days(ZERO.tt, key, '2026-12-20', list)
    days(ZERO.tt, 'followers', '2026-12-20', [500, 500, 500, 500, 500, 600, 600, 600, 600], { kind: 'total' })
    days(ZERO.ig, 'followers', '2026-12-20', [1000, 1010, 1030, 1035, 1040, 1050, 1060], { kind: 'total' })
    assert.deepEqual([cell(ZERO.tt, 'interactions'), cell(ZERO.tt, 'growth'), cell(ZERO.ig, 'growth')], [[315, 7, false], [49, 7, false], [60, 6, false]])
    const sets = [addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-27', values: { interactions: 30, growth: 4 } }), addNumbers(app, { accountId: ZERO.ig, day: '2026-12-27', values: { growth: 5 } })]
    assert.deepEqual([cell(ZERO.tt, 'interactions'), cell(ZERO.tt, 'growth'), cell(ZERO.ig, 'growth')], [[345, 8, true], [53, 8, true], [65, 7, true]])
    assert.deepEqual([line(ZERO.tt, 'interactions'), line(ZERO.ig, 'growth')], [[12, 23, 34, 45, 56, 67, 78, 30, null], [null, 10, 20, 5, 5, 10, 10, 5, null]])
    // What follows from the reports of a day is reported too, so nobody types over it, and a file leaves it alone.
    for (const who of [ctx(), app]) {
      for (const key of ['interactions', 'growth']) refuses(() => addNumbers(who, { accountId: ZERO.tt, day: '2026-12-22', values: { [key]: 5 } }), /reported this itself/)
      refuses(() => addNumbers(who, { accountId: ZERO.ig, day: '2026-12-22', values: { growth: 5 } }), /reported this itself/)
    }
    const week = file('Tanggal,Interaksi,Pertumbuhan pengikut', ...[22, 23, 24, 25, 26, 27, 28].map((day) => `2026-12-${day},6,1`))
    const look = previewImport(ctx(), week, 'TikTok.csv', { accountId: ZERO.tt })
    assert.deepEqual([look.counts.values, look.counts.replaced, look.problems.map((p) => [p.vars!.column, p.n])], [4, 2, [['Interaksi', 5], ['Pertumbuhan pengikut', 5]]])
    bring(week, 'TikTok.csv', { accountId: ZERO.tt })
    assert.deepEqual([cell(ZERO.tt, 'interactions'), cell(ZERO.tt, 'growth')], [[327, 9, false], [51, 9, false]])
    // Who came and who left can come from a file for a few days. The followers still say what happened on the others.
    bring(file('Tanggal,Pengikut baru,Berhenti mengikuti', '2026-12-21,3,1', '2026-12-28,8,2'), 'Instagram.csv', { accountId: ZERO.ig })
    assert.deepEqual([cell(ZERO.ig, 'growth'), line(ZERO.ig, 'growth')], [[71, 8, true], [null, 10, 20, 5, 5, 10, 10, 5, 6]])
    // Then the network reports these days as well, and what came by hand for them gives way.
    for (const [key, value] of Object.entries({ likes: 80, comments: 8, shares: 1, follows: 9, unfollows: 2 })) days(ZERO.tt, key, '2026-12-27', [value])
    days(ZERO.ig, 'followers', '2026-12-27', [1075], { kind: 'total' })
    assert.deepEqual([cell(ZERO.tt, 'interactions'), cell(ZERO.tt, 'growth'), cell(ZERO.ig, 'growth')], [[315 + 89 + 6, 9, false], [49 + 7 + 1, 9, false], [75 + 6, 8, false]])
    assert.deepEqual([report(ctx(), span).notes.some((n) => n.text.includes('typed in by')), undoImport(ctx(), sets[1].run)], [false, { removed: 0, restored: 0 }])
    // Likes alone are not all interactions, so here nobody knows them yet.
    days(ZERO.yt, 'likes', '2026-12-21', [5])
    addNumbers(ctx(), { accountId: ZERO.yt, day: '2026-12-21', values: { interactions: 9 } })
    assert.deepEqual(cell(ZERO.yt, 'interactions'), [9, 1, true])
  })
  it('adds a kind of interactions that came by hand on its own days, and takes no other day away with it', () => {
    const span = { from: '2026-12-22', to: '2026-12-28', compare: 'none' as const, accounts: [ZERO.fb] }
    const shown = () => {
      const { value, days, typed } = report(ctx(), span).totals.interactions
      return [value, days, !!typed, series(ctx(), span, 'interactions').accounts[0].values]
    }
    // Facebook gives the likes and the comments of the page, and no shares.
    days(ZERO.fb, 'likes', '2026-12-15', Array(14).fill(15))
    days(ZERO.fb, 'comments', '2026-12-15', Array(14).fill(5))
    const before = [140, 7, false, [20, 20, 20, 20, 20, 20, 20]]
    assert.deepEqual(shown(), before)
    const typed = ['25', '26', '27', '28'].map((day) => addNumbers(ctx(), { accountId: ZERO.fb, day: `2026-12-${day}`, values: { shares: 2 } }).run)
    assert.deepEqual(shown(), [148, 7, true, [20, 20, 20, 22, 22, 22, 22]])
    for (const run of typed) undoImport(ctx(), run)
    const { run } = bring(file('Tanggal,Dibagikan', '2026-12-24,7'), 'Facebook.csv', { accountId: ZERO.fb })
    assert.deepEqual(shown(), [147, 7, false, [20, 20, 27, 20, 20, 20, 20]])
    undoImport(ctx(), run)
    assert.deepEqual(shown(), before)
    // Where the network gives only the likes, the days with another kind are known, and the others stay unknown.
    days(ZERO.yt, 'likes', '2026-12-22', Array(7).fill(30))
    addNumbers(ctx(), { accountId: ZERO.yt, day: '2026-12-23', values: { comments: 4 } })
    const { value, days: known } = report(ctx(), { ...span, accounts: [ZERO.yt] }).totals.interactions
    assert.deepEqual([value, known], [34, 1])
  })
  it('adds a kind that came by hand to a post as a running total, and takes no other day away with it', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const url = 'https://www.tiktok.com/@zerofoods.demo/video/7301'
    const [p, q] = [post({ account: ZERO.tt, format: 'video', live: at('2026-12-01', '10:00'), url, campaign: launch }), post({ account: ZERO.tt, format: 'video', live: at('2026-12-01', '10:00') })]
    const daily = (first: number, more: number) => Object.fromEntries(Array.from({ length: 28 }, (_, age) => [age, first + more * age]))
    // TikTok gives likes, comments and shares of each post every day, and no saves.
    for (const [key, first, more] of [['likes', 100, 10], ['comments', 10, 1], ['shares', 5, 1]] as const) collected(p, key, daily(first, more))
    for (const [key, first, more] of [['likes', 50, 5], ['comments', 5, 0], ['shares', 1, 0]] as const) collected(q, key, daily(first, more))
    const ask = (from: Day, more: object = {}) => {
      const { value, days } = report(ctx(), { from, to: '2026-12-28', compare: 'none', accounts: [ZERO.tt], ...more }).totals.interactions
      return [value && Math.round(value * 100) / 100, days]
    }
    const shown = () => [ask('2026-12-22'), ask('2026-12-15'), ask('2026-12-22', { campaign: launch }), ask('2026-12-01'), ask('2026-12-01', { campaign: launch })]
    const before = [[119, 7], [238, 14], [84, 7], [439 + 191, 28], [439, 28]]
    assert.deepEqual(shown(), before)
    const at5 = () => postReport(ctx(), p).curves.find((c) => c.metric === 'interactions')!.values[5]
    assert.equal(at5(), 115 + 5 * 12)
    // The first reading of an older post is no growth, so the week stays as it was. The whole life of the post has the saves in it.
    const after = [before[0], before[1], before[2], [439 + 191 + 12, 28], [451, 28]]
    const typed = addNumbers(ctx(), { postId: p, day: '2026-12-28', values: { saves: 12 } })
    assert.deepEqual([shown(), at5(), postValues(ctx(), [p]).get(p)!.interactions], [after, 175, 451])
    undoImport(ctx(), typed.run)
    const { run } = bring(file('Video link,Date,Favorites', `${url},2026-12-28,12`), 'TikTok.csv', { accountId: ZERO.tt })
    assert.deepEqual([shown(), at5()], [after, 175])
    // From the second reading on the week knows how many were new: 6 since 20 December, so 5.25 of them in these seven days.
    addNumbers(ctx(), { postId: p, day: '2026-12-20', values: { saves: 6 } })
    assert.deepEqual([ask('2026-12-22'), ask('2026-12-22', { campaign: launch })], [[124.25, 7], [89.25, 7]])
    undoImport(ctx(), run)
    assert.deepEqual(ask('2026-12-22'), [119, 7])
  })
  it('keeps what two readings of the followers say together when somebody types the growth of a day between them', () => {
    const span = { from: '2026-12-01', to: '2026-12-28', compare: 'none' as const, accounts: [ZERO.ig] }
    const growth = () => {
      const { value, days } = report(ctx(), span).totals.growth
      return [value, days, series(ctx(), span, 'growth').accounts[0]?.values.slice(0, 10)]
    }
    const type = (day: Day, values: Record<string, number>) => addNumbers(ctx(), { accountId: ZERO.ig, day, values })
    type('2026-12-01', { followers: 1000 })
    type('2026-12-08', { followers: 1070 })
    assert.deepEqual(growth(), [70, 7, undefined])
    type('2026-12-05', { growth: 30 })
    assert.deepEqual(growth(), [70, 7, [null, null, null, null, 30, null, null, null, null, null]])
    type('2026-12-10', { growth: 4 })
    assert.deepEqual(growth(), [74, 8, [null, null, null, null, 30, null, null, null, null, 4]])
    // When every one of these days is given on its own, those count as given, and the next week as before.
    for (const day of ['02', '03', '04', '06', '07', '08']) type(`2026-12-${day}`, { growth: 5 })
    assert.deepEqual(growth(), [30 + 6 * 5 + 4, 8, [null, 5, 5, 5, 30, 5, 5, 5, null, 4]])
    type('2026-12-15', { followers: 1100 })
    assert.deepEqual(growth(), [30 + 6 * 5 + 30, 14, [null, 5, 5, 5, 30, 5, 5, 5, null, 4]])
  })
  it('knows all interactions of a post from its kinds, and takes the newest of both', () => {
    const app = ctx('zero', 'claude')
    const span = { from: '2026-12-01', to: '2026-12-28', compare: 'none' as const, accounts: [ZERO.tt] }
    const shown = (id: string) => {
      const { values, typed } = content(ctx(), span).rows.find((r) => r.id === id)!
      return [values.interactions, !!typed.interactions, postReport(ctx(), id).curves.find((c) => c.metric === 'interactions')!.values.findLast((v) => v !== null)]
    }
    const video = post({ account: ZERO.tt, format: 'video', live: at('2026-12-20', '10:00') })
    const counts = { views: 12_300, likes: 1118, comments: 54, shares: 62, saves: 118 }
    for (const [key, value] of Object.entries(counts)) collected(video, key, { 1: value / 2, 5: value })
    for (const day of ['2026-12-24', '2026-12-26', '2026-12-28']) for (const who of [ctx(), app]) refuses(() => addNumbers(who, { postId: video, day, values: { interactions: 5 } }), /reported this itself/)
    assert.deepEqual(shown(video), [1352, false, 1352])
    // Weeks after the last reading people go on by hand. The older days stay as the network told them.
    const old = post({ account: ZERO.tt, format: 'video', live: at('2026-12-01', '10:00') })
    collected(old, 'likes', { 1: 100, 5: 300 })
    collected(old, 'comments', { 1: 10, 5: 30 })
    const { totals } = report(ctx(), span)
    const [total, line] = [totals.interactions.value!, series(ctx(), span, 'interactions').accounts[0].values]
    const typed = addNumbers(app, { postId: old, day: '2026-12-26', values: { interactions: 500 } })
    assert.deepEqual([shown(old), report(ctx(), span).totals.interactions.value], [[500, true, 500], total + 170])
    assert.deepEqual(series(ctx(), span, 'interactions').accounts[0].values.slice(0, 6), line.slice(0, 6))
    // The network speaks again: its kinds are newer than what was typed.
    collected(old, 'likes', { 27: 620 })
    collected(old, 'comments', { 27: 62 })
    assert.deepEqual([shown(old), report(ctx(), span).totals.interactions.value], [[682, false, 682], total + 352])
    undoImport(ctx(), typed.run)
    assert.deepEqual([shown(old), report(ctx(), span).totals.interactions.value], [[682, false, 682], total + 352])
    // A number typed in the morning gives way when the network reports the same day later on.
    const young = post({ account: ZERO.tt, format: 'video', live: at('2026-12-27', '10:00') })
    addNumbers(app, { postId: young, values: { interactions: 5 } })
    collected(young, 'likes', { 1: 40 })
    collected(young, 'comments', { 1: 3 })
    assert.deepEqual(shown(young), [43, false, 43])
    // Where the network counts all of them itself, a few kinds that somebody types are never the whole.
    const reel = post({ account: ZERO.tt, format: 'video', live: at('2026-12-20', '10:00') })
    collected(reel, 'interactions', { 1: 400, 7: 650 })
    const sum = report(ctx(), span).totals.interactions.value
    addNumbers(ctx(), { postId: reel, day: '2026-12-28', values: { likes: 10, comments: 2 } })
    assert.deepEqual([shown(reel), report(ctx(), span).totals.interactions.value], [[650, false, 650], sum])
  })
  it('marks growth that starts from a typed number, and leaves the room between two readings alone', () => {
    addNumbers(ctx(), { accountId: ZERO.ig, day: '2026-11-30', values: { followers: 10 } })
    days(ZERO.ig, 'followers', '2026-12-01', [10_000, 10_010], { kind: 'total' })
    days(ZERO.ig, 'followers', '2026-12-20', [10_300], { kind: 'total' })
    const old = post({ live: at('2026-11-20', '10:00') })
    addNumbers(ctx(), { postId: old, day: '2026-11-25', values: { views: 1 } })
    collected(old, 'views', { 15: 5000 })
    const shown = report(ctx(), { from: '2026-12-01', to: '2026-12-28', compare: 'none' })
    assert.deepEqual([shown.totals.growth.value, shown.totals.growth.typed], [10_300 - 10, [ZERO.ig]])
    assert.deepEqual(shown.totals.views.typed, [ZERO.ig])
    refuses(() => addNumbers(ctx(), { accountId: ZERO.ig, day: '2026-12-12', values: { followers: 1 } }), 409)
    refuses(() => addNumbers(ctx(), { accountId: ZERO.ig, day: '2026-12-22', values: { followers: 1 } }), 409)
  })
  it('keeps the sum of the posts when the network reports a number only for each post', () => {
    const one = post({ account: ZERO.tt, format: 'video', live: at('2026-12-05', '10:00') })
    const span = { from: '2026-12-01', to: '2026-12-28', compare: 'none' as const }
    const views = () => report(ctx(), span).totals.views
    // Typed before the network said anything: that is all there is.
    addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-26', values: { views: 9_999_999, likes: 5 } })
    assert.deepEqual([views().value, views().typed], [9_999_999, [ZERO.tt]])
    collected(one, 'views', { 1: 300, 5: 700 })
    assert.deepEqual([views().value, views().typed, views().posts], [700, undefined, true])
    refuses(() => addNumbers(ctx('zero', 'claude'), { accountId: ZERO.tt, day: '2026-12-27', values: { views: 8 } }), 409)
    refuses(() => addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-27', values: { views: 8 } }), 409)
    // A file of the network counts for its own days. The posts keep the others, and what was typed still does not push them aside.
    bring(file('Tanggal;Tayangan', '20/12/2026;4000', '21/12/2026;5000'), 'tiktok.csv', { accountId: ZERO.tt })
    assert.deepEqual([views().value, views().typed, views().posts], [700 + 9000, undefined, true])
  })
  it('lets an app fill gaps, and never write over what a person gave', () => {
    const app = ctx('zero', 'claude')
    addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-20', values: { views: 500 } })
    bring(file('Tanggal;Suka', '20/12/2026;60'), 'tiktok.csv', { accountId: ZERO.tt })
    refuses(() => addNumbers(app, { accountId: ZERO.tt, day: '2026-12-20', values: { views: 9, likes: 9 } }), /an app cannot replace it/)
    assert.deepEqual(addNumbers(app, { accountId: ZERO.tt, day: '2026-12-20', values: { views: 9, shares: 9 } }).kept, ['views'])
    assert.equal(addNumbers(app, { accountId: ZERO.tt, day: '2026-12-20', values: { shares: 12 } }).replaced, 1)
    assert.equal(addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-20', values: { shares: 14 } }).replaced, 1)
    assert.deepEqual(['views', 'likes', 'shares'].map((k) => point('account', ZERO.tt, k, '2026-12-20')), [500, 60, 14])
  })
  it('says next to every typed number who typed it, and takes the typed ones back', () => {
    const app = ctx('zero', 'claude')
    const person = actorFor('zero', 'manager').name
    const video = post({ account: ZERO.tt, format: 'video', live: at('2026-12-20', '10:00') })
    days(ZERO.ig, 'views', '2026-12-01', [1000])
    collected(video, 'views', { 1: 700 })
    addNumbers(ctx(), { postId: video, day: '2026-12-22', values: { likes: 30, comments: 6 } })
    const typed = addNumbers(app, { accountId: ZERO.fb, day: '2026-12-26', values: { views: 8_000 } })
    const span = { from: '2026-12-01', to: '2026-12-28', compare: 'none' as const }
    const shown = report(ctx(), span)
    assert.deepEqual(shown.totals.views.typed, [ZERO.fb])
    assert.deepEqual([ZERO.ig, ZERO.tt, ZERO.fb].map((id) => shown.accounts.find((a) => a.id === id)!.cells.views!.typed), [undefined, undefined, [ZERO.fb]])
    // Typing is no reading, so the page does not say that the account was read just now.
    assert.equal(shown.accounts.find((a) => a.id === ZERO.fb)!.readAt, null)
    const by = `Claude (${(app.actor as { userName: string }).userName})`
    assert.deepEqual(shown.notes[0], { sources: true, text: '{accounts}: some of these numbers were typed in by {names}. No network reported them.', vars: { accounts: 'TikTok zerofoods.demo, Facebook ZERO Foods Demo', names: `${person}, ${by}` } })
    assert.deepEqual(series(ctx(), span, 'views').marks.map((m) => [m.day, m.to, m.vars]), [['2026-12-26', undefined, { account: 'Facebook ZERO Foods Demo', names: by }]])
    const [row] = content(ctx(), span).rows
    assert.deepEqual(Object.entries(row.typed).map(([key, who]) => [key, who!.name]).sort(), [['comments', person], ['engagement', person], ['interactions', person], ['likes', person]])
    assert.equal(postReport(ctx(), video).typed[0].keys.join(), 'likes,comments')
    assert.deepEqual(ask(ctx(), { ...span, measures: ['views', 'visits'] }).rows[0].values.views.typed, ['Facebook ZERO Foods Demo'])
    assert.match(exportCsv(ctx(), span, 'posts', 'id').csv, new RegExp(`Diketik, bukan dilaporkan[^]*${person}: Suka, Komentar`))
    assert.match(exportCsv(ctx(), span, 'overview', 'id').csv, /Sebagian diketik: [^.]*Facebook ZERO Foods Demo\./)
    // The list of what came by hand has the files and the typed numbers, each with a way back.
    assert.deepEqual(listImports(ctx()).map((x) => [x.typed, x.left, x.by!.name]), [[true, 1, 'Claude'], [true, 2, person]])
    refuses(() => undoImport(ctx('zfit'), typed.run), 404)
    assert.deepEqual(undoImport(ctx(), typed.run), { removed: 1, restored: 0 })
    assert.equal(report(ctx(), span).totals.views.typed, undefined)
    assert.equal(report(ctx(), span).accounts.find((a) => a.id === ZERO.fb)!.known, 0)
  })
  it('brings back what a typed number replaced', () => {
    bring(file('Tanggal;Tayangan', '20/12/2026;400'), 'tiktok.csv', { accountId: ZERO.tt })
    const one = addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-20', values: { views: 500 } })
    const two = addNumbers(ctx(), { accountId: ZERO.tt, day: '2026-12-20', values: { views: 600 } })
    undoImport(ctx(), one.run)
    assert.equal(point('account', ZERO.tt, 'views', '2026-12-20'), 600)
    assert.deepEqual(undoImport(ctx(), two.run), { removed: 1, restored: 1 })
    assert.equal(point('account', ZERO.tt, 'views', '2026-12-20'), 400)
  })
})

describe('results of ads', () => {
  const span = { from: '2026-12-01', to: '2026-12-28', compare: 'none' as const }
  const four = (id: string, day: Day, network = 'meta') => ['impressions', 'clicks', 'est_orders', 'est_sales'].map((key) => point('campaign', id, `${key}:${network}`, day))
  const page = (id: string) => getCampaign(ctx(), id, { from: span.from, to: span.to })
  const claims = (id: string) => page(id).estimates
  const meta = (...rows: string[]) => file('Day,Campaign name,Ad set name,Ad name,Reach,Impressions,Clicks (all),Link clicks,Purchases,Purchases conversion value,Amount spent (IDR),Reporting starts,Reporting ends', ...rows)

  it('gives each row of Meta to the campaign whose code it has, adds the ads of a day up and takes the best columns', () => {
    const [kopi, segar] = [campaign('Kopi susu', 'ZERO-0002'), campaign('Segar', 'ZERO-0003')]
    const bytes = meta(
      '2026-12-01,ZERO-0002 | Kopi susu,Pembeli,Video 1,4000,5000,90,40,3,"345,000","120,000",2026-12-01,2026-12-01',
      '2026-12-01,ZERO-0002 | Kopi susu,Baru,Video 2,900,1000,20,8,,,"30,000",2026-12-01,2026-12-01',
      // The code can stand in the name of the ad set or of the ad too, and people write it as they like.
      '2026-12-02,Iklan Desember,zero 0003 segar,Video 1,700,800,12,7,1,"92,000","20,000",2026-12-02,2026-12-02',
      '2026-12-02,Iklan Desember,Umum,Video es buah (zero0003),70,80,2,1,,,"2,000",2026-12-02,2026-12-02',
      ',,,,5000,6880,124,56,4,"437,000","172,000",2026-12-01,2026-12-28',
    )
    const look = previewImport(ctx(), bytes, 'Kampanye.csv')
    assert.deepEqual([look.settings.kind, look.settings.network, look.unsure], ['ads', 'meta', []])
    assert.deepEqual(look.ads!.groups.map((g) => [g.name, g.rows, g.campaignId, g.by]), [['ZERO-0002 | Kopi susu', 2, kopi, 'code'], ['Iklan Desember', 2, segar, 'code']])
    assert.deepEqual(look.columns.filter((c) => c.role !== 'skip').map((c) => c.role), ['day', 'campaign', 'adset', 'ad', 'impressions', 'clicks', 'est_orders', 'est_sales', 'start', 'end'])
    assert.equal(look.columns.find((c) => c.role === 'clicks')!.name, 'Link clicks')
    // What will be saved is added up already, the newest day first.
    assert.deepEqual(look.rows.map((r) => [r.label, r.day, r.values.impressions]), [['ZERO-0003 Segar', '2026-12-02', 880], ['ZERO-0002 Kopi susu', '2026-12-01', 6000]])
    assert.equal(db().get<{ n: number }>('SELECT count(*) AS n FROM metric_points')!.n, 0)
    const done = saveImport(ctx(), bytes, 'Kampanye.csv', look.settings)
    assert.deepEqual([done.values, done.rows], [8, 4])
    assert.deepEqual([four(kopi, '2026-12-01'), four(segar, '2026-12-02')], [[6000, 48, 3, 345_000], [880, 8, 1, 92_000]])
    // The people that ads reached cannot be added up, and what ads cost comes from Executive.
    assert.deepEqual(db().all<{ metric: string }>('SELECT DISTINCT metric FROM metric_points ORDER BY metric').map((r) => r.metric), ['clicks:meta', 'est_orders:meta', 'est_sales:meta', 'impressions:meta'])
    refuses(() => bring(bytes, 'Kampanye.csv'), /already here/)
  })
  it('reads the files of TikTok, Google and Shopee, also in Indonesian, and an Indonesian one of Meta', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    bring(file('Campaign name,By Day,Cost,Currency,Impressions,Clicks (all),Clicks (destination),Conversions,Purchases,Total purchase value', 'ZERO-0002 kopi,2026-12-03,90000,IDR,7000,80,60,9,2,210000', 'Total of 1 results,-,90000,IDR,7000,80,60,9,2,210000'), 'Laporan.csv')
    assert.deepEqual(four(id, '2026-12-03', 'tiktok'), [7000, 60, 2, 210_000])
    bring(file('Laporan kampanye', '1 Desember 2026 - 28 Desember 2026', 'Hari,Kampanye,Kode mata uang,Klik,Tayangan,Konversi,"Nilai konv."', '2026-12-04,ZERO-0002,IDR,31,"4.000","2,50","180.000,00"', 'Total: Kampanye, --,IDR,31,"4.000","2,50","180.000,00"'), 'Laporan kampanye.csv')
    assert.deepEqual(four(id, '2026-12-04', 'google'), [4000, 31, 2.5, 180_000])
    // Shopee says the period above the table. Only a file about one day can be used.
    bring(file('Laporan Iklan Shopee', 'Periode,05/12/2026 - 05/12/2026', '', 'Nama Iklan,Status,Dilihat,Jumlah Klik,Konversi,Omzet Penjualan,Biaya', 'Sirup karamel ZERO-0002,Berjalan,900,40,3,Rp276.000,Rp50.000'), 'iklan.csv')
    assert.deepEqual(four(id, '2026-12-05', 'shopee'), [900, 40, 3, 276_000])
    bring(file('Hari;Nama kampanye;Impresi;Klik tautan;Pembelian;Nilai konversi pembelian;Jumlah yang dibelanjakan (IDR);Awal pelaporan;Akhir pelaporan', '06/12/2026;ZERO-0002;5.000;44;2;210.000;75.000;06/12/2026;06/12/2026', '13/12/2026;ZERO-0002;5.100;45;1;99.000;75.000;13/12/2026;13/12/2026'), 'Pengelola.csv')
    assert.deepEqual([four(id, '2026-12-06'), four(id, '2026-12-13')], [[5000, 44, 2, 210_000], [5100, 45, 1, 99_000]])
    // Four networks for one campaign: what they say is added up, and the page says who said it and until when.
    const { ads, networks, days } = claims(id)
    assert.deepEqual([ads.impressions, ads.clicks, ads.est_orders, ads.est_sales], [22_000, 220, 10.5, 975_000])
    assert.deepEqual([networks, days], [['meta', 'tiktok', 'google', 'shopee'], { from: '2026-12-03', to: '2026-12-13' }])
    const told = kit.app.tools.find('campaigns_get')!.run(ctx(), { campaign: 'ZERO-0002', from: span.from, to: span.to }) as { platform_estimates: Record<string, unknown> }
    assert.deepEqual([told.platform_estimates.ads_on, told.platform_estimates.days_of_the_ads], [['Meta Ads', 'TikTok Ads', 'Google Ads', 'Shopee Ads'], days])
  })
  it('knows a network by its name anywhere, but by the names of its columns only from the columns, and asks when two fit', () => {
    campaign('Kopi susu', 'ZERO-0002')
    const [meta, google, shopee, tiktok] = ['Day,Campaign name,Impressions,Link clicks,Reporting starts', 'Campaign,Day,Impr.,Clicks', 'Nama Iklan,Tanggal,Dilihat,Jumlah Klik,Omzet Penjualan', 'Campaign name,By Day,Impressions,Clicks']
    const found = (name: string, heads: string) => {
      const { settings, unsure } = previewImport(ctx(), file(heads, heads.split(',').map((head) => (/day|tanggal|starts/i.test(head) ? '2026-12-21' : /name|^campaign|nama/i.test(head) ? 'ZERO-0002' : '7')).join()), name)
      return [settings.network, ...unsure]
    }
    for (const name of ['Meta ads by day.csv', 'Campaigns by day.csv', 'Facebook ads by day december.csv', 'Laporan by day Meta.csv', 'Omzet penjualan Meta.csv']) assert.deepEqual(found(name, meta), ['meta'], name)
    assert.deepEqual([found('Google ads by day.csv', google), found('Campaigns by day.csv', google), found('Shopee ads by day.csv', shopee), found('Iklan by day.csv', shopee)], [['google'], ['google'], ['shopee'], ['shopee']])
    assert.deepEqual([found('TikTok ads by day.csv', tiktok), found('Laporan Desember.csv', tiktok)], [['tiktok'], ['tiktok']])
    // Ads of Meta that lead to Shopee name both, and so does a file about two networks.
    const plain = 'Day,Campaign name,Impressions,Clicks'
    assert.deepEqual([found('Iklan Meta ke Shopee.csv', plain), found('Google dan Meta by day.csv', plain), found('Campaigns by day.csv', plain)], [['', 'network'], ['', 'network'], ['', 'network']])
  })
  it('leaves out the row with the sum of the others, also in a file about one single day', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    const seven = '2026-12-21'
    const times = ',Reporting starts,Reporting ends'
    const cases: [what: string, name: string, days: Day[], rows: string[]][] = [
      ['Meta, one day of the ad account', 'Meta.csv', [seven], [`Day,Account name,Impressions,Link clicks${times}`, `${seven},Zero Foods,5000,60,${seven},${seven}`, `,,5000,60,${seven},${seven}`]],
      ['Meta, one day without a column for it', 'Meta.csv', [seven], [`Nama akun,Impresi,Klik tautan,Awal pelaporan,Akhir pelaporan`, `Zero Foods,5000,60,${seven},${seven}`, `,5000,60,${seven},${seven}`]],
      ['Meta, the sum of a campaign above its day', 'Meta.csv', [seven], [`Campaign name,Day,Impressions,Link clicks${times}`, `ZERO-0002,,5000,60,${seven},${seven}`, `ZERO-0002,${seven},5000,60,${seven},${seven}`]],
      ['Meta, two days', 'Meta.csv', [seven, '2026-12-22'], [`Campaign name,Day,Impressions,Link clicks${times}`, `ZERO-0002,${seven},5000,60,${seven},${seven}`, 'ZERO-0002,2026-12-22,5000,60,2026-12-22,2026-12-22', `ZERO-0002,,10000,120,${seven},2026-12-22`]],
      ['Meta, one day by age and place', 'Meta.csv', [seven], [`Campaign name,Age,Placement,Impressions,Link clicks${times}`, `ZERO-0002,,,5000,60,${seven},${seven}`, `ZERO-0002,18-24,Feed,3000,40,${seven},${seven}`, `ZERO-0002,25-34,Feed,2000,20,${seven},${seven}`]],
      ['TikTok, by campaign', 'TikTok.csv', [seven], ['Campaign name,By Day,Impressions,Clicks (destination)', `ZERO-0002,${seven},5000,60`, 'Total of 1 results,-,5000,60']],
      ['TikTok, the ad account', 'TikTok.csv', [seven], ['By Day,Impressions,Clicks (destination)', `${seven},5000,60`, 'Total dari 1 hasil,5000,60']],
      ['TikTok, a sum with every day', 'TikTok.csv', [seven], ['By Day,Campaign name,Impressions,Clicks (destination)', `${seven},ZERO-0002,5000,60`, `${seven},Total,5000,60`]],
      ['Google, by campaign', 'Google.csv', [seven], ['Laporan kampanye', '21 Desember 2026 - 21 Desember 2026', 'Kampanye,Hari,Tayangan,Klik', `ZERO-0002,${seven},"5.000",60`, 'Total: Kampanye, --,"5.000",60', 'Total: Akun, --,"5.000",60']],
      ['Google, without the day', 'Google.csv', [seven], ['Campaign report', '21 December 2026 - 21 December 2026', 'Campaign,Impr.,Clicks', 'ZERO-0002,5000,60', ' --,5000,60']],
      ['Shopee, the day above', 'Shopee.csv', [seven], ['Periode,21/12/2026 - 21/12/2026', 'Urutan,Nama Iklan,Dilihat,Jumlah Klik', '1,ZERO-0002,5000,60', '-,Total,5000,60']],
      ['Shopee, a sum without a word', 'Shopee.csv', [seven], ['Periode,21/12/2026 - 21/12/2026', 'Nama Iklan,Dilihat,Jumlah Klik', 'ZERO-0002,5000,60', ',5000,60']],
    ]
    for (const [what, name, days, rows] of cases) {
      const look = previewImport(ctx(), file(...rows), name, { kind: 'ads', campaignId: id })
      const sums = what === 'Google, by campaign' ? 2 : 1
      const real = what === 'Meta, one day by age and place' ? 2 : days.length
      assert.deepEqual([look.unsure, look.counts.rows, look.counts.ready, look.counts.left, look.ads!.totals, look.problems], [[], real + sums, real, sums, sums, []], what)
      const { run } = saveImport(ctx(), file(...rows), name, look.settings)
      assert.deepEqual(days.map((day) => four(id, day, look.settings.network).slice(0, 2)), days.map(() => [5000, 60]), what)
      undoImport(ctx(), run)
    }
    // Sums also stand above pieces that nobody listed here, and above each other. Then their numbers tell.
    const split: [what: string, name: string, sums: number, rows: string[]][] = [
      ['Meta by time of day', 'Meta.csv', 1, [`Campaign name,Time of day (ad account time zone),Impressions,Link clicks${times}`, `ZERO-0002,,5000,60,${seven},${seven}`, `ZERO-0002,08:00:00 - 08:59:59,3000,40,${seven},${seven}`, `ZERO-0002,19:00:00 - 19:59:59,2000,20,${seven},${seven}`]],
      ['Meta by kind of device', 'Meta.csv', 1, ['Nama kampanye,Platform perangkat,Status,Impresi,Klik tautan,Awal pelaporan,Akhir pelaporan', `ZERO-0002,,aktif,5000,60,${seven},${seven}`, `ZERO-0002,Seluler,aktif,3000,40,${seven},${seven}`, `ZERO-0002,Desktop,nonaktif,2000,20,${seven},${seven}`]],
      ['a campaign, its ad set and its ads', 'Meta.csv', 2, [`Campaign name,Ad set name,Ad name,Impressions,Link clicks${times}`, `ZERO-0002,,,5000,60,${seven},${seven}`, `ZERO-0002,Muda,,5000,60,${seven},${seven}`, `ZERO-0002,Muda,Video,3000,40,${seven},${seven}`, `ZERO-0002,Muda,Foto,2000,20,${seven},${seven}`]],
      // The gender that nobody knows has the same empty piece as the sum, and it counts.
      ['TikTok, a sum next to an unknown gender', 'TikTok.csv', 1, ['Campaign name,Gender,By Day,Impressions,Clicks (destination)', `ZERO-0002,,${seven},5000,60`, `ZERO-0002,Female,${seven},3000,40`, `ZERO-0002,Male,${seven},1500,15`, `ZERO-0002,None,${seven},500,5`]],
    ]
    // An empty piece alone is no sum: nobody knows this gender or this place, but these people saw the ad.
    const real: typeof split = [
      ['TikTok, an unknown gender', 'TikTok.csv', 1, ['Campaign name,Gender,By Day,Impressions,Clicks (destination)', `ZERO-0002,Female,${seven},3000,40`, `ZERO-0002,Male,${seven},1500,15`, `ZERO-0002,None,${seven},500,5`, 'Total of 3 results,-,-,5000,60']],
      ['Shopee, an ad of the shop without a place', 'Shopee.csv', 0, ['Periode,21/12/2026 - 21/12/2026', 'Nama Iklan,Penempatan,Dilihat,Jumlah Klik', 'ZERO-0002 Sirup,Halaman Pencarian,4000,50', 'ZERO-0002 Iklan Toko,-,1000,10']],
      ['Google, an unknown device', 'Google.csv', 0, ['Campaign report', '21 December 2026 - 21 December 2026', 'Campaign,Device,Impr.,Clicks', 'ZERO-0002,Mobile phones,4000,50', 'ZERO-0002, --,1000,10']],
    ]
    for (const [what, name, sums, rows] of [...split, ...real]) {
      const look = previewImport(ctx(), file(...rows), name, { kind: 'ads' })
      assert.deepEqual([look.unsure, look.ads!.totals, look.counts.left, look.problems], [[], sums, sums, []], what)
      const { run } = saveImport(ctx(), file(...rows), name, look.settings)
      assert.deepEqual(four(id, seven, look.settings.network).slice(0, 2), [5000, 60], what)
      undoImport(ctx(), run)
    }
    // A day that only stands once because somebody joined the cells is no sum either. The page says what to repair.
    const joined = previewImport(ctx(), file('Day,Campaign name,Ad name,Impressions,Link clicks,Reporting starts', `${seven},ZERO-0002,Video,3000,40,${seven}`, `,ZERO-0002,Foto,2000,20,${seven}`), 'Meta.csv')
    assert.deepEqual([joined.ads!.totals, joined.counts.ready, joined.problems.map((p) => p.text)], [0, 1, ['This is not a date.']])
    // A line of words under the table is no sum, and a file whose campaigns are all without a name is about one thing.
    const notes = previewImport(ctx(), file('Campaign name,Day,Impressions', `ZERO-0002,${seven},5000`, '', 'Data can change for 28 days,,'), 'Meta.csv')
    assert.deepEqual([notes.counts.rows, notes.counts.left, notes.ads!.totals], [1, 0, 0])
    const nameless = previewImport(ctx(), file('Campaign name,Day,Impressions', `,${seven},5000`, ',2026-12-22,5000'), 'Meta.csv', { kind: 'ads', campaignId: id })
    assert.deepEqual([nameless.counts.ready, nameless.ads!.totals, nameless.ads!.groups.map((g) => [g.name, g.rows, g.by])], [2, 0, [['', 2, 'person']]])
  })
  it('works a rate of ads out only over the days and networks that have both parts', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    bring(file('Day,Campaign name,Impressions,Purchases,Reporting starts,Reporting ends', '2026-12-27,ZERO-0002,"100,000",2,2026-12-27,2026-12-27'), 'Meta.csv')
    const google = (...rows: string[]) => bring(file('Hari,Kampanye,Kode mata uang,Klik,Tayangan', ...rows), 'Laporan kampanye.csv')
    const told = () => (kit.app.tools.find('campaigns_get')!.run(ctx(), { campaign: 'ZERO-0002', from: span.from, to: span.to }) as { platform_estimates: { from_ad_accounts: Record<string, number | null> } }).platform_estimates.from_ad_accounts
    assert.deepEqual([told().impressions, told().ctr ?? null], [100_000, null], 'Meta says nothing about clicks')
    google('2026-12-27,ZERO-0002,IDR,50,"1.000"')
    assert.deepEqual([told().impressions, told().clicks, told().ctr], [101_000, 50, 0.05])
    // The clicks of a day without impressions say nothing about a rate either.
    google('2026-12-26,ZERO-0002,IDR,40,"1.000"', '2026-12-25,ZERO-0002,IDR,30,')
    assert.deepEqual([told().clicks, told().ctr, claims(id).ads.ctr], [120, 0.045, 0.045])
  })
  it('knows a campaign by exactly its name, asks a person for the rest, and counts what stays out', () => {
    const [kopi, one, other] = [campaign('Kopi susu', 'ZERO-0002'), campaign('Harbolnas', 'ZERO-0004'), campaign('Harbolnas', 'ZERO-0005')]
    db().run('UPDATE campaigns SET archived_at=? WHERE id=?', NOW, one)
    const bytes = meta('2026-12-01,kopi  SUSU,A,1,,100,,1,,,,2026-12-01,2026-12-01', '2026-12-01,Harbolnas,A,1,,200,,2,,,,2026-12-01,2026-12-01', '2026-12-02,Harbolnas,A,1,,300,,3,,,,2026-12-02,2026-12-02', '2026-12-01,Kopi susu baru,A,1,,400,,4,,,,2026-12-01,2026-12-01')
    const look = previewImport(ctx(), bytes, 'Meta.csv')
    // Two campaigns have the same name, and a name that only looks like ours is not ours. Those come first, because they need a person.
    assert.deepEqual(look.ads!.groups.map((g) => [g.name, g.campaignId, g.by]), [['Harbolnas', '', ''], ['Kopi susu baru', '', ''], ['kopi  SUSU', kopi, 'name']])
    assert.deepEqual([look.counts.rows, look.counts.ready, look.counts.left], [4, 1, 3])
    assert.deepEqual(look.problems, [{ text: 'No campaign was chosen for this row, so it is left out.', n: 3 }])
    assert.deepEqual(look.ads!.campaigns.map((c) => [c.code, c.archived]), [['ZERO-0005', false], ['ZERO-0002', false], ['ZERO-0004', true]])
    const [same, , mine] = look.ads!.groups
    const wish = { ...look.settings, chosen: { [same.key]: other, [mine.key]: '' } }
    assert.deepEqual(previewImport(ctx(), bytes, 'Meta.csv', wish).ads!.groups.map((g) => [g.name, g.campaignId]), [['Kopi susu baru', ''], ['Harbolnas', other], ['kopi  SUSU', '']])
    assert.deepEqual([saveImport(ctx(), bytes, 'Meta.csv', wish).values, four(other, '2026-12-02'), four(kopi, '2026-12-01')], [4, [300, 3, null, null], [null, null, null, null]])
    refuses(() => previewImport(ctx(), bytes, 'Meta.csv', { ...wish, chosen: { [same.key]: campaign('Milik lain', 'JG-0001', 'jenang-gemi') } }), 404)
  })
  it('takes a file that names one unknown campaign for the campaign on whose page somebody chose it', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    const wish = { kind: 'ads' as const, campaignId: id }
    assert.deepEqual(previewImport(ctx(), meta('2026-12-01,Iklan baru,A,1,,100,,1,,,,2026-12-01,2026-12-01'), 'Meta.csv', wish).ads!.groups.map((g) => [g.campaignId, g.by]), [[id, 'person']])
    assert.deepEqual(previewImport(ctx(), meta('2026-12-01,Iklan baru,A,1,,100,,1,,,,2026-12-01,2026-12-01', '2026-12-01,Iklan lama,A,1,,100,,1,,,,2026-12-01,2026-12-01'), 'Meta.csv', wish).ads!.groups.map((g) => g.campaignId), ['', ''])
    // A file without any name is about one thing too.
    assert.equal(bring(file('Day,Impressions,Link clicks', '2026-12-01,100,2'), 'Meta.csv', wish).values, 2)
    assert.deepEqual(four(id, '2026-12-01'), [100, 2, null, null])
  })
  it('cannot use a row about several days, and says how to get one for each day', () => {
    campaign('Kopi susu', 'ZERO-0002')
    const whole = previewImport(ctx(), file('Campaign name,Impressions,Link clicks,Reporting starts,Reporting ends', 'ZERO-0002,9000,80,2026-12-01,2026-12-28', 'ZERO-0002,500,4,2026-12-27,2026-12-27'), 'Meta.csv')
    assert.deepEqual([whole.unsure, whole.counts.ready, whole.counts.left, whole.rows.map((r) => r.day)], [['span'], 1, 1, ['2026-12-27']])
    assert.match(whole.problems[0].text, /covers several days/)
    const shopee = previewImport(ctx(), file('Periode,01/12/2026 - 28/12/2026', 'Nama Iklan,Dilihat,Jumlah Klik', 'ZERO-0002,900,40'), 'Shopee.csv')
    assert.deepEqual([shopee.unsure, shopee.counts.ready], [['span'], 0])
    refuses(() => bring(file('Periode,01/12/2026 - 28/12/2026', 'Nama Iklan,Dilihat,Jumlah Klik', 'ZERO-0002,900,40'), 'Shopee.csv'), /nothing to import/)
    // Without any day, nobody knows either.
    assert.ok(previewImport(ctx(), file('Campaign name,Impressions', 'ZERO-0002,900'), 'Meta.csv').problems.some((p) => p.text === 'No column has the day yet.'))
  })
  it('leaves out sales in another currency and says which one it is', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    const said = (bytes: Buffer) => previewImport(ctx(), bytes, 'Meta.csv').problems.map((p) => [p.vars?.currency, p.n])
    assert.deepEqual(said(file('Day,Campaign name,Currency,Impressions,Purchases conversion value', '2026-12-01,ZERO-0002,USD,100,21.50', '2026-12-02,ZERO-0002,USD,100,30.00')), [['USD', 1]])
    assert.deepEqual(said(file('Day,Campaign name,Impressions,Purchases conversion value,Amount spent (SGD)', '2026-12-01,ZERO-0002,100,21.50,9.00')), [['SGD', 1]])
    const dollars = file('Day,Campaign name,Impressions,Purchases conversion value', '2026-12-01,ZERO-0002,100,$21.50')
    assert.deepEqual(said(dollars), [['USD', 1]])
    assert.equal(bring(dollars, 'Meta.csv').values, 1)
    assert.deepEqual(four(id, '2026-12-01'), [100, null, null, null])
  })
  it('asks where the ads ran when the file does not tell', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    const bytes = file('Day,Campaign,Impressions,Clicks', '2026-12-01,ZERO-0002 di TikTok,100,2')
    // The name of a campaign is no proof: people name them as they like.
    assert.deepEqual(previewImport(ctx(), bytes, 'laporan.csv').unsure, ['network'])
    refuses(() => bring(bytes, 'laporan.csv'), /where these ads ran/)
    bring(bytes, 'laporan.csv', { network: 'google' })
    assert.deepEqual(four(id, '2026-12-01', 'google'), [100, 2, null, null])
  })
  it('reads the same from Excel', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    bring(workbook({ 'Raw data': [['Day', 'Campaign name', 'Impressions', 'Link clicks', 'Purchases'], [46357, 'ZERO-0002', 1200, 9, 1], [46358, 'ZERO-0002', 1300, 8, 2]] }, ['5']), 'Meta Ads.xlsx')
    assert.deepEqual([four(id, '2026-12-01'), four(id, '2026-12-02')], [[1200, 9, 1, null], [1300, 8, 2, null]])
  })
  it('does not take a list of posts for ads, although it can name a campaign', () => {
    const id = post({ account: ZERO.ig, url: 'https://www.instagram.com/p/DAbc_123/' })
    const look = previewImport(ctx(), file('Update title,Update link,Campaign name,Impressions,Clicks', 'Kopi,https://www.instagram.com/p/DAbc_123/,,900,12'), 'updates.csv', { accountId: ZERO.ig })
    assert.deepEqual([look.settings.kind, look.rows[0].postId], ['posts', id])
  })
  it('stays with its campaign: a file can be brought twice, replaced and taken back, and the page of the campaign says so', () => {
    const [kopi, segar] = [campaign('Kopi susu', 'ZERO-0002'), campaign('Segar', 'ZERO-0003')]
    const first = bring(file('Day,Campaign name,Impressions', '2026-12-01,ZERO-0002,100', '2026-12-01,ZERO-0003,70'), 'Meta satu.csv')
    const second = bring(file('Day,Campaign name,Impressions', '2026-12-01,ZERO-0002,120', '2026-12-01,ZERO-0003,70'), 'Meta dua.csv')
    assert.deepEqual([second.values, second.replaced, claims(kopi).ads.impressions], [1, 1, 120])
    // Both files hold both numbers: the second one said one of them again, and the first one returns when the second one goes.
    assert.deepEqual(listImports(ctx()).map((x) => [x.name, x.ads, x.values, x.left, x.kind]), [['Meta dua.csv', 'meta', 1, 2, 'ads'], ['Meta satu.csv', 'meta', 2, 2, 'ads']])
    assert.deepEqual(undoImport(ctx(), second.run), { removed: 1, restored: 1 })
    assert.deepEqual([claims(kopi).ads.impressions, claims(segar).ads.impressions], [100, 70])
    undoImport(ctx(), first.run)
    assert.deepEqual([claims(kopi).ads.impressions ?? null, claims(kopi).networks], [null, []])
    const told = (id: string) => page(id).activity.map((e) => [e.action, e.note])
    assert.deepEqual(told(kopi), [['metrics.import_undone', 'Meta satu.csv'], ['metrics.import_undone', 'Meta dua.csv'], ['metrics.imported', 'Meta dua.csv'], ['metrics.imported', 'Meta satu.csv']])
    // The second file said nothing new about this one.
    assert.deepEqual(told(segar), [['metrics.import_undone', 'Meta satu.csv'], ['metrics.imported', 'Meta satu.csv']])
  })
  it('keeps what the newer file says when the older one or a typed set is taken back', () => {
    const [kopi, segar, baru] = [campaign('Kopi susu', 'ZERO-0002'), campaign('Segar', 'ZERO-0003'), campaign('Baru', 'ZERO-0004')]
    // Somebody typed a day and then brought the file with the same day in it.
    const typed = addNumbers(ctx(), { campaignId: kopi, network: 'meta', day: '2026-12-21', values: { impressions: 5000, clicks: 60, est_orders: 2, est_sales: 250_000 } })
    bring(meta('2026-12-21,ZERO-0002,A,1,,5000,,60,2,250000,,,', '2026-12-22,ZERO-0002,A,1,,5001,,61,2,250000,,,'), 'Meta.csv')
    undoImport(ctx(), typed.run)
    assert.deepEqual([four(kopi, '2026-12-21'), claims(kopi).ads.impressions, claims(kopi).typedAds], [[5000, 60, 2, 250_000], 10_001, []])
    // A name was given to the wrong campaign. The file is brought again with the right one, and the first try goes.
    const bytes = file('Campaign,Day,Impr.,Clicks', 'ZERO-0003 segar,2026-12-21,700,7', 'Iklan lama,2026-12-21,90,9')
    const give = (id: string) => {
      const look = previewImport(ctx(), bytes, 'Campaign report.csv')
      return saveImport(ctx(), bytes, 'Campaign report.csv', { ...look.settings, chosen: { [look.ads!.groups[0].key]: id } })
    }
    const [wrong, right] = [give(kopi), give(baru)]
    assert.deepEqual([wrong.values, right.values, right.replaced], [4, 2, 0])
    undoImport(ctx(), wrong.run)
    assert.deepEqual([segar, kopi, baru].map((id) => four(id, '2026-12-21', 'google').slice(0, 2)), [[700, 7], [null, null], [90, 9]])
    // When the second one goes too, the history of every campaign that loses its numbers says so.
    undoImport(ctx(), right.run)
    assert.deepEqual([claims(segar).networks, page(segar).activity.map((e) => e.action)], [[], ['metrics.import_undone', 'metrics.import_undone', 'metrics.imported']])
  })
  it('names the file or the typed set whose numbers a second one replaces, because it does not add them up', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    const ads = (name: string, ...rows: string[]) => file('Day,Campaign name,Impressions,Link clicks', ...rows.map((row) => row.replace(' ', `,ZERO-0002 ${name},`)))
    const look = (bytes: Buffer, name: string) => {
      const { older, counts } = previewImport(ctx(), bytes, name, { kind: 'ads', network: 'meta' })
      return [older.map((o) => [o.name, o.typed, o.day, o.by?.name]), counts.replaced, counts.same]
    }
    const who = ctx().actor.name
    const [views, sales] = [ads('kenal', '2026-12-21 5000,60', '2026-12-22 6000,70'), ads('jual', '2026-12-21 900,20', '2026-12-22 800,10', '2026-12-23 700,9')]
    assert.deepEqual(look(views, 'Kenal.csv'), [[], 0, 0])
    bring(views, 'Kenal.csv', { kind: 'ads', network: 'meta' })
    // The same campaign, network and days, but other ads: these would take the place of the first ones.
    assert.deepEqual(look(sales, 'Jual.csv'), [[['Kenal.csv', false, '2026-12-22', who]], 4, 0])
    addNumbers(ctx(), { campaignId: id, network: 'meta', day: '2026-12-22', values: { impressions: 6100 } })
    addNumbers(ctx(), { campaignId: id, network: 'tiktok', day: '2026-12-22', values: { impressions: 1 } })
    assert.deepEqual(look(sales, 'Jual.csv'), [[['Kopi susu', true, '2026-12-22', who], ['Kenal.csv', false, '2026-12-22', who]], 4, 0])
    // What is equal stays where it is, so nothing of that file goes.
    assert.deepEqual(look(ads('kenal', '2026-12-21 5000,60', '2026-12-24 6000,70'), 'Kenal lagi.csv'), [[], 0, 2])
    // The numbers of an account do the same.
    bring(file('Tanggal,Tayangan', '2026-12-21,500', '2026-12-22,600'), 'Tayangan.csv', { accountId: ZERO.tt })
    const views2 = previewImport(ctx(), file('Tanggal,Tayangan', '2026-12-21,500', '2026-12-22,601'), 'Baru.csv', { accountId: ZERO.tt })
    assert.deepEqual([views2.older.map((o) => o.name), views2.counts.replaced], [['Tayangan.csv'], 1])
  })
  it('can be typed for a campaign and a day, by a person and through an app, and nobody types over what the network said', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    const app = ctx('zero', 'claude')
    const tool = kit.app.tools.find('metrics_add')!
    const say = (input: object) => tool.run(app, accept(tool.input, input))
    const typed = addNumbers(ctx(), { campaignId: id, network: 'tiktok', day: '2026-12-20', values: { impressions: 900, clicks: 12, est_orders: 1, est_sales: 92_000 } })
    assert.deepEqual([typed.saved, typed.about, typed.platform, four(id, '2026-12-20', 'tiktok')], [4, 'ZERO-0002 Kopi susu, TikTok Ads', 'TikTok Ads', [900, 12, 1, 92_000]])
    assert.deepEqual([claims(id).typedAds, claims(id).typed], [['clicks', 'est_orders', 'est_sales', 'impressions'], ['clicks', 'est_orders', 'est_sales', 'impressions']])
    assert.deepEqual(say({ campaign_id: 'ZERO-0002', ads_on: 'meta', day: '2026-12-20', numbers: [{ metric: 'impressions', value: 500 }] }), { saved: 1, replaced: 0, about: 'ZERO-0002 Kopi susu, Meta Ads' })
    assert.equal(claims(id).ads.impressions, 1400)
    // An app fills gaps. It never replaces what a person typed.
    assert.throws(() => say({ campaign_id: id, ads_on: 'tiktok', day: '2026-12-20', numbers: [{ metric: 'clicks', value: 5 }] }), /already gave this number/)
    assert.throws(() => say({ campaign_id: id, day: '2026-12-20', numbers: [{ metric: 'clicks', value: 5 }] }), /where these ads ran/)
    assert.throws(() => say({ campaign_id: id, account_id: ZERO.tt, ads_on: 'meta', numbers: [{ metric: 'clicks', value: 5 }] }), /one account, one post or one campaign/)
    refuses(() => addNumbers(ctx(), { campaignId: id, network: 'meta', values: { reach: 5 } }), /cannot be typed here/)
    refuses(() => addNumbers(ctx('zfit'), { campaignId: id, network: 'meta', values: { clicks: 5 } }), 404)
    // When a network tells it by itself one day, its number stays.
    savePoints(ctx('zero', 'system'), 'meta', [{ subject: 'campaign', subjectId: id, metric: 'clicks:meta', kind: 'day', day: '2026-12-21', value: 40 }])
    refuses(() => addNumbers(ctx(), { campaignId: id, network: 'meta', day: '2026-12-21', values: { clicks: 5 } }), /reported this itself/)
    const look = previewImport(ctx(), file('Day,Campaign name,Impressions,Link clicks', '2026-12-21,ZERO-0002,700,5'), 'Meta.csv')
    assert.deepEqual([look.counts.values, look.problems[0].vars], [1, { column: 'Link clicks', platform: 'Meta Ads' }])
    // Each day of ads stands on its own, so what it said about one day leaves the next one free.
    assert.equal(addNumbers(ctx(), { campaignId: id, network: 'meta', day: '2026-12-22', values: { clicks: 5 } }).saved, 1)
    undoImport(ctx(), typed.run)
    assert.deepEqual(four(id, '2026-12-20', 'tiktok'), [null, null, null, null])
  })
  it('never flows into the numbers of an account, of a period or of a paid order', () => {
    const id = campaign('Kopi susu', 'ZERO-0002')
    days(ZERO.ig, 'views', '2026-12-01', [1000])
    days(ZERO.ig, 'clicks', '2026-12-01', [7])
    const pictures = () => {
      const ask = kit.app.tools.find('analytics_question')!
      const measures = [['views', 'impressions', 'clicks', 'ctr'], ['live_viewers', 'live_peak', 'est_orders', 'est_sales'], ['orders', 'net_sales', 'visits', 'reach']]
      return JSON.stringify([
        report(ctx(), span).totals, report(ctx(), { ...span, campaign: id }).totals, series(ctx(), span, 'impressions'), series(ctx(), span, 'clicks'), content(ctx(), span).rows, cellsOf(ctx(), span),
        ...['account', 'platform', 'campaign', 'day'].flatMap((by) => measures.map((some) => ask.run(ctx(), accept(ask.input, { ...span, measures: some, by })))),
        ...(['overview', 'days', 'posts', 'lives'] as const).map((what) => exportCsv(ctx(), span, what, 'id').csv),
        overview(ctx(), {}).numbers,
        moneyOfBrand(ctx(), span),
      ])
    }
    const [before, orders] = [pictures(), page(id).values.orders ?? null]
    bring(meta('2026-12-01,ZERO-0002,A,1,4000,5000,90,40,3,"345,000","120,000",2026-12-01,2026-12-01'), 'Meta.csv')
    addNumbers(ctx(), { campaignId: id, network: 'tiktok', day: '2026-12-02', values: { impressions: 900, clicks: 12, est_orders: 5, est_sales: 92_000 } })
    assert.deepEqual([claims(id).ads.impressions, claims(id).ads.est_orders, page(id).values.orders ?? null], [5900, 8, orders])
    assert.equal(pictures(), before)
  })
})

describe('the click rate of YouTube Studio', () => {
  const studio = file('Date,Impressions,Impressions click-through rate (%)', 'Total,30000,4.50', '2026-12-01,10000,6.00', '2026-12-02,20000,3.75')
  it('becomes the click rate, over the impressions of the same days, and no click on a link', () => {
    days(ZERO.ig, 'clicks', '2026-12-01', [30, 40])
    const look = previewImport(ctx(), studio, 'Table data.csv')
    assert.deepEqual([look.settings.accountId, look.columns.map((c) => c.role), look.rows[0].values.ctr], [ZERO.yt, ['day', 'impressions', 'ctr'], 0.06])
    assert.equal(bring(studio, 'Table data.csv').values, 4)
    const span = { from: '2026-12-01', to: '2026-12-02', compare: 'none' as const }
    const { totals, accounts } = report(ctx(), span)
    assert.deepEqual([totals.impressions.value, totals.clicks.value, totals.ctr.value, totals.ctr.from], [30_000, 70, 0.045, [ZERO.yt]])
    const youtube = accounts.find((a) => a.id === ZERO.yt)!.cells
    assert.deepEqual([youtube.ctr!.value, youtube.clicks?.value ?? null], [0.045, null])
    assert.deepEqual(series(ctx(), span, 'ctr').together!.values, [0.06, 0.0375])
    // A formula with the rate gives the same number. One with link clicks does not know any for YouTube.
    assert.equal(testFormula(ctx(), { ...span, formula: 'ctr' }).value, 0.045)
    assert.equal(testFormula(ctx(), { ...span, formula: 'clicks / impressions' }).value, null)
    const found = ask(ctx(), { ...span, measures: ['ctr', 'clicks'], by: 'account' }).rows.find((r) => r.key === ZERO.yt)!
    assert.deepEqual([found.values.ctr.value, found.values.clicks.value], [0.045, null])
    assert.match(exportCsv(ctx(), span, 'overview', 'en').csv, /Click rate[^\n]*4[.,]5/)
  })
  it('needs the impressions of the same row, and gives way to clicks when a file has them', () => {
    const alone = previewImport(ctx(), file('Date,Impressions click-through rate (%)', '2026-12-01,6.00'), 'Table data.csv')
    assert.deepEqual([alone.counts.values, alone.problems.map((p) => p.text)], [0, ['{column}: this rate needs the impressions of the same day.']])
    const both = previewImport(ctx(), file('Tanggal,Impresi,Klik,CTR', '2026-12-01,1000,20,2%'), 'rekap.csv', { accountId: ZERO.ig })
    assert.deepEqual(both.columns.map((c) => c.role), ['day', 'impressions', 'clicks', 'skip'])
  })
})

describe('exporting', () => {
  const rows = (csv: string) => readCsv(csv)
  it('writes what is on the screen with period, coverage and definitions, in the language of the reader', () => {
    days(ZERO.ig, 'views', '2026-12-01', [1000, 2000, 3000])
    days(ZERO.ig, 'interactions', '2026-12-01', [100, 100, 100])
    days(ZERO.fb, 'views', '2026-12-01', [500, null, 500])
    const { name, csv } = exportCsv(ctx(), { from: '2026-12-01', to: '2026-12-03', compare: 'none' }, 'overview', 'id')
    assert.match(name, /^zero-.*-2026-12-01-2026-12-03\.csv$/)
    assert.ok(csv.startsWith('\ufeff'))
    const table = rows(csv)
    const line = (key: MetricKey) => table.find((r) => r[0] === word(METRICS[key].label, 'id'))!
    const views = line('views')
    assert.equal(views[2], '7000')
    assert.deepEqual(views.slice(5, 7), ['5', '12'])
    assert.equal(line('engagement')[2], '5')
    // Nobody reported shares, so the cell is empty and not 0.
    assert.equal(line('shares')[2], '')
    assert.equal(line('shares').at(-1), 'Tidak ada yang melaporkan ini.')
    assert.ok(table.some((r) => r[0] === 'Instagram zerofoods.demo' && r[1] === '3' && r[2] === '3'))
    assert.ok(table.some((r) => r[0] === views[0] && r.length === 2 && r[1].length > 20))
  })
  it('holds every post of the period, also when there are more than a screen can show', () => {
    db().tx(() => { for (let i = 0; i < 520; i++) post({ live: at('2026-12-02', '10:00') + i * 1000, title: `Posting nomor ${i}` }) })
    const span = { from: '2026-12-01', to: '2026-12-03' }
    const lines = rows(exportCsv(ctx(), span, 'posts', 'en').csv).filter((r) => r[0]?.startsWith('Posting nomor'))
    assert.equal(new Set(lines.map((r) => r[0])).size, 520)
    const shown = content(ctx(), { ...span, limit: 100 })
    assert.deepEqual([shown.rows.length, shown.total], [100, 520])
  })
  it('says in every file with money what is missing in it', () => {
    executive('2026-12-01')
    sold('2026-12-01', 100_000)
    const span = { from: '2026-12-01', to: '2026-12-03' }
    // Executive is not connected here, which the profit part says about every number that it gives.
    const said = moneyOfBrand(ctx(), span).notes.map((n) => n.text)
    assert.ok(said.length)
    for (const what of ['overview', 'days', 'lives'] as const) for (const text of said) assert.ok(exportCsv(ctx(), span, what, 'en').csv.includes(text), `${what}: ${text}`)
    const warned = ask(ctx(), { ...span, measures: ['net_sales'] }).warnings.map((n) => n.text)
    assert.deepEqual(said.filter((text) => !warned.includes(text)), [])
  })
  it('leaves days without numbers empty, and a title cannot run in Excel', () => {
    days(ZERO.ig, 'views', '2026-12-01', [1000, null, 0])
    const byDay = rows(exportCsv(ctx(), { from: '2026-12-01', to: '2026-12-03', accounts: [ZERO.ig] }, 'days', 'en').csv).filter((r) => r[1] === 'zerofoods.demo')
    assert.deepEqual(byDay.map((r) => [r[0], r[3], r[4] ?? '']), [['2026-12-01', 'yes', '1000'], ['2026-12-02', 'no numbers', ''], ['2026-12-03', 'yes', '0']])
    const id = post({ title: '=1+1', live: at('2026-12-02', '10:00') })
    collected(id, 'views', { 1: 1500 })
    const { csv } = exportCsv(ctx(), { from: '2026-12-01', to: '2026-12-03' }, 'posts', 'en')
    assert.ok(csv.includes("\r\n'=1+1;"))
  })
  it('is Indonesian to the last word, and only holds accounts that have posts of the chosen campaign', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const id = post({ campaign: launch, account: ZERO.tt, format: 'video', live: at('2026-12-02', '10:00') })
    collected(id, 'views', { 0: 100, 1: 300 })
    collected(id, 'watch_ms', { 0: 3_600_000, 1: 7_200_000 })
    saveCoverage(ctx('zero', 'system'), ZERO.tt, 'test', [{ day: '2026-12-03', part: true }])
    db().run("INSERT INTO streams (id, brand_id, account_id, title, campaign_id, starts_at, started_at, ended_at, state, created_by, created_at, updated_at) VALUES ('st_1', 'zero', ?, 'Masak malam', ?, ?, ?, ?, 'ended', '{}', ?, ?)", ZERO.tt, launch, at('2026-12-02', '19:00'), at('2026-12-02', '19:00'), at('2026-12-02', '20:00'), NOW, NOW)
    const span = { from: '2026-12-01', to: '2026-12-03', campaign: launch }
    for (const what of ['overview', 'days', 'posts', 'lives'] as const) {
      const { csv } = exportCsv(ctx(), span, what, 'id')
      assert.doesNotMatch(csv, /\b(yes|not yet|no numbers|Complete|minutes|hours|seconds|Live streams|Possible days|Exported|Nobody|Account|Newest day|Good to know)\b/, what)
    }
    const byDay = rows(exportCsv(ctx(), span, 'days', 'id').csv).filter((r) => r[1] === 'zerofoods.demo')
    assert.deepEqual(byDay.map((r) => r.slice(0, 5)), [['2026-12-01', 'zerofoods.demo', 'TikTok', 'ya', '0'], ['2026-12-02', 'zerofoods.demo', 'TikTok', 'ya', '100'], ['2026-12-03', 'zerofoods.demo', 'TikTok', 'belum', '200']])
  })
  it('is written down, and holds no margin for people without the permission', () => {
    addCustom(ctx(), { name: 'Laba per kunjungan', formula: 'contribution / visits', unit: 'idr' })
    const secret = exportCsv(ctx('zero', 'approver'), {}, 'overview', 'en').csv
    assert.ok(!/Laba per kunjungan|margin|Contribution|Product cost/i.test(secret))
    assert.ok(exportCsv(ctx(), {}, 'overview', 'en').csv.includes('Laba per kunjungan'))
    assert.ok(db().get("SELECT 1 FROM audit_log WHERE action='metrics.exported'"))
  })
})

describe('who sees what', () => {
  it('shows profit numbers only with the permission, and to an agent only with the scope as well', () => {
    const own = addCustom(ctx(), { name: 'Laba per pesanan', formula: 'contribution / orders', unit: 'idr' })
    assert.ok('contribution' in report(ctx(), {}).totals)
    for (const who of ['approver', 'creator'] as const) {
      const shown = report(ctx('zero', who), {})
      assert.deepEqual(Object.keys(shown.totals).filter((k) => METRICS[k as MetricKey]?.profit), [])
      assert.equal(shown.totals[own.id], undefined)
      assert.ok(!shown.custom.some((m) => m.id === own.id))
      assert.deepEqual(listCustom(ctx('zero', who)), [])
      refuses(() => series(ctx('zero', who), {}, 'contribution'), 403)
      refuses(() => ask(ctx('zero', who), { measures: ['margin'] }), 403)
      refuses(() => ask(ctx('zero', who), { measures: [own.id] }), 400)
      refuses(() => testFormula(ctx('zero', who), { formula: 'contribution / visits' }), 403)
      refuses(() => addCustom(ctx('zero', who), { name: 'Intip', formula: 'product_cost * 1' }), 403)
      refuses(() => changeCustom(ctx('zero', who), own.id, { version: 1, name: 'Intip' }), 404)
      assert.ok(!definitions(ctx('zero', who)).metrics.some((m) => METRICS[m.key as MetricKey].profit))
    }
    const manager = PEOPLE_ACTOR(['read'])
    refuses(() => ask(kit.app.ctx(manager, 'zero'), { measures: ['contribution'] }), 403)
    assert.equal(report(kit.app.ctx(manager, 'zero'), {}).totals.contribution, undefined)
    assert.ok('contribution' in report(kit.app.ctx(PEOPLE_ACTOR(['read', 'profit.read']), 'zero'), {}).totals)
  })
  /** Claude for a manager who may see profit, with only some scopes. */
  const PEOPLE_ACTOR = (scopes: ('read' | 'profit.read' | 'metrics.write')[]) => {
    const person = actorFor('zero', 'manager') as Extract<ReturnType<typeof actorFor>, { type: 'user' }>
    return { type: 'agent' as const, id: 'gr_test', name: 'Claude', userId: person.id, userName: person.name, memberships: person.memberships, scopes }
  }
  it('lets an agent write numbers only with the scope for it', () => {
    refuses(() => addNumbers(kit.app.ctx(PEOPLE_ACTOR(['read']), 'zero'), { accountId: ZERO.ig, values: { views: 5 } }), 403)
    addNumbers(kit.app.ctx(PEOPLE_ACTOR(['read', 'metrics.write']), 'zero'), { accountId: ZERO.ig, values: { views: 5 } })
    assert.equal(db().get("SELECT source FROM metric_points WHERE metric='views'")!.source, 'assistant')
  })
  it('keeps brands apart in every question', () => {
    days(ZERO.ig, 'views', '2026-12-01', [1000])
    days('ac_zfit_ig', 'views', '2026-12-01', [7], { brand: 'zfit' })
    const launch = campaign('Rahasia', 'ZERO-0001')
    const mine = post({ campaign: launch, live: at('2026-12-01', '10:00') })
    collected(mine, 'views', { 0: 50 })
    visits('2026-12-01', '', 99)
    const span = { from: '2026-12-01', to: '2026-12-03', compare: 'none' as const }
    const other = ctx('zfit')
    assert.equal(report(other, span).totals.views.value, 7)
    assert.equal(report(other, span).totals.visits?.value ?? null, null)
    assert.deepEqual(content(other, span).rows, [])
    assert.equal(postValues(other, [mine]).size, 0)
    refuses(() => report(other, { ...span, accounts: [ZERO.ig] }), 404)
    refuses(() => report(other, { ...span, campaign: launch }), 404)
    refuses(() => report(other, { ...span, campaign: 'ZERO-0001' }), 404)
    refuses(() => previewImport(other, file('Date,Views', '2026-12-01,5'), 'x.csv', { accountId: ZERO.ig }), 404)
    refuses(() => template(other, { accountId: ZERO.ig, kind: 'days', lang: 'en' }), 404)
    refuses(() => readNow(other, ZERO.ig), 404)
    refuses(() => addNumbers(other, { postId: mine, values: { views: 1 } }), 404)
    // Even a mistake in another part of the app cannot write over the numbers of a different brand.
    savePoints(other, 'test', [{ subject: 'account', subjectId: ZERO.ig, accountId: ZERO.ig, metric: 'views', kind: 'day', day: '2026-12-01', value: 1 }])
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-01'), 1000)
    // Somebody from another brand does not even learn that this one exists.
    refuses(() => report(kit.app.ctx(actorFor('jenang-gemi', 'manager'), 'zero'), span), 404)
  })
  it('refuses names that nobody defined, so a typing mistake cannot vanish', () => {
    assert.throws(() => savePoints(ctx('zero', 'system'), 'test', [{ subject: 'account', subjectId: ZERO.ig, metric: 'veiws', kind: 'day', day: '2026-12-01', value: 1 }]), /No such number/)
    savePoints(ctx('zero', 'system'), 'test', [{ subject: 'account', subjectId: ZERO.ig, metric: 'views', kind: 'day', day: '2026-12-01', value: NaN }])
    assert.equal(point('account', ZERO.ig, 'views', '2026-12-01'), null)
  })
  it('keeps the choice of numbers for each person', () => {
    saveStrip(ctx(), ['saves', 'views'])
    assert.deepEqual(report(ctx(), {}).strip, ['saves', 'views'])
    assert.notDeepEqual(report(ctx('zero', 'approver'), {}).strip, ['saves', 'views'])
  })
})

describe('reading the networks', () => {
  /** A signed-in account, the way the parts that sign in store it. */
  function connect(account: string, provider: string, channel: string, { secret = 'geheim', info = {}, brand = 'zero' as BrandId, main = true }: { secret?: string; info?: object; brand?: BrandId; main?: boolean } = {}): string {
    const id = `co_${String(++made).padStart(16, '0')}`
    db().run("INSERT INTO connections (id, brand_id, provider, label, secret, info, state, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'ok', '{}', ?)", id, brand, provider, provider, seal(kit.app.config.key, secret, provider === 'buffer' ? `buffer:${id}` : `connection:${id}`), JSON.stringify({ ...info, ...(main ? {} : { accountId: account, channel }) }), NOW)
    if (main) db().run('UPDATE accounts SET connection_id=?, external_id=? WHERE id=?', id, channel, account)
    return id
  }
  const lastRun = (account: string) => db().get('SELECT source, state, note, counts FROM sync_runs WHERE scope=? ORDER BY id DESC LIMIT 1', account)!
  const graph = (rows: object[]) => ({ body: { data: rows } })
  const metaError = (code: number, message: string, more = {}) => ({ status: 400, body: { error: { message, type: 'OAuthException', code, ...more } } })

  it('does nothing without a connection, and says what to do', async () => {
    await readAccount(kit.app, ZERO.ig)
    assert.deepEqual(asked, [])
    refuses(() => readNow(ctx()), /No account is connected yet/)
    assert.equal(sources(ctx()).find((s) => s.accountId === ZERO.ig)!.state, 'off')
  })
  it('never uses the connection of another brand', async () => {
    connect(ZERO.ig, 'instagram', '178', { brand: 'zfit', main: false })
    await readAccount(kit.app, ZERO.ig)
    assert.deepEqual(asked, [])
  })

  describe('Buffer', () => {
    const node = (id: string, metrics: [string, number][], more = {}) => ({ node: { id, text: '', dueAt: '2026-12-20T03:00:00.000Z', channelId: 'ch1', metrics: metrics.map(([type, value]) => ({ type, name: type, value, unit: 'count' })), metricsUpdatedAt: '2026-12-27T05:00:00.000Z', ...more } })
    const info = { organizations: [{ id: 'org1' }], channels: [{ id: 'ch1', organizationId: 'org1' }] }
    it('takes the numbers of posts over, and knows that its 0 can mean "not reported"', () => {
      assert.deepEqual(readMetrics('instagram', [{ type: 'views', value: 0 }, { type: 'reactions', value: 0 }]), {})
      assert.deepEqual(readMetrics('instagram', [{ type: 'views', value: 900 }, { type: 'reactions', value: 40 }, { type: 'likes', value: 40 }, { type: 'comments', value: 0 }, { type: 'shares', value: 3 }, { type: 'reposts', value: 2 }, { type: 'engagementRate', value: 5 }]), { views: 900, likes: 40, comments: 0, shares: 5 })
      // YouTube tells Buffer nothing about saves, so a 0 there is no zero.
      assert.equal('saves' in readMetrics('youtube', [{ type: 'views', value: 9 }, { type: 'saves', value: 0 }]), false)
      assert.deepEqual(readMetrics('tiktok', [{ type: 'views', value: 100 }, { type: 'totalTimeWatched', value: 10 }, { type: 'averageTimeWatched', value: 6 }]), { views: 100, watch_ms: 600_000, plays: 100 })
    })
    it('reads page after page and dates each value with the day on which Buffer read it', async () => {
      connect(ZERO.ig, 'buffer', 'ch1', { info })
      const [a, b] = [post({ external: 'b1', live: at('2026-12-20', '10:00') }), post({ external: 'b2', live: at('2026-12-19', '10:00') })]
      const seen: any[] = []
      answers = (_path, _params, body, req) => {
        assert.equal(req.headers.authorization, 'Bearer geheim')
        seen.push(body.variables)
        const first = !body.variables.after
        return { body: { data: { posts: { edges: first ? [node('b1', [['views', 900], ['reactions', 12], ['saves', 0]])] : [node('b2', [['views', 100]]), node('x', [['views', 5]])], pageInfo: { endCursor: 'next', hasNextPage: first } } } } }
      }
      await readAccount(kit.app, ZERO.ig)
      assert.deepEqual(seen, [null, 'next'].map((after) => ({ after, input: { organizationId: 'org1', filter: { status: ['sent'], channelIds: ['ch1'] } } })))
      assert.equal(point('post', a, 'views', '2026-12-27'), 900)
      assert.equal(point('post', a, 'saves', '2026-12-27'), 0)
      assert.equal(point('post', b, 'views', '2026-12-27'), 100)
      assert.equal(lastRun(ZERO.ig).state, 'ok')
      assert.equal(JSON.parse(lastRun(ZERO.ig).counts).posts, 2)
      const [mine] = sources(ctx())
      assert.deepEqual([mine.via, mine.state, mine.account], ['buffer', 'ok', false])
    })
    it('tells open pages that a visit is over, also when it brought nothing new', async () => {
      connect(ZERO.ig, 'buffer', 'ch1', { info })
      post({ external: 'b1', live: at('2026-12-20', '10:00') })
      const pulse = () => db().get<{ version: number }>("SELECT version FROM pulses WHERE brand_id='zero' AND area='metrics'")?.version ?? 0
      const before = pulse()
      answers = () => ({ body: { data: { posts: { edges: [], pageInfo: { endCursor: null, hasNextPage: false } } } } })
      await readAccount(kit.app, ZERO.ig)
      assert.equal(lastRun(ZERO.ig).state, 'part')
      assert.ok(pulse() > before)
      // The head of the page says the same time as the list of accounts.
      assert.deepEqual([report(ctx(), {}).readAt, sources(ctx())[0].at], [NOW, NOW])
    })
    it('waits as long as it is asked to, and tells when the key ended', async () => {
      connect(ZERO.ig, 'buffer', 'ch1', { info })
      answers = () => ({ status: 429, headers: { 'Retry-After': '1800' }, body: {} })
      assert.equal(await readAccount(kit.app, ZERO.ig), NOW + 1800_000)
      answers = () => ({ status: 401, body: {} })
      assert.equal(await readAccount(kit.app, ZERO.ig), undefined)
      assert.equal(lastRun(ZERO.ig).state, 'failed')
      assert.equal(JSON.parse(lastRun(ZERO.ig).counts).why, 'key')
      answers = () => ({ status: 502, body: {} })
      assert.equal(await readAccount(kit.app, ZERO.ig), NOW + 1800_000)
      assert.equal(db().get<{ n: number }>('SELECT count(*) AS n FROM metric_points')!.n, 0)
    })
  })

  describe('Instagram', () => {
    it('reads days, period reach and posts, asks refused names one by one, and never turns "nothing" into 0', async () => {
      connect(ZERO.ig, 'instagram', '178', { secret: JSON.stringify({ access: 'tok', until: null }), main: false })
      const reel = post({ url: 'https://www.instagram.com/reel/DAbc_123/', live: at('2026-12-25', '10:00') })
      answers = (path, q, _body, req) => {
        assert.equal(req.headers.authorization, 'Bearer tok')
        assert.ok(!q.has('access_token'))
        const names = (q.get('metric') ?? '').split(',')
        if (path.endsWith('/v27.0/178')) return { body: { followers_count: 10_250, username: 'zerofoods.demo', id: '178' } }
        if (path.endsWith('/178/media')) return { body: { data: [{ id: '1799', permalink: 'https://www.instagram.com/reel/DAbc_123/', timestamp: '2026-12-25T03:00:00+0000', caption: 'Kopi', media_product_type: 'REELS' }], paging: {} } }
        if (path.endsWith('/1799/insights')) return graph(names.map((name) => ({ name, period: 'lifetime', values: [{ value: { views: 1840, reach: 1500, likes: 90, comments: 4, saved: 11, shares: 7, total_interactions: 112, ig_reels_avg_watch_time: 6000, ig_reels_video_view_total_time: 1_200_000 }[name] }] })))
        if (q.get('period') === 'week' || q.get('period') === 'days_28') return graph([{ name: 'reach', period: q.get('period'), values: [{ value: q.get('period') === 'week' ? 5000 : 14_000, end_time: '2026-12-28T08:00:00+0000' }] }])
        if (names.includes('follower_count')) return metaError(100, 'follower_count is not available')
        if (names[0] === 'reach') return graph([{ name: 'reach', period: 'day', values: [{ value: 420, end_time: '2026-12-26T08:00:00+0000' }, { value: 395, end_time: '2026-12-27T08:00:00+0000' }] }])
        // One name that Meta does not know spoils the whole question.
        if (names.includes('website_clicks')) return metaError(100, 'metric[7] must be one of the following values')
        assert.equal(q.get('metric_type'), 'total_value')
        const day = new Date(Number(q.get('since')) * 1000).toISOString()
        assert.match(day, /T08:00:00/)
        return graph(day.startsWith('2026-12-26') ? names.map((name) => ({ name, period: 'day', total_value: { value: name === 'saves' ? 0 : 30 } })) : [])
      }
      await readAccount(kit.app, ZERO.ig)
      assert.equal(point('account', ZERO.ig, 'followers', '2026-12-28'), 10_250)
      // end_time is midnight in California after the day it counts.
      assert.equal(point('account', ZERO.ig, 'reach', '2026-12-25'), 420)
      assert.equal(point('account', ZERO.ig, 'reach', '2026-12-26'), 395)
      assert.equal(point('account', ZERO.ig, 'reach:7', '2026-12-27'), 5000)
      assert.equal(point('account', ZERO.ig, 'reach:28', '2026-12-27'), 14_000)
      assert.equal(point('account', ZERO.ig, 'views', '2026-12-26'), 30)
      assert.equal(point('account', ZERO.ig, 'saves', '2026-12-26'), 0)
      assert.equal(point('account', ZERO.ig, 'views', '2026-12-24'), null)
      assert.equal(point('account', ZERO.ig, 'clicks', '2026-12-26'), null)
      const values = postValues(ctx(), [reel]).get(reel)!
      assert.deepEqual([values.views, values.saves, values.interactions, values.avg_watch_ms], [1840, 11, 112, 6000])
      const stored = db().all<{ day: string }>('SELECT day FROM metric_coverage WHERE account_id=? ORDER BY day', ZERO.ig).map((r) => r.day)
      assert.deepEqual(stored, ['2026-12-25', '2026-12-26'])
    })
    it('asks for the past step by step and for the newest days again', async () => {
      connect(ZERO.ig, 'instagram', '178', { secret: JSON.stringify({ access: 'tok' }), main: false })
      const spans: string[] = []
      answers = (path, q) => {
        if (path.endsWith('/v27.0/178')) return { body: { followers_count: 10 } }
        if (q.get('metric') !== 'reach' || q.get('period') !== 'day') return graph([])
        const [a, b] = ['since', 'until'].map((k) => new Date(Number(q.get(k)) * 1000).toISOString().slice(0, 10))
        spans.push(`${a} ${b}`)
        return graph([{ name: 'reach', period: 'day', values: [{ value: 5, end_time: new Date(Number(q.get('until')) * 1000).toISOString().replace('.000Z', '+0000') }] }])
      }
      const next = await readAccount(kit.app, ZERO.ig)
      assert.deepEqual(spans, ['2026-12-01 2026-12-29', '2026-11-03 2026-12-01'])
      assert.equal(next, NOW + 600_000)
      // The page tells how the newest numbers arrive, not how a visit to November went.
      assert.equal(JSON.parse(lastRun(ZERO.ig).counts).past, true)
      db().run("UPDATE sync_runs SET state='failed', note='x' WHERE json_extract(counts, '$.past')")
      assert.equal(sources(ctx())[0].state, 'ok')
      spans.length = 0
      await readAccount(kit.app, ZERO.ig)
      // Three days again, then one more stretch of the past.
      assert.deepEqual(spans, ['2026-12-25 2026-12-29', '2026-10-06 2026-11-03'])
      spans.length = 0
      await readAccount(kit.app, ZERO.ig)
      assert.deepEqual(spans, ['2026-12-25 2026-12-29', '2026-10-01 2026-10-06'])
      spans.length = 0
      assert.equal(await readAccount(kit.app, ZERO.ig), undefined)
      assert.equal(spans.length, 1)
    })
    it('asks people to connect again when Meta ended the key, and falls back to Buffer for the posts', async () => {
      connect(ZERO.ig, 'buffer', 'ch1', { info: { organizations: [{ id: 'org1' }] } })
      connect(ZERO.ig, 'instagram', '178', { secret: JSON.stringify({ access: 'tok' }), main: false })
      answers = (path) => (path.startsWith('/meta') ? metaError(190, 'Error validating access token') : { body: { data: { posts: { edges: [], pageInfo: { hasNextPage: false } } } } })
      await readAccount(kit.app, ZERO.ig)
      assert.deepEqual(db().all<{ source: string; state: string }>('SELECT source, state FROM sync_runs ORDER BY id').map((r) => `${r.source} ${r.state}`), ['meta failed', 'buffer ok'])
      const found = attention(ctx()).find((a) => a.key === `metrics-key:${ZERO.ig}`)!
      assert.equal(found.need, 'manage')
      assert.equal(found.vars!.account, 'Instagram zerofoods.demo')
    })
  })

  it('reads a Facebook Page: days, unknown names, link clicks and shares that are only missing when there are none', async () => {
    connect(ZERO.fb, 'facebook', '55', { secret: JSON.stringify({ access: 'tok' }), main: false })
    const id = post({ account: ZERO.fb, format: 'feed', url: 'https://www.facebook.com/55/posts/1234567890', live: at('2026-12-20', '10:00') })
    // An app can insist on this proof, and the sign-in for lives always sends it.
    const config = kit.app.config as { apps?: unknown }
    const kept = config.apps
    config.apps = { facebook: { id: '1', secret: 'own-secret' } }
    const proofs = new Set<string | null>()
    answers = (path, q) => {
      proofs.add(q.get('appsecret_proof'))
      if (path.endsWith('/v27.0/55')) return { body: { followers_count: 3200 } }
      if (path.endsWith('/55/published_posts')) return { body: { data: [{ id: '55_1234567890', permalink_url: 'https://www.facebook.com/55/posts/1234567890', created_time: '2026-12-20T03:00:00+0000', message: 'Halo' }] } }
      if (path.endsWith('/55_1234567890')) return { body: { comments: { summary: { total_count: 3 } } } }
      if (path.endsWith('/55_1234567890/insights')) return graph([{ name: 'post_media_view', values: [{ value: 812 }] }, { name: 'post_clicks_by_type', values: [{ value: { 'link clicks': 14, 'other clicks': 90 } }] }, { name: 'post_reactions_by_type_total', values: [{ value: { like: 20, love: 5 } }] }, { name: 'post_video_view_time', values: [{ value: 0 }] }])
      if (q.get('period') !== 'day') return graph([])
      return graph([{ name: 'page_media_view', values: [{ value: 640, end_time: '2026-12-26T08:00:00+0000' }] }, { name: 'page_follows', values: [{ value: 3199, end_time: '2026-12-26T08:00:00+0000' }] }, { name: 'page_daily_unfollows_unique', values: [] }])
    }
    await readAccount(kit.app, ZERO.fb)
    config.apps = kept
    assert.deepEqual([...proofs], [createHmac('sha256', 'own-secret').update('tok').digest('hex')])
    assert.equal(point('account', ZERO.fb, 'views', '2026-12-25'), 640)
    assert.equal(point('account', ZERO.fb, 'followers', '2026-12-25'), 3199)
    assert.equal(point('account', ZERO.fb, 'unfollows', '2026-12-25'), null)
    const values = postValues(ctx(), [id]).get(id)!
    assert.deepEqual([values.views, values.clicks, values.likes, values.comments, values.shares], [812, 14, 25, 3, 0])
    assert.equal(values.watch_ms ?? null, null)
    assert.equal(values.saves ?? null, null)
  })

  it('reads YouTube by the names of its columns, in minutes, and marks the newest days as open', async () => {
    connect(ZERO.yt, 'youtube', 'UC1', { secret: JSON.stringify({ access: 'tok', until: NOW + HOUR }), main: false })
    const id = post({ account: ZERO.yt, format: 'short', url: 'https://youtube.com/shorts/abcdefghijk', live: at('2026-12-10', '10:00') })
    answers = (path, q) => {
      if (path === '/yt/youtube/v3/channels') return { body: { items: [{ statistics: { subscriberCount: '4210', hiddenSubscriberCount: false } }] } }
      if (path === '/yt/youtube/v3/videos') return { body: { items: [{ id: 'abcdefghijk', statistics: { viewCount: '5100', commentCount: '9' } }] } }
      assert.deepEqual([path, q.get('ids')], ['/yta/v2/reports', 'channel==UC1'])
      if (q.get('dimensions') === 'video') return { body: { columnHeaders: [{ name: 'averageViewPercentage' }, { name: 'video' }, { name: 'estimatedMinutesWatched' }, { name: 'engagedViews' }], rows: [[64.5, 'abcdefghijk', 1000, 4000]] } }
      return { body: { columnHeaders: [{ name: 'estimatedMinutesWatched' }, { name: 'day' }, { name: 'views' }, { name: 'subscribersGained' }, { name: 'subscribersLost' }], ...(q.get('endDate') === '2026-12-28' ? { rows: [[655, '2026-12-24', 412, 9, 2], [610, '2026-12-26', 398, 0, 0]] } : {}) } }
    }
    await readAccount(kit.app, ZERO.yt)
    assert.equal(point('account', ZERO.yt, 'views', '2026-12-24'), 412)
    assert.equal(point('account', ZERO.yt, 'watch_ms', '2026-12-24'), 655 * 60_000)
    assert.equal(point('account', ZERO.yt, 'follows', '2026-12-26'), 0)
    assert.equal(point('account', ZERO.yt, 'views', '2026-12-25'), null)
    const values = postValues(ctx(), [id]).get(id)!
    assert.deepEqual([values.views, values.comments, values.retention, values.avg_watch_ms], [5100, 9, 0.645, 15_000])
    // The channel hides its likes. That is not zero.
    assert.equal(values.likes ?? null, null)
    assert.deepEqual(db().all('SELECT day, part FROM metric_coverage WHERE account_id=? ORDER BY day', ZERO.yt).map((r) => [r.day, r.part]), [['2026-12-24', 0], ['2026-12-26', 1]])
  })
  it('still reads the totals of the videos when YouTube refuses the numbers per day, and says so', async () => {
    connect(ZERO.yt, 'youtube', 'UC1', { secret: JSON.stringify({ access: 'tok', until: NOW + HOUR }), main: false })
    const id = post({ account: ZERO.yt, format: 'short', url: 'https://youtube.com/shorts/abcdefghijk', live: at('2026-12-10', '10:00') })
    answers = (path) => {
      if (path.endsWith('/channels')) return { body: { items: [{ id: 'UC1' }] } }
      if (path.endsWith('/videos')) return { body: { items: [{ id: 'abcdefghijk', statistics: { viewCount: '5100' } }] } }
      return { status: 400, body: { error: { code: 400, message: 'The query is not supported.', errors: [{ reason: 'badRequest' }] } } }
    }
    await readAccount(kit.app, ZERO.yt)
    assert.equal(postValues(ctx(), [id]).get(id)!.views, 5100)
    // A channel without a count of followers says nothing about them.
    assert.equal(point('account', ZERO.yt, 'followers', '2026-12-28'), null)
    assert.deepEqual([lastRun(ZERO.yt).state, lastRun(ZERO.yt).note], ['part', 'YouTube gave no numbers per day. Only the totals of the posts were read.'])
  })
  it('lets the part that signed in renew a key, and understands its no', async () => {
    connect(ZERO.yt, 'youtube', 'UC1', { secret: JSON.stringify({ access: 'old', until: NOW - 1 }), main: false })
    const keys: string[] = []
    answers = (_path, _q, _body, req) => (keys.push(String(req.headers.authorization)), { body: { items: [{ id: 'UC1' }] } })
    try {
      renewWith('youtube', async () => 'fresh')
      await readAccount(kit.app, ZERO.yt)
      assert.equal(keys[0], 'Bearer fresh')
      renewWith('youtube', async () => Promise.reject(Object.assign(new Error('The platform said no'), { code: 'auth' })))
      await readAccount(kit.app, ZERO.yt)
      assert.equal(JSON.parse(lastRun(ZERO.yt).counts).why, 'key')
    } finally {
      renewWith('youtube', null)
    }
  })
  it('does not use a key of YouTube that has ended', async () => {
    connect(ZERO.yt, 'youtube', 'UC1', { secret: JSON.stringify({ access: 'tok', until: NOW - 1 }), main: false })
    await readAccount(kit.app, ZERO.yt)
    assert.deepEqual(asked, [])
    assert.equal(JSON.parse(lastRun(ZERO.yt).counts).why, 'key')
  })

  it('reads TikTok, whose mistakes arrive as a normal answer, and goes on without watch time when it may not see it', async () => {
    connect(ZERO.tt, 'tiktok', 'open1', { secret: JSON.stringify({ access: 'tok' }), main: false })
    const id = post({ account: ZERO.tt, format: 'video', url: 'https://www.tiktok.com/@zerofoods.demo/video/7300000000000000001', live: at('2026-12-20', '10:00') })
    let refused = 0
    answers = (path, q, _body, req) => {
      assert.equal(req.headers['access-token'], 'tok')
      assert.equal(q.get('business_id'), 'open1')
      if (path.endsWith('/business/get/')) return { body: { code: 0, message: 'OK', data: { followers_count: 1520, metrics: [{ date: '2026-12-24', video_views: 940, unique_video_views: 610, likes: 0, daily_new_followers: 14, daily_lost_followers: 3 }, { date: '2026-12-27' }] } } }
      if (JSON.parse(q.get('fields')!).includes('total_time_watched')) return refused++, { body: { code: 40002, message: 'No permission for field' } }
      return { body: { code: 0, message: 'OK', data: { videos: [{ item_id: '7300000000000000001', create_time: '1766199600', share_url: 'https://www.tiktok.com/@zerofoods.demo/video/7300000000000000001?utm=1', caption: 'x', video_views: 12_000, likes: 300, comments: 12, shares: 40, favorites: 25 }], has_more: false } } }
    }
    await readAccount(kit.app, ZERO.tt)
    assert.equal(refused, 1)
    assert.equal(point('account', ZERO.tt, 'views', '2026-12-24'), 940)
    assert.equal(point('account', ZERO.tt, 'reach', '2026-12-24'), 610)
    assert.equal(point('account', ZERO.tt, 'likes', '2026-12-24'), 0)
    assert.equal(point('account', ZERO.tt, 'views', '2026-12-27'), null)
    assert.deepEqual([postValues(ctx(), [id]).get(id)!.views, postValues(ctx(), [id]).get(id)!.saves], [12_000, 25])
    assert.equal(lastRun(ZERO.tt).state, 'part')
    assert.match(lastRun(ZERO.tt).note, /does not allow/)
    answers = () => ({ body: { code: 40105, message: 'Access token is incorrect' } })
    await readAccount(kit.app, ZERO.tt)
    assert.equal(JSON.parse(lastRun(ZERO.tt).counts).why, 'key')
  })

  it('looks at young posts more often than at old ones', () => {
    assert.equal(due({ readAt: null, bornAt: NOW - 80 * DAY }, NOW), true)
    assert.equal(due({ readAt: NOW - 6 * HOUR, bornAt: NOW - DAY }, NOW), true)
    assert.equal(due({ readAt: NOW - 6 * HOUR, bornAt: NOW - 5 * DAY }, NOW), false)
    assert.equal(due({ readAt: NOW - 24 * HOUR, bornAt: NOW - 30 * DAY }, NOW), false)
  })
  it('lets people ask for new numbers, but not without end', () => {
    connect(ZERO.ig, 'instagram', '178', { main: false })
    assert.deepEqual(readNow(ctx()), { asked: 1 })
    assert.equal(db().get<{ n: number }>("SELECT count(*) AS n FROM jobs WHERE kind='metrics-account'")!.n, 1)
    for (let i = 0; i < 5; i++) readNow(ctx())
    refuses(() => readNow(ctx()), 429)
  })
})

describe('what Claude and ChatGPT can ask', () => {
  const use = (name: string, input: object, who: Who = 'claude') => {
    const tool = kit.app.tools.find(name)!
    assert.ok(tool, name)
    // What comes back travels as JSON, so this is what an agent sees.
    return JSON.parse(JSON.stringify(tool.run(ctx('zero', who), accept(tool.input, input))))
  }
  it('answers with units, coverage, sample size and warnings, and says "unknown" instead of 0', () => {
    days(ZERO.ig, 'views', '2026-12-01', [1000, 2000])
    days(ZERO.tt, 'views', '2026-12-01', [500, null])
    days(ZERO.ig, 'reach', '2026-12-01', [400, 300])
    const span = { from: '2026-12-01', to: '2026-12-02', compare: 'none' }
    const found = use('analytics_question', { ...span, measures: ['views', 'reach', 'shares'], by: 'account' })
    const [ig, tt] = found.rows
    assert.deepEqual([ig.label, ig.values.views.value, ig.values.views.text, ig.values.views.days, ig.values.views.of], ['Instagram zerofoods.demo', 3000, '3.000', 2, 2])
    assert.deepEqual([tt.values.views.days, tt.values.views.of], [1, 2])
    assert.equal(ig.values.shares.value, null)
    assert.match(ig.values.shares.about, /unknown and not zero/)
    assert.ok(found.warnings.some((w: string) => /never added up/.test(w)))
    assert.deepEqual(found.coverage[1], { account: 'TikTok zerofoods.demo', days: 1, of: 2, newest: '2026-12-01' })
    const whole = use('analytics_question', { ...span, measures: ['reach'] })
    assert.equal(whole.rows[0].values.reach.value, 400)
    const byDay = use('analytics_question', { ...span, measures: ['views'], by: 'day' })
    // The newest day of a slow network is not a drop: it says what is missing.
    assert.deepEqual(byDay.rows.map((r: any) => r.values.views.value), [1500, 2000])
    assert.deepEqual([byDay.rows[1].values.views.about, byDay.rows[1].values.views.without], ['Not complete yet.', ['TikTok']])
  })
  it('gives groups by weekday and hour only with enough posts', () => {
    for (let i = 0; i < 5; i++) collected(post({ live: at(addDays('2026-11-30', i * 7), '19:00') }), 'views', { 0: 100 + i })
    const found = use('analytics_question', { from: '2026-11-25', to: '2026-12-28', measures: ['views'], by: 'weekday' })
    const [monday, tuesday] = found.rows
    assert.deepEqual([monday.posts, monday.values.views.value], [5, 102])
    assert.deepEqual([tuesday.posts, tuesday.values.views.value], [0, null])
    assert.match(tuesday.values.views.about, /At least 5 are needed/)
  })
  it('gives the overview, the posts and the definitions without a single missing word', () => {
    days(ZERO.ig, 'views', '2026-12-20', [1000, 2000])
    collected(post({ title: 'Kopi susu', live: at('2026-12-20', '10:00') }), 'views', { 1: 900 })
    for (const [name, input] of [['analytics_overview', {}], ['analytics_content', { sort: 'views', search: 'kopi' }], ['analytics_definitions', {}]] as const) {
      const text = JSON.stringify(use(name, input))
      assert.doesNotMatch(text, /undefined|NaN|\[object|\{\w+\}/, name)
    }
    assert.equal(use('analytics_overview', {}).numbers.find((n: any) => n.key === 'views').value, 3000)
    assert.equal(use('analytics_overview', {}).what_works.sets.every((s: any) => s.best === 'no clear winner'), true)
    assert.equal(use('analytics_content', { search: 'teh' }).total, 0)
  })
  it('saves numbers from a chat, and refuses names and arguments that it does not know', () => {
    assert.deepEqual(use('metrics_add', { account_id: ZERO.tt, day: '2026-12-20', numbers: [{ metric: 'views', value: 1234 }] }), { saved: 1, replaced: 0, about: 'TikTok zerofoods.demo' })
    assert.equal(point('account', ZERO.tt, 'views', '2026-12-20'), 1234)
    refuses(() => use('metrics_add', { account_id: ZERO.tt, numbers: [{ metric: 'veiws', value: 1 }] }), 400)
    refuses(() => use('analytics_question', { measures: ['views'], brand_id: 'zfit' }), 400)
    refuses(() => use('analytics_question', { measures: ['kucing'] }), /no number called/)
    for (const tool of kit.app.tools.list.filter((t) => /^(analytics|metrics)_/.test(t.name))) assert.equal(tool.brand, 'one')
  })
})

describe('what needs attention', () => {
  const keys = (who: Who = 'manager') => attention(ctx('zero', who)).map((a) => a.key)
  it('names an account without new numbers for more than three days, and only one that had some', () => {
    days(ZERO.ig, 'views', '2026-12-20', [1, 2, 3, 4, 5, 6])
    days(ZERO.tt, 'views', '2026-12-20', [1, 2, 3, 4, 5])
    assert.deepEqual(keys(), [`metrics-old:${ZERO.tt}`])
    assert.equal(attention(ctx())[0].vars!.n, 4)
  })
  it('still names a connection that has ended when somebody types or brings in a number for the account', () => {
    db().run("INSERT INTO sync_runs (source, scope, brand_id, started_at, ended_at, state, counts) VALUES ('meta', ?, 'zero', ?, ?, 'failed', ?)", ZERO.ig, NOW, NOW, JSON.stringify({ why: 'key' }))
    assert.deepEqual(keys(), [`metrics-key:${ZERO.ig}`])
    bring(file('Tanggal,Tayangan', '2026-12-26,5'), 'Instagram.csv')
    addNumbers(ctx(), { accountId: ZERO.ig, day: '2026-12-27', values: { views: 5 } })
    assert.deepEqual(keys(), [`metrics-key:${ZERO.ig}`])
  })
  it('names a week in which followers left, and not a normal wobble', () => {
    const level = (list: number[]) => days(ZERO.ig, 'followers', '2026-12-19', list, { kind: 'total' })
    level([10_000, 9990, 9980, 9960, 9950, 9940, 9930, 9920, 9900])
    assert.deepEqual(keys(), [`followers:${ZERO.ig}:2026-12`])
    // Seven days, from the 21st to the 27th, and not what was lost on the 20th.
    assert.equal(attention(ctx())[0].vars!.n, 90)
    level([10_000, 9999, 9998, 9997, 9996, 9995, 9994, 9993, 9990])
    assert.deepEqual(keys(), [])
  })
  it('points at a post that does far better than usual', () => {
    for (let i = 0; i < 5; i++) collected(post({ live: at(addDays('2026-11-10', i), '10:00') }), 'views', { 0: 10, 1: 60, 2: 80, 3: 100 })
    const star = post({ title: 'Kopi susu', live: at('2026-12-24', '10:00') })
    collected(star, 'views', { 0: 50, 1: 200, 2: 300, 3: 350 })
    const [found] = attention(ctx())
    assert.deepEqual([found.key, found.level, found.vars!.times, found.to], [`metrics-great:${star}`, 'info', '3,5', `/analytics/post/${star}`])
  })
  it('gives a young post one value in the reminder, on the overview and in the list', () => {
    // After three weeks the older posts have more views than the new one after three days, but not at the same age.
    for (let i = 0; i < 5; i++) collected(post({ live: at(addDays('2026-11-10', i), '10:00') }), 'views', { 0: 10, 1: 60, 2: 80, 3: 100, 21: 900 })
    const star = post({ title: 'Kopi susu', live: at('2026-12-24', '10:00') })
    collected(star, 'views', { 0: 50, 1: 200, 2: 300, 3: 350 })
    const span = { from: '2026-12-22', to: '2026-12-28' }
    assert.equal(attention(ctx())[0].vars!.times, '3,5')
    assert.deepEqual(content(ctx(), span).rows.map((r) => [r.id, r.usual!.times]), [[star, 3.5]])
    assert.deepEqual(overview(ctx(), span).worked.posts.map((p) => [p.post.id, p.times, p.value, p.usual, p.sample]), [[star, 3.5, 350, 100, 5]])
  })
})

describe('website and money', () => {
  const span = { from: '2026-12-01', to: '2026-12-03', compare: 'none' as const }
  it('counts visits of the whole website, and only those through its links for a campaign', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    link(launch, 'abc12', ZERO.ig)
    visits('2026-12-01', '', 40)
    visits('2026-12-01', 'abc12', 10)
    visits('2026-12-02', 'abc12', 5)
    visits('2026-12-02', 'abc12', 2, 'checkout')
    assert.equal(report(ctx(), span).totals.visits.value, 55)
    assert.equal(report(ctx(), { ...span, campaign: launch }).totals.visits.value, 15)
    assert.equal(report(ctx(), { ...span, accounts: [ZERO.ig] }).totals.visits.value, 15)
    // TikTok has no link of its own, so nobody knows how many came from there. A campaign with a link and no visits has a real zero.
    const alone = report(ctx(), { ...span, accounts: [ZERO.tt] })
    assert.equal(alone.totals.visits.value, null)
    assert.deepEqual(alone.chosen, { posts: null, links: 0 })
    const quiet = campaign('Sepi', 'ZERO-0002')
    assert.equal(report(ctx(), { ...span, campaign: quiet }).totals.visits.value, null)
    link(quiet, 'xyz99', null)
    assert.equal(report(ctx(), { ...span, campaign: quiet }).totals.visits.value, 0)
    assert.deepEqual(report(ctx(), { ...span, campaign: quiet }).chosen, { posts: 0, links: 1 })
    assert.equal(siteValues(ctx(), span).byLink.get('abc12')!.checkouts, 2)
    // Before the website counted anything the number is unknown.
    assert.equal(report(ctx(), { from: '2026-11-01', to: '2026-11-30', compare: 'none' }).totals.visits.value, null)
    assert.deepEqual(series(ctx(), { ...span, from: '2026-11-30' }, 'visits').together!.values, [null, 50, 5, 0])
  })
  it('answers by account exactly what the filter for that account shows', () => {
    executive('2026-12-01')
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const [ig, tt] = [link(launch, 'abc12', ZERO.ig), link(launch, 'tik34', ZERO.tt)]
    visits('2026-12-01', '', 40)
    visits('2026-12-01', 'abc12', 10)
    visits('2026-12-02', 'abc12', 3, 'cart')
    visits('2026-12-02', 'tik34', 20)
    sold('2026-12-02', 90_000, { campaign: launch, link: ig })
    sold('2026-12-03', 50_000, { campaign: launch, link: tt })
    sold('2026-12-03', 70_000)
    spent('2026-12-02', 60_000, launch)
    days(ZERO.ig, 'views', '2026-12-01', [500, 500, 0])
    const own = addCustom(ctx(), { name: 'Kunjungan per tayangan', formula: 'visits / views' })
    const measures = ['visits', 'carts', 'checkouts', 'orders', 'net_sales', 'ad_spend', own.id]
    const found = ask(ctx(), { ...span, measures, by: 'account' })
    for (const account of [ZERO.ig, ZERO.tt, ZERO.yt]) {
      const { totals } = report(ctx(), { ...span, accounts: [account] })
      const row = found.rows.find((r) => r.key === account)!.values
      assert.deepEqual(measures.map((k) => row[k].value), measures.map((k) => totals[k].value), account)
    }
    const of = (id: string) => measures.map((k) => found.rows.find((r) => r.key === id)!.values[k].value)
    assert.deepEqual(of(ZERO.ig), [10, 3, 0, 1, 90_000, null, 0.01])
    assert.deepEqual(of(ZERO.tt).slice(0, 5), [20, 0, 0, 1, 50_000])
    // No link of YouTube, so nobody can know. And what ads cost belongs to a campaign, which the answer says.
    assert.deepEqual(of(ZERO.yt), [null, null, null, null, null, null, null])
    assert.match(found.rows[0].values.ad_spend.about!, /belong to campaigns/)
    assert.ok(found.warnings.some((w) => /came through its links/.test(w.text)))
    assert.equal(ask(ctx(), { ...span, measures: ['orders'], by: 'platform' }).rows.find((r) => r.key === 'instagram')!.values.orders.value, 1)
  })
  it('gives an account its orders and sales on the days on which they came, so that they add up to its total', () => {
    executive('2026-12-01')
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const [bio, story, tt] = [link(launch, 'abc12', ZERO.ig), link(launch, 'sto56', ZERO.ig), link(launch, 'tik34', ZERO.tt)]
    visits('2026-12-01', 'abc12', 8)
    sold('2026-12-01', 90_000, { campaign: launch, link: bio })
    sold('2026-12-01', 30_000, { campaign: launch, link: story })
    sold('2026-12-02', 500_000)
    sold('2026-12-03', 50_000, { campaign: launch, link: bio })
    sold('2026-12-03', 70_000, { campaign: launch, link: tt })
    days(ZERO.ig, 'views', '2026-12-01', [1000, 1000, 1000])
    const own = addCustom(ctx(), { name: 'Penjualan per tayangan', formula: 'net_sales / views' })
    const mine = { ...span, accounts: [ZERO.ig] }
    const line = (key: string, about: object = mine) => series(ctx(), { ...mine, ...about }, key).together!.values
    assert.deepEqual([line('orders'), line('net_sales'), line('aov'), line('order_rate'), line(own.id)], [[2, 0, 1], [120_000, 0, 50_000], [60_000, null, 50_000], [0.25, null, null], [120, 0, 50]])
    const { totals } = report(ctx(), mine)
    for (const key of ['orders', 'net_sales', 'new_customers', 'refunds'] as MetricKey[]) assert.equal(line(key).reduce<number>((sum, v) => sum + v!, 0), totals[key].value, key)
    // The question by day, each day on its own and the file say the same.
    const measures = ['orders', 'net_sales', own.id]
    const rows = ask(ctx(), { ...mine, measures, by: 'day' }).rows.map((r) => measures.map((k) => r.values[k].value))
    assert.deepEqual(rows, [[2, 120_000, 120], [0, 0, 0], [1, 50_000, 50]])
    assert.deepEqual(['2026-12-01', '2026-12-02', '2026-12-03'].map((day) => measures.map((k) => report(ctx(), { ...mine, from: day, to: day }).totals[k].value)), rows)
    const file = readCsv(exportCsv(ctx(), mine, 'days', 'en').csv)
    const top = file.findIndex((r) => r[0] === 'Day' && r.includes('Paid orders'))
    assert.deepEqual(file.slice(top + 1, top + 4).map((r) => ['Paid orders', 'Net sales (Rp)'].map((name) => r[file[top].indexOf(name)])), [['2', '120000'], ['0', '0'], ['1', '50000']])
    // What nobody can know for the whole period is not known on one day either: an account without a link, and a day before the first.
    assert.deepEqual(line('orders', { accounts: [ZERO.yt] }), [null, null, null])
    assert.deepEqual(line('orders', { from: '2026-11-30' }), [null, 2, 0, 1])
    assert.deepEqual(line('ad_spend'), [null, null, null])
    assert.deepEqual(line('orders', { accounts: [ZERO.ig, ZERO.tt], campaign: launch }), [2, 0, 2])
  })
  it('knows the orders of a campaign without a link on no day, as in its total', () => {
    executive('2026-12-01')
    sold('2026-12-01', 100_000)
    const bare = campaign('Tanpa tautan', 'ZERO-0001')
    const line = (key: string) => series(ctx(), { ...span, campaign: bare }, key).together!.values
    assert.deepEqual([report(ctx(), { ...span, campaign: bare }).totals.orders.value, line('orders'), line('net_sales')], [null, [null, null, null], [null, null, null]])
    // Its first order can only have come by its code or through a person, and then the other days are known as well.
    sold('2026-12-02', 40_000, { campaign: bare })
    assert.deepEqual([report(ctx(), { ...span, campaign: bare }).totals.orders.value, line('orders')], [1, [0, 1, 0]])
  })
  it('works an own formula out for each post, and for the middle post of a group', () => {
    const list = [10, 20, 30, 40, 50].map((likes) => {
      const id = post({ live: at('2026-12-01', '10:00') })
      collected(id, 'views', { 1: 1000 })
      collected(id, 'likes', { 1: likes })
      return id
    })
    const own = addCustom(ctx(), { name: 'Suka per 100', formula: 'likes / views * 100' })
    const money = addCustom(ctx(), { name: 'Penjualan per tayangan', formula: 'net_sales / views' })
    const found = ask(ctx(), { ...span, measures: [own.id, money.id], by: 'post' })
    assert.deepEqual(new Map(found.rows.map((r) => [r.key, r.values[own.id].value])), new Map(list.map((id, i) => [id, i + 1])))
    assert.equal(found.rows[0].values[money.id].value, null)
    assert.ok(found.warnings.some((w) => /single post has no visits, orders or money/.test(w.text)))
    assert.equal(ask(ctx(), { ...span, measures: [own.id], by: 'weekday' }).rows.find((r) => r.posts === 5)!.values[own.id].value, 3)
  })
  it('knows a click on a link to a marketplace, and never a visit', () => {
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const [shop, own] = [link(launch, 'shop1', null), link(launch, 'own11', ZERO.tt)]
    db().run("UPDATE links SET dest_kind='marketplace', placement='live' WHERE id=?", shop)
    db().run("UPDATE links SET placement='live' WHERE id=?", own)
    db().run('UPDATE links SET created_at=?', at('2026-12-01', '08:00'))
    visits('2026-12-01', '', 40)
    visits('2026-12-03', 'shop1', 7, 'handoff')
    assert.deepEqual(siteValues(ctx(), span).byLink.get(shop), { handoffs: 7 })
    live(at('2026-12-02', '19:00'), 'Live Shopee', shop)
    live(at('2026-12-02', '20:00'), 'Live kita', own)
    const rows = lives(ctx(), { from: '2026-12-01', to: '2026-12-10' }).rows
    assert.deepEqual(rows.map((r) => [r.title, r.visits, r.handoffs]).sort(), [['Live Shopee', null, 7], ['Live kita', 0, null]])
  })
  it('gives each visit and each order to one live, also when two lives share a link', () => {
    executive('2026-12-01')
    const launch = campaign('Peluncuran', 'ZERO-0001')
    const [shared, bio] = [link(launch, 'live1', ZERO.tt), link(launch, 'bio11', ZERO.tt)]
    db().run("UPDATE links SET placement='live' WHERE id=?", shared)
    db().run('UPDATE links SET created_at=?', at('2026-12-01', '08:00'))
    visits('2026-12-01', '', 1)
    for (const [day, n] of [['2026-12-10', 5], ['2026-12-13', 7], ['2026-12-14', 11], ['2026-12-20', 13], ['2026-12-21', 17]] as const) {
      visits(day, 'live1', n)
      for (let i = 0; i < n % 4; i++) sold(day, 100_000, { campaign: launch, link: shared })
    }
    live(at('2026-12-10', '19:00'), 'Pertama', shared)
    live(at('2026-12-14', '19:00'), 'Kedua', shared)
    live(at('2026-12-15', '19:00'), 'Dari bio', bio)
    live(at('2026-12-16', '19:00'), 'Tanpa link', null)
    const rows = new Map(lives(ctx(), { from: '2026-12-01', to: '2026-12-28' }).rows.map((r) => [r.title, r]))
    const of = (title: string) => [rows.get(title)!.visits, rows.get(title)!.orders, rows.get(title)!.shared]
    // The first live ends its count when the second takes the link over. The second one has its whole week.
    assert.deepEqual(of('Pertama'), [12, 1 + 3, false])
    assert.deepEqual(of('Kedua'), [24, 3 + 1, false])
    // The link in bio is on the profile all the time, so what came through it is at most from the live.
    assert.deepEqual(of('Dari bio'), [0, 0, true])
    assert.deepEqual(of('Tanpa link'), [null, null, false])
  })
  it('knows no sales for days that were never read, and compares with none of them', () => {
    executive('2026-12-01')
    sold('2026-12-01', 100_000)
    sold('2026-12-08', 300_000)
    visits('2026-11-20', '', 50)
    const of = (from: Day, to: Day, compare?: 'year') => report(ctx(), { from, to, compare }).totals.net_sales
    const second = of('2026-12-08', '2026-12-14')
    assert.deepEqual([second.value, second.before, second.fair], [300_000, 100_000, { now: 300_000, before: 100_000, days: 7, all: true }])
    // Before the first day that was read nothing is known. That is not a week without sales, and no growth.
    const first = of('2026-12-01', '2026-12-07')
    assert.deepEqual([first.value, first.before, first.fair], [100_000, null, null])
    assert.deepEqual([of('2026-12-08', '2026-12-14', 'year').before, of('2026-12-08', '2026-12-14', 'year').fair], [null, null])
    // Half of these days are known. The other half is neither zero nor compared.
    const half = of('2026-11-24', '2026-12-07')
    assert.deepEqual([half.value, half.days, half.of, half.before, half.fair], [100_000, 7, 14, null, null])
    const november = report(ctx(), { from: '2026-11-01', to: '2026-11-30' }).totals
    for (const key of ['net_sales', 'orders', 'ad_spend', 'roas', 'order_rate'] as const) assert.deepEqual([november[key].value, november[key].days], [null, 0], key)
    const months = ask(ctx(), { from: '2026-11-01', to: '2026-12-14', by: 'month', measures: ['orders'] })
    assert.deepEqual(months.rows.map((r) => r.values.orders.value), [null, 2])
  })
  it('leaves out the days after one part of Executive stopped', () => {
    executive('2026-12-01', { spend: at('2026-12-04', '10:00') })
    for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'] as const) sold(day, 100_000)
    spent('2026-12-02', 30_000)
    const { totals } = report(ctx(), { from: '2026-12-01', to: '2026-12-05', compare: 'none' })
    // With the sales of five days and the ads of three, everything would look brilliant.
    assert.deepEqual([totals.net_sales.value, totals.ad_spend.value, totals.roas.value], [300_000, 30_000, 10])
    assert.deepEqual([totals.net_sales.days, totals.net_sales.of], [3, 5])
  })
  it('divides paid orders by visits only over the days that both know', () => {
    executive('2026-12-01')
    for (let i = 0; i < 9; i++) sold(addDays('2026-12-01', i), 100_000)
    sold('2026-12-10', 100_000)
    visits('2026-12-10', '', 40)
    visits('2026-12-11', '', 60)
    const ask = { from: '2026-12-01', to: '2026-12-11', compare: 'none' as const }
    const { totals, site } = report(ctx(), ask)
    assert.deepEqual([totals.orders.value, totals.visits.value], [10, 100])
    assert.deepEqual([totals.order_rate.value, totals.order_rate.days, totals.order_rate.of], [0.01, 2, 11])
    assert.deepEqual([site.steps!.days, site.steps!.values.visits, site.steps!.values.orders], [{ from: '2026-12-10', to: '2026-12-11' }, 100, 1])
    assert.equal(testFormula(ctx(), { ...ask, formula: 'orders / visits' }).value, 0.01)
  })
  it('adds up by campaign: also the ones in the archive, and what belongs to none', () => {
    executive('2026-12-01')
    const [now, old] = [campaign('Peluncuran', 'ZERO-0001'), campaign('Lama', 'ZERO-0002')]
    sold('2026-12-01', 50_000)
    sold('2026-12-02', 100_000, { campaign: now })
    sold('2026-12-02', 200_000, { campaign: old })
    spent('2026-12-02', 30_000, now)
    spent('2026-12-02', 70_000, old)
    spent('2026-12-03', 5_000)
    db().run('UPDATE campaigns SET archived_at=? WHERE id=?', NOW, old)
    const measures: MetricKey[] = ['net_sales', 'orders', 'ad_spend']
    const { rows } = ask(ctx(), { ...span, by: 'campaign', measures })
    assert.deepEqual(rows.map((r) => [r.label, !!r.archived, ...measures.map((k) => r.values[k].value)]).sort(), [['Without a campaign', false, 50_000, 1, 5_000], ['ZERO-0001 Peluncuran', false, 100_000, 1, 30_000], ['ZERO-0002 Lama', true, 200_000, 1, 70_000]])
    const { totals } = report(ctx(), span)
    for (const key of measures) assert.equal(rows.reduce((sum, r) => sum + r.values[key].value!, 0), totals[key].value, key)
    // Each row can be opened with the filter, the archive and the rest without a campaign included.
    const of = (id: string) => report(ctx(), { ...span, campaign: id }).totals.net_sales.value
    assert.deepEqual([of(old), of('none')], [200_000, 50_000])
    assert.deepEqual(report(ctx(), span).options.campaigns.map((c) => [c.code, c.archived]), [['ZERO-0001', false], ['ZERO-0002', true]])
  })
  it('calls no order through a link zero, and only an account without a link unknown', () => {
    executive('2026-12-01')
    link(campaign('Peluncuran', 'ZERO-0001'), 'abc12', ZERO.yt)
    visits('2026-12-01', 'abc12', 155)
    sold('2026-12-01', 100_000)
    const of = (account: string) => { const { visits, orders, net_sales } = report(ctx(), { ...span, accounts: [account] }).totals; return [visits.value, orders.value, net_sales.value] }
    assert.deepEqual(of(ZERO.yt), [155, 0, 0])
    assert.deepEqual(of(ZERO.tt), [null, null, null])
  })
  it('passes on what the profit part knows and nothing else', () => {
    const { values } = moneyOfBrand(ctx(), { from: span.from, to: span.to })
    const { totals } = report(ctx(), span)
    for (const key of ['orders', 'net_sales', 'ad_spend', 'contribution'] as MetricKey[]) assert.equal(totals[key].value, values[key] ?? null, key)
    assert.equal(rateOf('aov', { net_sales: 100, orders: 4 }), 25)
    assert.equal(ratio('margin', { contribution: 20, net_sales: 80 }), 0.25)
  })
})

describe('the list of numbers', () => {
  it('has a meaning, a unit and an adding rule for every number', () => {
    for (const key of METRIC_KEYS) {
      const m = METRICS[key]
      assert.ok(m.label && m.about.length > 10 && m.about.endsWith('.'), key)
      assert.equal(m.sum === 'ratio', !!m.parts, key)
    }
    assert.ok(ACCOUNT_KEYS.every((k) => k in METRICS))
    assert.equal(median([3, 1, 2]), 2)
    assert.equal(median([4, 1, 2, 3]), 2.5)
    assert.equal(median([]), null)
  })
})
