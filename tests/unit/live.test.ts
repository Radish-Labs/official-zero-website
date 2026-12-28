import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import * as fakeYoutube from '../../dev/fakes/youtube.ts'
import * as fakeFacebook from '../../dev/fakes/facebook.ts'
import { actorFor, openSeed, PASSWORD, type Seed } from '../../dev/seed/kit.ts'
import { serve } from '../../server/core/http.ts'
import type { Ctx } from '../../server/core/ctx.ts'
import { Problem } from '../../server/core/errors.ts'
import type { BrandId } from '../../shared/brands.ts'
import { at, DAY, HOUR, MINUTE } from '../../shared/time.ts'
import { nextStep, phaseOf, type LiveFull } from '../../shared/live.ts'
import { validate } from '../../shared/schema.ts'
import { settle, mayGo, type Situation } from '../../server/modules/live/state.ts'
import type { Reading } from '../../server/modules/live/adapters/index.ts'
import * as lives from '../../server/modules/live/service.ts'
import * as control from '../../server/modules/live/control.ts'
import * as connections from '../../server/modules/live/connections.ts'
import { splitAddress } from '../../server/modules/live/adapters/facebook.ts'
import { placeOf, Refused } from '../../server/modules/live/net.ts'
import { readPaste } from '../../shared/live-paste.ts'

type Who = Parameters<typeof actorFor>[1]
const NOW = at('2027-01-14', '10:00')

let home: string
let kit: Seed
let yt: Awaited<ReturnType<typeof fakeYoutube.start>>
let fb: Awaited<ReturnType<typeof fakeFacebook.start>>
let clock = NOW
let server: Server
let base: string
const lines: string[] = []
const realError = console.error

const ctx = (brand: BrandId, who: Who = 'approver'): Ctx => kit.app.ctx(actorFor(brand, who), brand)
/** Time passes, and everything that is due runs. */
async function pass(ms: number, step = 10_000) {
  const end = clock + ms
  while (clock < end) {
    clock = Math.min(end, clock + step)
    await kit.app.jobs.run()
  }
}
async function refuses(work: () => unknown, code: string | RegExp) {
  await assert.rejects(
    async () => await work(),
    (error: unknown) => {
      assert.ok(error instanceof Problem, String((error as Error)?.stack ?? error))
      if (typeof code === 'string') assert.equal(error.code, code, error.message)
      else assert.match(error.message, code)
      return true
    },
  )
}
/** The way through the sign-in page of the stand-in. */
async function connect(brand: BrandId, provider: 'youtube' | 'facebook', choice: Record<string, string> = {}, who: Who = 'manager', accountId?: string) {
  const { url } = connections.beginConnect(ctx(brand, who), { provider, accountId })
  const allow = new URL(url.replace(/\/(o\/oauth2\/v2\/auth|v27\.0\/dialog\/oauth)\?/, '/fake/answer?'))
  for (const [name, value] of Object.entries(choice)) allow.searchParams.set(name, value)
  const response = await fetch(allow, { redirect: 'manual' })
  assert.equal(response.status, 302, await response.text())
  const back = new URL(response.headers.get('location')!)
  return { to: await connections.finishConnect(kit.app, actorFor(brand, who), provider, back.searchParams), query: back.searchParams }
}
const plan = (brand: BrandId, platform: 'youtube' | 'facebook' | 'tiktok' | 'shopee', more: Partial<lives.PlanInput> = {}, who: Who = 'creator') =>
  lives.planLive(ctx(brand, who), { accountId: kit.account(brand, platform), title: 'Live masak bareng', description: 'Resep saus tanpa gula.', startsAt: clock + 3 * HOUR, minutes: 60, ...more })
const keyOf = (live: LiveFull) => control.revealKey(ctx('zero'), live.id).key
const start = (live: LiveFull, brand: BrandId = 'zero') => control.goLive(ctx(brand), live.id, { title: live.title, accountId: live.accountId })
const read = (id: string, brand: BrandId = 'zero') => lives.getLive(ctx(brand, 'viewer'), id)
/** What YouTube itself has of a live. */
const there = (live: LiveFull) => yt.state.broadcasts[live.watchUrl.split('v=')[1]]
const titled = (title: string) => Object.values(yt.state.broadcasts).filter((one) => one.title === title)

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'zfm-live-'))
  yt = await fakeYoutube.start(0, { now: () => clock })
  fb = await fakeFacebook.start(0, { now: () => clock })
  kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, APP_ORIGIN: 'http://localhost:4520', ENDPOINT_YOUTUBE: yt.url, ENDPOINT_FACEBOOK: fb.url, ...fakeYoutube.env, ...fakeFacebook.env }, NOW)
  kit.app.now = () => clock
  kit.app.ctx = (actor, brand) => ({ app: kit.app, db: kit.app.db, actor, brand: brand as BrandId, now: clock })
  console.error = (...args: unknown[]) => void lines.push(args.map(String).join(' '))
  server = createServer((req, res) => void serve(kit.app, req, res))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})
after(async () => {
  console.error = realError
  server.closeAllConnections()
  server.close()
  await yt.close()
  await fb.close()
  rmSync(home, { recursive: true, force: true })
})

describe('the state machine', () => {
  const now = NOW
  const base: Situation = { state: 'created', trouble: '', startedAt: null, endedAt: null, external: { checkedAt: now - 30_000 } }
  const said = (broadcast: Reading['broadcast'], more: Partial<Reading> = {}): Reading => ({ broadcast, signal: null, health: null, viewers: null, startedAt: null, endedAt: null, word: broadcast, ...more })

  it('only the word of the platform makes a live live', () => {
    for (const broadcast of ['waiting', 'armed', 'starting', 'ending', 'ended', 'gone', 'revoked', 'unknown'] as const)
      for (const state of ['created', 'ready'] as const)
        for (const asked of ['', 'start'] as const)
          assert.notEqual(settle({ ...base, state, external: { ...base.external, asked, askedAt: now } }, said(broadcast, { signal: true }), now, 'youtube').state, 'live', broadcast)
    const live = settle({ ...base, state: 'ready' }, said('live', { signal: true, viewers: 3, startedAt: now - 5000 }), now, 'youtube')
    assert.equal(live.state, 'live')
    assert.equal(live.startedAt, now - 5000)
    assert.deepEqual(live.external.samples, [[now, 3]])
  })
  it('a picture from OBS makes it ready and nothing more', () => {
    const ready = settle(base, said('waiting', { signal: true }), now, 'youtube')
    assert.equal(ready.state, 'ready')
    assert.deepEqual(ready.happened, [{ kind: 'ready' }])
    assert.equal(settle({ ...base, state: 'ready' }, said('waiting', { signal: false }), now, 'youtube').state, 'created')
  })
  it('an answer that we do not know changes nothing', () => {
    const before = { ...base, state: 'live' as const, startedAt: now - HOUR, trouble: 'no-picture' }
    const next = settle(before, said('unknown'), now, 'facebook')
    assert.deepEqual([next.state, next.trouble, next.startedAt], ['live', 'no-picture', now - HOUR])
  })
  it('a live that was never on air does not count as ended', () => {
    const closed = settle(base, said('ended', { aired: false }), now, 'youtube')
    assert.deepEqual([closed.state, closed.trouble], ['failed', 'never-live'])
  })
  it('works out no length when nobody saw the start or the end', () => {
    const slept = { ...base, external: { checkedAt: now - 8 * HOUR } }
    const over = settle(slept, said('ended', { aired: true }), now, 'facebook')
    assert.deepEqual([over.state, over.startedAt, over.endedAt, over.external.rough], ['ended', null, null, true])
  })
  it('an ended live stays ended', () => {
    assert.equal(mayGo('ended', 'live'), false)
    assert.equal(mayGo('planned', 'live'), false)
    assert.equal(settle({ ...base, state: 'ended' }, said('live'), now, 'youtube').state, 'ended')
  })
  it('keeps the curve of a long live small', () => {
    let one: Situation = { ...base, state: 'live', startedAt: now }
    for (let i = 1; i <= 900; i++) one = settle(one, said('live', { signal: true, viewers: i }), now + i * MINUTE, 'youtube')
    assert.ok(one.external.samples!.length <= 400)
    assert.equal(one.external.peak, 900)
  })
})

describe('connecting', () => {
  it('goes to Google with PKCE and a state, and keeps the keys sealed', async () => {
    const { url } = connections.beginConnect(ctx('zero', 'manager'), { provider: 'youtube' })
    const q = new URL(url).searchParams
    assert.equal(q.get('code_challenge_method'), 'S256')
    assert.equal(q.get('access_type'), 'offline')
    assert.ok(!url.includes(fakeYoutube.env.YOUTUBE_CLIENT_SECRET))
    const { to } = await connect('zero', 'youtube')
    assert.match(to, /^\/zero\/live\?connect=ok&with=youtube&id=cn_/)
    const row = kit.app.db.get("SELECT * FROM connections WHERE brand_id='zero' AND provider='youtube' AND removed_at IS NULL")!
    assert.equal(row.state, 'ok')
    const sealed = JSON.stringify(row)
    for (const secret of [...Object.keys(yt.state.access), ...Object.keys(yt.state.refresh)]) assert.ok(!sealed.includes(secret))
    const [service] = connections.listServices(ctx('zero', 'viewer')).services
    assert.equal(service.connections[0].accountId, 'ac_zero_yt')
    assert.ok(!JSON.stringify(service).includes('ya29'))
  })
  it('accepts each visit once, only from the same person and only for a quarter of an hour', async () => {
    const { query } = await connect('zero', 'youtube')
    assert.match(await connections.finishConnect(kit.app, actorFor('zero', 'manager'), 'youtube', query), /connect=old/)
    const begin = () => new URLSearchParams({ code: 'x', state: new URL(connections.beginConnect(ctx('zero', 'manager'), { provider: 'youtube' }).url).searchParams.get('state')! })
    assert.match(await connections.finishConnect(kit.app, actorFor('zero', 'approver'), 'youtube', begin()), /connect=old/)
    const other = actorFor('zero', 'manager')
    assert.match(await connections.finishConnect(kit.app, { ...other, sessionId: 'another' } as typeof other, 'youtube', begin()), /connect=old/)
    const late = begin()
    clock += 16 * MINUTE
    assert.match(await connections.finishConnect(kit.app, actorFor('zero', 'manager'), 'youtube', late), /connect=old/)
  })
  it('says no when a person cancels or leaves the permission out', async () => {
    assert.match((await connect('zero', 'youtube', { cancel: '1' })).to, /connect=denied/)
    assert.match((await connect('zero', 'youtube', { less: '1' })).to, /connect=rights/)
    assert.match((await connect('zero', 'facebook', { less: '1' })).to, /connect=rights/)
  })
  it('is for the brand manager, and never for an assistant', async () => {
    await refuses(() => connections.beginConnect(ctx('zero', 'approver'), { provider: 'youtube' }), 'no-permission')
    await refuses(() => connections.beginConnect(ctx('zero', 'claude'), { provider: 'youtube' }), 'no-permission')
    const agent = { ...actorFor('zero', 'claude'), memberships: actorFor('zero', 'manager').type === 'user' ? { zero: { role: 'manager', profit: true } } : {} } as ReturnType<typeof actorFor>
    await refuses(() => connections.beginConnect(kit.app.ctx(agent, 'zero'), { provider: 'youtube' }), 'person-only')
  })
  it('gives one channel to one brand', async () => {
    assert.match((await connect('zfit', 'youtube', { channel: fakeYoutube.CHANNELS[0].id })).to, /connect=other-brand/)
    assert.equal(kit.app.db.get("SELECT count(*) AS n FROM connections WHERE brand_id='zfit' AND removed_at IS NULL")!.n, 0)
  })
  it('asks which Page it is, and does not use one that cannot post', async () => {
    const { to } = await connect('zero', 'facebook')
    assert.match(to, /connect=choose/)
    const id = new URL('http://x' + to).searchParams.get('id')!
    const waiting = connections.listServices(ctx('zero', 'manager')).services[1].connections[0]
    assert.equal(waiting.state, 'new')
    assert.equal(waiting.choices.length, 5)
    assert.equal(connections.connectionOf(kit.app.db, 'zero', 'ac_zero_fb'), undefined)
    await refuses(() => connections.choosePage(ctx('zero', 'manager'), id, { page: '200000000000005' }), 'rights')
    await refuses(() => connections.choosePage(ctx('zero', 'manager'), id, { page: '999' }), /did not come along/)
    const chosen = await connections.choosePage(ctx('zero', 'manager'), id, { page: '200000000000001' })
    assert.deepEqual([chosen.state, chosen.accountId, chosen.name], ['ok', 'ac_zero_fb', 'ZERO Foods Demo'])
    assert.equal(connections.listServices(ctx('zero', 'manager')).services[1].connections.length, 1)
  })
  it('says why a channel or a Page may not go live yet', async () => {
    const before = connections.listServices(ctx('jenang-gemi', 'manager')).services
    assert.equal(before[0].connections.length, 0)
    assert.match((await connect('jenang-gemi', 'youtube', { channel: fakeYoutube.CHANNELS[2].id })).to, /connect=trouble/)
    const [service] = connections.listServices(ctx('jenang-gemi', 'manager')).services
    assert.match(service.connections[0].problem!.text, /Live streaming is switched off/)
    assert.equal(service.connections[0].problem!.fix, 'studio')
    // The brand had no YouTube account, so the connection added one.
    assert.equal(service.accounts[0].handle, 'new-channel.demo')
  })
  it('cannot reach the real platforms from the demo or from a test', () => {
    const config = { ...kit.app.config, endpoints: {} }
    for (const mode of ['demo', 'test'] as const)
      for (const place of ['youtube', 'youtube_analytics', 'google', 'google_sign_in', 'facebook', 'facebook_sign_in'] as const)
        assert.throws(() => placeOf({ config: { ...config, mode } }, place), Refused)
    assert.equal(placeOf({ config: { ...config, mode: 'live' } }, 'youtube'), 'https://youtube.googleapis.com')
  })
  it('does nothing without our own app at the platform', async () => {
    const own = kit.app.config.apps.youtube
    kit.app.config.apps.youtube = { id: '', secret: '' }
    await refuses(() => connections.beginConnect(ctx('zero', 'manager'), { provider: 'youtube' }), 'not-set-up')
    assert.equal(connections.listServices(ctx('zero', 'manager')).services[0].configured, false)
    kit.app.config.apps.youtube = own
  })
})

describe('a live on YouTube', () => {
  let live: LiveFull
  let key: string
  it('is only a plan until an approver makes it', async () => {
    live = plan('zero', 'youtube', { coverId: kit.asset('zero', 'zero-coffee'), rundown: [{ at: 20, what: 'Tanya jawab' }, { at: 0, what: 'Pembukaan' }] })
    assert.equal(live.state, 'planned')
    assert.deepEqual(live.rundown.map((r) => r.at), [0, 20])
    assert.equal(live.checks.length, 5)
    assert.equal(Object.keys(yt.state.broadcasts).length, 0)
    await refuses(() => control.makeLive(ctx('zero', 'creator'), live.id, { version: live.version }), 'no-permission')
    await refuses(() => control.makeLive(ctx('zero', 'claude'), live.id, { version: live.version }), 'no-permission')
    await refuses(() => control.goLive(ctx('zero'), live.id, { title: live.title, accountId: live.accountId }), /does not exist at/)
    // One sentence says what comes next, and to a creator it says who does it.
    assert.match(nextStep(live, clock).text, /^Make the live at/)
    assert.match(nextStep(live, clock, { create: true, approve: false, manage: false }).text, /^A reviewer or manager makes this live/)
  })
  it('is made once, with a button start and without a test phase', async () => {
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(live.state, 'created')
    const [there] = Object.values(yt.state.broadcasts)
    assert.deepEqual([there.title, there.monitor, there.auto, there.privacy, there.life], ['Live masak bareng', false, false, 'public', 'ready'])
    assert.equal(Date.parse(there.start), live.startsAt)
    assert.ok(there.thumb)
    assert.match(live.watchUrl, /^https:\/\/www\.youtube\.com\/watch\?v=/)
    await refuses(() => control.makeLive(ctx('zero'), live.id, { version: live.version }), /exists at/)
  })
  it('keeps its channel: another one cannot take its place while lives exist on the old one', async () => {
    const old = connections.connectionOf(kit.app.db, 'zero', live.accountId)!
    const listed = connections.listServices(ctx('zero', 'manager')).services.flatMap((one) => one.connections).find((one) => one.id === old.id)!
    assert.ok(listed.open > 0)
    await assert.rejects(connections.disconnect(ctx('zero', 'manager'), old.id), /still exists at/)
    assert.match((await connect('zero', 'youtube', { channel: fakeYoutube.CHANNELS[1].id }, 'manager', live.accountId)).to, /connect=other-channel/)
    assert.equal(connections.connectionOf(kit.app.db, 'zero', live.accountId)!.id, old.id)
    assert.match((await connect('zero', 'youtube', {}, 'manager', live.accountId)).to, /connect=ok/)
    assert.equal(connections.connectionOf(kit.app.db, 'zero', live.accountId)!.id, old.id)
  })
  it('asks for no picture as long as the start is hours away', () => {
    const signal = (one: LiveFull) => one.auto.find((c) => c.key === 'signal')!.ok
    assert.deepEqual([live.startsAt - clock, phaseOf(live, clock), signal(live)], [3 * HOUR, 'prepared', null])
    assert.match(nextStep(live, clock).text, /half an hour before the live/)
    assert.equal(phaseOf(live, live.startsAt - 2 * HOUR), 'created')
  })
  it('shows the key to approvers only, and writes that down without the key', async () => {
    const [stream] = Object.values(yt.state.streams)
    await refuses(() => control.revealKey(ctx('zero', 'creator'), live.id), 'no-permission')
    await refuses(() => control.revealKey(ctx('zero', 'claude'), live.id), 'no-permission')
    const agent = { ...actorFor('zero', 'claude'), memberships: { zero: { role: 'manager', profit: true } } } as ReturnType<typeof actorFor>
    await refuses(() => control.revealKey(kit.app.ctx(agent, 'zero'), live.id), 'person-only')
    const shown = control.revealKey(ctx('zero'), live.id)
    assert.equal(shown.key, stream.key)
    key = shown.key
    const log = kit.app.db.all("SELECT * FROM audit_log WHERE action='live.key-shown'")
    assert.equal(log.length, 1)
    // Nothing else holds it: no row, no answer, no tool, no log line.
    const everything = ['streams', 'stream_events', 'audit_log', 'jobs', 'connections', 'settings'].map((table) => JSON.stringify(kit.app.db.all(`SELECT * FROM ${table}`))).join()
    assert.ok(!everything.includes(key))
    assert.ok(!JSON.stringify(read(live.id)).includes(key))
    assert.ok(!JSON.stringify(lives.listLives(ctx('zero', 'viewer'))).includes(key))
    for (const name of ['live_list', 'live_get']) assert.ok(!JSON.stringify(await kit.app.tools.find(name)!.run(ctx('zero', 'claude'), { id: live.id })).includes(key))
    assert.ok(!lines.join().includes(key))
  })
  it('does not go live without a picture', async () => {
    await refuses(() => start(live), 'no-signal')
    assert.equal(read(live.id).state, 'created')
    assert.equal(read(live.id).asked, '')
  })
  it('sees the picture around the time of the live, and not days before', async () => {
    const before = yt.asked.length
    await pass(HOUR)
    assert.equal(yt.asked.length, before, 'nobody asks YouTube two hours before')
    yt.encoder(key, true)
    await pass(HOUR + MINUTE)
    live = read(live.id)
    assert.equal(live.state, 'ready')
    assert.deepEqual([live.signal, live.health?.level], [true, 'good'])
    assert.equal(nextStep(live, clock).key, 'start')
  })
  it('passes on what YouTube says about a poor picture', async () => {
    yt.encoder(key, true, 'low')
    await pass(MINUTE)
    assert.equal(read(live.id).health!.level, 'bad')
    assert.match(read(live.id).health!.issues[0].text, /Raise the bitrate/)
    yt.encoder(key, true)
  })
  it('goes live only for a person who saw the right title and account', async () => {
    await refuses(() => control.goLive(ctx('zero'), live.id, { title: 'Something else', accountId: live.accountId }), 'stale')
    await refuses(() => control.goLive(ctx('zero'), live.id, { title: live.title, accountId: live.accountId, privacy: 'private' }), 'stale')
    await refuses(() => control.goLive(ctx('zero', 'creator'), live.id, { title: live.title, accountId: live.accountId }), 'no-permission')
    await refuses(() => control.goLive(kit.app.ctx({ type: 'system', id: 'system', name: 'Marketing' }, 'zero'), live.id, { title: live.title, accountId: live.accountId }), 'person-only')
    live = await start(live)
    // YouTube says “liveStarting” first. That is not live.
    assert.equal(live.state, 'ready')
    assert.equal(phaseOf(live, clock), 'starting')
    assert.equal(live.startedAt, null)
    await pass(15_000)
    live = read(live.id)
    assert.equal(live.state, 'live')
    assert.equal(live.clock, 'platform')
    assert.ok(live.viewers !== null)
  })
  it('lets an open page ask only while an answer is due, and not more than every three seconds', async () => {
    const count = () => yt.asked.length
    let before = count()
    await control.lookNow(ctx('zero', 'viewer'), live.id, { auto: true })
    assert.equal(count(), before, 'nothing was asked for, so the page gets what we know')
    let other = plan('zero', 'youtube', { title: 'Halaman terbuka', startsAt: clock + 20 * MINUTE })
    other = await control.makeLive(ctx('zero'), other.id, { version: other.version })
    const second = control.revealKey(ctx('zero'), other.id).key
    yt.encoder(second, true)
    other = await start(other)
    assert.equal(other.asked, 'start')
    before = count()
    await control.lookNow(ctx('zero', 'viewer'), other.id, { auto: true })
    assert.equal(count(), before, 'the last look is not three seconds old')
    clock += 4000
    await Promise.all([1, 2, 3].map(() => control.lookNow(ctx('zero', 'viewer'), other.id, { auto: true })))
    assert.ok(count() - before <= 6, `${count() - before} requests`)
    clock += 6000
    other = await control.lookNow(ctx('zero', 'viewer'), other.id, { auto: true })
    assert.equal(other.state, 'live')
    await control.endLive(ctx('zero'), other.id)
    await pass(20_000)
    assert.equal(read(other.id).state, 'ended')
  })
  it('counts the viewers and keeps the highest number', async () => {
    await pass(20 * MINUTE, 30_000)
    live = read(live.id)
    assert.ok(live.samples.length >= 18 && live.samples.length <= 22, String(live.samples.length))
    assert.equal(live.peak, Math.max(...live.samples.map(([, n]) => n)))
  })
  it('says so when the picture is lost during the live', async () => {
    yt.encoder(key, false)
    await pass(MINUTE)
    live = read(live.id)
    assert.equal(live.state, 'live')
    assert.match(live.problem!.text, /No picture arrives/)
    yt.encoder(key, true)
    await pass(MINUTE)
    assert.equal(read(live.id).problem, null)
  })
  it('ends when a person says so and YouTube confirms it', async () => {
    await refuses(() => control.endLive(ctx('zero', 'creator'), live.id), 'no-permission')
    live = await control.endLive(ctx('zero'), live.id)
    assert.equal(live.state, 'ended')
    assert.equal(live.encoder?.made, false)
    assert.equal(kit.app.db.get('SELECT ingest FROM streams WHERE id=?', live.id)!.ingest, null)
    // Between two looks more people may have watched, so this is not yet called YouTube's own peak.
    assert.deepEqual([live.results.live_peak?.source, live.results.live_peak?.how], ['youtube', 'seen'])
    assert.ok(live.results.live_minutes!.value > 20 * MINUTE)
    assert.equal(live.results.est_orders, undefined)
  })
  it('reads the results afterwards, and never over what a person typed', async () => {
    lives.saveResults(ctx('zero', 'creator'), live.id, { values: { likes: 77, est_orders: 12 }, notes: 'Demo resep paling ramai.' })
    await pass(12 * MINUTE)
    live = read(live.id)
    assert.ok(live.results.views!.value > 0)
    assert.deepEqual([live.results.likes!.value, live.results.likes!.source], [77, 'person'])
    await pass(4 * DAY, HOUR)
    assert.deepEqual([read(live.id).results.live_peak!.value, read(live.id).results.live_peak!.how], [58, undefined])
    const points = kit.app.db.all("SELECT metric, value, source FROM metric_points WHERE subject='stream' AND subject_id=?", live.id)
    assert.deepEqual({ ...points.find((p) => p.metric === 'likes') }, { metric: 'likes', value: 77, source: 'person' })
    assert.equal(points.find((p) => p.metric === 'live_peak')!.value, 58)
    lives.saveResults(ctx('zero', 'creator'), live.id, { values: { likes: null } })
    assert.equal(read(live.id).results.likes, undefined)
    assert.equal(kit.app.db.get("SELECT count(*) AS n FROM metric_points WHERE subject_id=? AND metric='likes'", live.id)!.n, 0)
    assert.equal(kit.app.db.get('SELECT count(*) AS n FROM jobs WHERE key=?', 'live:' + live.id)!.n, 0, 'nobody keeps asking')
  })
  it('never lets an app write over the platform or a person, and gives a person the number of the platform back', async () => {
    const [person, app] = [ctx('zero', 'creator'), ctx('zero', 'claude')]
    const reported = read(live.id).results.views!
    const point = (metric: string) => ({ ...kit.app.db.get("SELECT value, source FROM metric_points WHERE subject='stream' AND subject_id=? AND metric=?", live.id, metric) })
    assert.equal(reported.source, 'youtube')
    await refuses(() => lives.saveResults(app, live.id, { values: { views: 99_999, live_peak: 88_888 } }), 'reported')
    // What nobody gave yet is taken, and stands there as typed by the app.
    const tool = kit.app.tools.find('live_results_add')!
    const answer = (await tool.run(app, { id: live.id, values: { views: 99_999, est_orders: 5000, likes: 40 } })) as any
    assert.deepEqual(answer.not_saved, ['views', 'est_orders'])
    assert.equal(answer.results.find((r: any) => r.result === 'likes').source, 'typed in by Claude (Putri)')
    let now = read(live.id).results
    assert.deepEqual([now.views, now.est_orders!.value, now.likes!.source, now.likes!.by!.type], [reported, 12, 'assistant', 'agent'])
    // A person may correct both. The number of the platform is kept beside it and returns with an empty field.
    now = lives.saveResults(person, live.id, { values: { views: 2000, likes: 41 } }).results
    assert.deepEqual([now.views!.value, now.views!.by!.type, now.views!.said!.value, now.likes!.said], [2000, 'user', reported.value, undefined])
    assert.deepEqual(point('views'), { value: 2000, source: 'person' })
    await refuses(() => lives.saveResults(app, live.id, { values: { views: null, likes: null } }), 'reported')
    now = lives.saveResults(person, live.id, { values: { views: null, likes: null } }).results
    assert.deepEqual([now.views, now.likes], [reported, undefined])
    assert.deepEqual(point('views'), { value: reported.value, source: 'youtube' })
    // What a platform reported cannot be emptied, by nobody.
    await refuses(() => lives.saveResults(person, live.id, { values: { views: null } }), 'reported')
  })
})

describe('late, or somewhere else', () => {
  it('a live can still begin as long as its picture arrives', async () => {
    let live = plan('zero', 'youtube', { title: 'Terlambat', startsAt: clock + 10 * MINUTE, minutes: 30 })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    yt.encoder(keyOf(live), true)
    await pass(80 * MINUTE, 30_000)
    live = read(live.id)
    assert.deepEqual([phaseOf(live, clock), nextStep(live, clock).key], ['ready', 'start'])
    const { upcoming, past } = lives.listLives(ctx('zero'))
    assert.deepEqual([upcoming.some((one) => one.id === live.id), past.some((one) => one.id === live.id)], [true, false])
    const line = lives.liveAttention(ctx('zero')).find((one) => one.key === 'live-waiting:' + live.id)!
    assert.deepEqual([line.level, line.need], ['red', 'approve'])
    await start(live)
    await pass(10_000)
    assert.equal(read(live.id).state, 'live')
    await refuses(() => control.writeResults(ctx('zero', 'creator'), live.id, { tookPlace: true }), /on air right now/)
    await control.endLive(ctx('zero'), live.id)
  })
  it('a live that YouTube never had on air counts when a person says that it took place', async () => {
    let live = plan('zero', 'youtube', { title: 'Dari ponsel', startsAt: clock + 10 * MINUTE, minutes: 30 })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    await refuses(() => control.writeResults(ctx('zero', 'creator'), live.id, { tookPlace: true }), /after the live/)
    await pass(4 * HOUR, MINUTE)
    live = read(live.id)
    assert.deepEqual([live.state, phaseOf(live, clock)], ['created', 'over'])
    await refuses(() => control.writeResults(ctx('zero', 'claude'), live.id, { values: { live_viewers: 5 } }), /Nobody has said yet/)
    // YouTube is asked first. Without its answer nobody can know that the live is not running there.
    yt.troubles.push({ on: 'GET /youtube/v3/liveBroadcasts', how: 'down' })
    await refuses(() => control.writeResults(ctx('zero', 'creator'), live.id, { tookPlace: true }), 'unclear')
    live = await control.writeResults(ctx('zero', 'creator'), live.id, { tookPlace: true, values: { live_viewers: 210 } })
    assert.deepEqual([live.state, live.clock, live.startedAt, live.results.live_viewers!.value], ['ended', 'person', null, 210])
    assert.equal(live.encoder!.made, false, 'the key opens nothing any more')
    // It ran somewhere else, so the numbers of the planned one say nothing about it.
    assert.equal(kit.app.db.get('SELECT count(*) AS n FROM jobs WHERE key=?', 'live:' + live.id)!.n, 0)
    await refuses(() => control.resultsNow(ctx('zero'), live.id), /did not run through the dashboard/)
    // The same for one that YouTube has closed without a picture.
    live = plan('zero', 'youtube', { title: 'Ditutup di sana', startsAt: clock + 10 * MINUTE, minutes: 30 })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    there(live).life = 'complete'
    await pass(3 * HOUR, MINUTE)
    assert.deepEqual([read(live.id).state, phaseOf(read(live.id), clock)], ['failed', 'over'])
    assert.equal((await control.writeResults(ctx('zero', 'creator'), live.id, { tookPlace: true })).state, 'ended')
  })
})

describe('unclear answers', () => {
  it('never makes a second live when the answer got lost', async () => {
    let live = plan('zero', 'youtube', { title: 'Jawaban hilang' })
    yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts', how: 'lost' })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(live.state, 'planned')
    assert.match(live.problem!.text, /do not know yet/)
    await refuses(() => control.makeLive(ctx('zero'), live.id, { version: live.version }), 'busy-here')
    await pass(2 * MINUTE)
    live = read(live.id)
    assert.equal(live.state, 'created')
    assert.equal(live.problem, null)
    assert.equal(Object.values(yt.state.broadcasts).filter((b) => b.title === 'Jawaban hilang').length, 1)
    await control.revealKey(ctx('zero'), live.id)
    await lives.cancelLive(ctx('zero'), live.id, { version: read(live.id).version })
    assert.equal(Object.values(yt.state.broadcasts).filter((b) => b.title === 'Jawaban hilang').length, 0)
  })
  it('finds out when the request never arrived', async () => {
    let live = plan('zero', 'youtube', { title: 'Tidak sampai' })
    yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts', how: 'down' })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    await pass(8 * MINUTE)
    live = read(live.id)
    assert.deepEqual([live.state, live.asked], ['planned', ''])
    assert.match(live.problem!.text, /did not make the live/)
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(live.state, 'created')
    assert.equal(Object.values(yt.state.broadcasts).filter((b) => b.title === 'Tidak sampai').length, 1)
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('leaves the plan as it was sent until it is clear whether YouTube has it', async () => {
    // In the same second in which it is made.
    let live = plan('zero', 'youtube', { title: 'Ubah sekarang juga' })
    const making = control.makeLive(ctx('zero'), live.id, { version: live.version })
    await refuses(() => lives.changeLive(ctx('zero', 'creator'), live.id, { version: read(live.id).version, startsAt: live.startsAt + HOUR }), 'busy-here')
    live = await making
    assert.equal(Date.parse(there(live).start), live.startsAt)
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })

    // While the answer is missing.
    live = plan('zero', 'youtube', { title: 'Jawaban belum ada' })
    yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts', how: 'lost' })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    for (const change of [{ title: 'Judul lain' }, { startsAt: live.startsAt + HOUR }, { privacy: 'unlisted' as const }, { description: 'Lain' }])
      await refuses(() => lives.changeLive(ctx('zero'), live.id, { version: live.version, ...change }), 'busy-here')
    // What only we see can change all the same.
    live = await lives.changeLive(ctx('zero', 'creator'), live.id, { version: live.version, rundown: [{ at: 0, what: 'Pembukaan' }] })
    await pass(2 * MINUTE)
    live = read(live.id)
    assert.equal(live.state, 'created')
    assert.equal(titled('Jawaban belum ada').length, 1)
    live = await lives.changeLive(ctx('zero'), live.id, { version: live.version, title: 'Judul lain' })
    assert.equal(there(live).title, 'Judul lain')
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('finds a live that turns up late, although the plan has changed since', async () => {
    const nothing = { on: 'GET /youtube/v3/liveBroadcasts', how: { status: 200, json: { items: [] } } }
    let live = plan('zero', 'youtube', { title: 'Datang terlambat' })
    yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts', how: 'lost' }, ...Array.from({ length: 12 }, () => ({ ...nothing })))
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    await pass(6 * MINUTE)
    yt.troubles.length = 0
    live = read(live.id)
    assert.match(live.problem!.text, /did not make the live/)
    live = await lives.changeLive(ctx('zero', 'creator'), live.id, { version: live.version, title: 'Judul sekarang', description: 'Teks sekarang', startsAt: live.startsAt + HOUR, privacy: 'unlisted' })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(live.state, 'created')
    assert.deepEqual([titled('Datang terlambat').length, titled('Judul sekarang').length], [0, 1])
    assert.deepEqual([there(live).description, Date.parse(there(live).start), there(live).privacy, there(live).life], ['Teks sekarang', live.startsAt, 'unlisted', 'ready'])
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('sends the plan of today when it is made a second time', async () => {
    let live = plan('zero', 'youtube', { title: 'Kedua kali' })
    yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts', how: 'down' })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    await pass(8 * MINUTE)
    live = await lives.changeLive(ctx('zero', 'creator'), live.id, { version: read(live.id).version, startsAt: live.startsAt + 2 * HOUR })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(Date.parse(there(live).start), live.startsAt)
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('cancels only what it knows about', async () => {
    let live = plan('zero', 'youtube', { title: 'Batal terlalu cepat' })
    // YouTube makes it, the answer is lost, and the list does not show it yet.
    yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts', how: 'lost' }, { on: 'GET /youtube/v3/liveBroadcasts', how: { status: 200, json: { items: [] } } })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(live.cancel, 'approve')
    await refuses(() => lives.cancelLive(ctx('zero'), live.id, { version: live.version }), 'unclear')
    assert.equal(read(live.id).state, 'planned')
    await pass(2 * MINUTE)
    live = read(live.id)
    assert.equal(live.state, 'created')
    // Now the answer to the cancelling is lost. YouTube has done it, and the next look finds that out.
    yt.troubles.push({ on: 'DELETE /youtube/v3/liveBroadcasts', how: 'lost' })
    await refuses(() => lives.cancelLive(ctx('zero'), live.id, { version: live.version }), 'unclear')
    assert.equal(titled('Batal terlalu cepat').length, 0)
    await pass(2 * MINUTE)
    live = read(live.id)
    assert.deepEqual([live.state, live.trouble], ['failed', 'gone'])
    assert.equal((await lives.cancelLive(ctx('zero'), live.id, { version: live.version })).state, 'cancelled')
  })
  it('does not call a live live when the start got no answer, and finds out by looking', async () => {
    for (const how of ['lost', 'down'] as const) {
      let live = plan('zero', 'youtube', { title: 'Mulai ' + how, startsAt: clock + 20 * MINUTE })
      live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
      yt.encoder(keyOf(live), true)
      yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts/transition', how })
      live = await start(live)
      assert.notEqual(live.state, 'live')
      assert.equal(phaseOf(live, clock), 'starting')
      await pass(30_000)
      live = read(live.id)
      if (how === 'lost') {
        assert.equal(live.state, 'live')
        // The end got lost as well. YouTube has done it, and that is what counts.
        yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts/transition', how: 'lost' })
        await control.endLive(ctx('zero'), live.id)
        await pass(20_000)
        assert.equal(read(live.id).state, 'ended')
      } else {
        assert.equal(live.state, 'ready')
        await pass(4 * MINUTE)
        live = read(live.id)
        assert.equal(live.asked, '')
        assert.match(live.problem!.text, /has not confirmed/)
        // Now the person can press again.
        await start(live)
        await pass(10_000)
        assert.equal(read(live.id).state, 'live')
        yt.troubles.push({ on: 'POST /youtube/v3/liveBroadcasts/transition', how: 'down' })
        live = await control.endLive(ctx('zero'), live.id)
        assert.equal(live.state, 'live')
        assert.equal(phaseOf(live, clock), 'ending')
        await pass(4 * MINUTE)
        assert.match(read(live.id).problem!.text, /has not confirmed that the live is over/)
        assert.equal((await control.endLive(ctx('zero'), live.id)).state, 'ended')
      }
    }
  })
  it('keeps what it knows while YouTube cannot be reached', async () => {
    let live = plan('zero', 'youtube', { title: 'Sinyal hilang', startsAt: clock + 10 * MINUTE })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    yt.encoder(keyOf(live), true)
    await start(live)
    await pass(10_000)
    assert.equal(read(live.id).state, 'live')
    const seen = read(live.id).checkedAt!
    yt.troubles.push({ on: 'GET /youtube/v3/liveBroadcasts', how: 'down' }, { on: 'GET /youtube/v3/liveBroadcasts', how: { status: 503, json: { error: { code: 503 } } } })
    await pass(40_000)
    live = read(live.id)
    assert.equal(live.state, 'live')
    assert.equal(live.checkedAt, seen)
    await pass(5 * MINUTE)
    assert.ok(read(live.id).checkedAt! > seen)
    await control.endLive(ctx('zero'), live.id)
  })
})

describe('an expired sign-in', () => {
  it('renews the key of Google by itself, once for two requests', async () => {
    const live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Token baru' }).id, { version: 1 })
    clock += 2 * HOUR
    const before = yt.asked.filter((one) => one === 'POST /token').length
    await Promise.all([control.lookNow(ctx('zero'), live.id), control.lookNow(ctx('zero', 'manager'), live.id)])
    assert.equal(yt.asked.filter((one) => one === 'POST /token').length, before + 1)
    assert.equal(read(live.id).problem, null)
    await lives.cancelLive(ctx('zero'), live.id, { version: read(live.id).version })
  })
  it('says that the connection has ended when Google took it back, and heals after connecting again', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Izin dicabut', startsAt: clock + 30 * MINUTE }).id, { version: 1 })
    yt.state.refresh = {}
    yt.state.access = {}
    await pass(MINUTE)
    live = read(live.id)
    assert.equal(live.state, 'created', 'the live itself is untouched')
    assert.match(live.problem!.text, /connection to .* has ended/)
    assert.equal(live.connection!.state, 'trouble')
    await refuses(() => start(live), 'connection')
    const list = lives.liveAttention(ctx('zero', 'manager'))
    assert.ok(list.some((one) => one.key.startsWith('live-connection:') && one.level === 'red'))
    await connect('zero', 'youtube')
    control.wakeLives(ctx('zero'), 'ac_zero_yt')
    await pass(20_000)
    assert.equal(read(live.id).problem, null)
    await lives.cancelLive(ctx('zero'), live.id, { version: read(live.id).version })
  })
})

describe('a live on Facebook', () => {
  let live: LiveFull
  let key: string
  it('is made on the day, as a hidden preview', async () => {
    live = plan('zero', 'facebook', { title: 'Sapa pelanggan', startsAt: clock + 3 * DAY })
    await refuses(() => control.makeLive(ctx('zero'), live.id, { version: live.version }), 'early')
    assert.equal(nextStep(live, clock).key, 'early')
    live = await lives.changeLive(ctx('zero', 'creator'), live.id, { version: live.version, startsAt: clock + 2 * HOUR })
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(live.state, 'created')
    const there = Object.values(fb.state.lives).at(-1)!
    assert.equal(there.status, 'UNPUBLISHED')
    const shown = control.revealKey(ctx('zero'), live.id)
    key = shown.key
    assert.match(shown.server, /^rtmps:\/\/.*\/rtmp\/$/)
    assert.match(key, /\?s_bl=/)
    assert.equal(shown.until, clock + 24 * HOUR)
  })
  it('is on air when Facebook says so and a picture arrives, not on the word alone', async () => {
    assert.ok(fb.encoder(key, true))
    live = await control.lookNow(ctx('zero', 'creator'), live.id)
    assert.equal(live.state, 'ready')
    assert.deepEqual([live.health!.width, live.health!.fps], [1920, 30])
    // The picture stops right when the person presses the button.
    const one = Object.values(fb.state.lives).at(-1)!
    one.status = 'LIVE'
    one.bitrate = 0
    live = await control.lookNow(ctx('zero'), live.id)
    assert.notEqual(live.state, 'live')
    assert.match(live.problem!.text, /as soon as the picture arrives/)
    fb.encoder(key, true)
    live = await control.lookNow(ctx('zero'), live.id)
    assert.equal(live.state, 'live')
    assert.match(live.watchUrl, /^https:\/\/www\.facebook\.com\//)
  })
  it('ends, although Facebook still works on the recording', async () => {
    await pass(12 * MINUTE)
    live = await control.endLive(ctx('zero'), live.id)
    assert.equal(live.state, 'ended')
    await pass(15 * MINUTE)
    assert.ok(read(live.id).results.views!.value > 0)
    assert.equal(read(live.id).results.views!.source, 'meta')
  })
  it('can simply be made again after a lost answer, because previews are hidden', async () => {
    let one = plan('zero', 'facebook', { title: 'Pratinjau hilang' })
    fb.troubles.push({ on: 'POST /v27.0/200000000000001/live_videos', how: { status: 500, json: { error: { code: 2, message: 'Service temporarily unavailable', is_transient: true } }, after: true } })
    one = await control.makeLive(ctx('zero'), one.id, { version: one.version })
    assert.equal(one.state, 'planned')
    assert.match(one.problem!.text, /nobody can see it/)
    clock += 2 * MINUTE
    one = await control.makeLive(ctx('zero'), one.id, { version: one.version })
    assert.equal(one.state, 'created')
    // A day later the address no longer works, and the live says so instead of waiting for ever.
    clock += 25 * HOUR
    one = await control.lookNow(ctx('zero'), one.id)
    assert.deepEqual([one.state, one.trouble], ['failed', 'expired'])
    await lives.cancelLive(ctx('zero'), one.id, { version: one.version })
  })
  it('reads the address of OBS correctly', () => {
    assert.deepEqual(splitAddress('rtmps://live-api-s.facebook.com:443/rtmp/FB-1-0-Ab?s_bl=1&x=/a'), { server: 'rtmps://live-api-s.facebook.com:443/rtmp/', key: 'FB-1-0-Ab?s_bl=1&x=/a' })
    assert.equal(splitAddress('https://example.com/rtmp/x'), null)
  })
})

describe('changes and cancelling', () => {
  it('asks an approver once the public can see it', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Judul lama', startsAt: clock + 2 * DAY }).id, { version: 1 })
    await refuses(() => lives.changeLive(ctx('zero', 'creator'), live.id, { version: live.version, title: 'Judul baru' }), 'no-permission')
    await refuses(() => lives.changeLive(ctx('zero', 'claude'), live.id, { version: live.version, startsAt: clock + DAY }), 'no-permission')
    // What only we see may still change.
    live = await lives.changeLive(ctx('zero', 'claude'), live.id, { version: live.version, rundown: [{ at: 0, what: 'Pembukaan' }], checks: ['Lampu dicek'] })
    live = await lives.changeLive(ctx('zero'), live.id, { version: live.version, title: 'Judul baru', startsAt: clock + DAY })
    const there = Object.values(yt.state.broadcasts).find((b) => b.id === yt.state.broadcasts[Object.keys(yt.state.broadcasts).at(-1)!].id)!
    assert.equal(there.title, 'Judul baru')
    assert.equal(Date.parse(there.start), live.startsAt)
    // When YouTube does not answer, nothing changes here either.
    yt.troubles.push({ on: 'PUT /youtube/v3/liveBroadcasts', how: 'down' })
    await refuses(() => lives.changeLive(ctx('zero'), live.id, { version: live.version, title: 'Judul ketiga' }), 'unclear')
    assert.equal(read(live.id).title, 'Judul baru')
    await refuses(() => lives.changeLive(ctx('zero'), live.id, { version: live.version - 1, title: 'x' }), 'stale')
    await refuses(() => lives.cancelLive(ctx('zero', 'creator'), live.id, { version: live.version }), 'no-permission')
    const cancelled = await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(cancelled.state, 'cancelled')
    assert.equal(yt.state.broadcasts[there.id], undefined)
  })
  it('notices when somebody deleted the live at YouTube', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Dihapus di sana' }).id, { version: 1 })
    delete yt.state.broadcasts[Object.keys(yt.state.broadcasts).at(-1)!]
    live = await control.lookNow(ctx('zero'), live.id)
    assert.deepEqual([live.state, live.trouble], ['failed', 'gone'])
    live = await control.makeLive(ctx('zero'), live.id, { version: live.version })
    assert.equal(live.state, 'created')
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('shows what somebody changed at YouTube, and an approver says which side counts', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Diubah di Studio', startsAt: clock + 2 * DAY }).id, { version: 1 })
    assert.equal(live.differs, null)
    const plannedStart = live.startsAt
    Object.assign(there(live), { title: 'Judul dari Studio', start: new Date(plannedStart + 2 * HOUR).toISOString(), privacy: 'private' })
    // Nobody presses anything. A look now and then is enough to notice it on the same day.
    await pass(7 * HOUR, 10 * MINUTE)
    live = read(live.id)
    assert.deepEqual(live.differs, { title: 'Judul dari Studio', startsAt: plannedStart + 2 * HOUR, privacy: 'private' })
    assert.deepEqual([live.title, live.startsAt], ['Diubah di Studio', plannedStart], 'the plan stays as it was')
    const told = (await kit.app.tools.find('live_get')!.run(ctx('zero', 'claude'), { id: live.id })) as { title: string; changedAtPlatform: { title: string } }
    assert.deepEqual([told.title, told.changedAtPlatform.title], ['Diubah di Studio', 'Judul dari Studio'], 'an app hears both sides, too')
    const line = lives.liveAttention(ctx('zero')).find((one) => one.key === 'live-differs:' + live.id)!
    assert.deepEqual([line.level, line.need], ['amber', 'approve'])

    // Only an approver decides, one part at a time or all of it.
    await refuses(() => lives.changeLive(ctx('zero', 'creator'), live.id, { version: live.version, title: 'Judul dari Studio' }), 'no-permission')
    await refuses(() => lives.changeLive(ctx('zero', 'claude'), live.id, { version: live.version, title: live.title }), 'no-permission')
    live = await lives.changeLive(ctx('zero'), live.id, { version: live.version, title: live.differs!.title })
    assert.deepEqual([live.title, live.differs], ['Judul dari Studio', { startsAt: plannedStart + 2 * HOUR, privacy: 'private' }])
    assert.equal(there(live).privacy, 'private', 'what nobody decided about stays as it is there')
    live = await lives.changeLive(ctx('zero'), live.id, { version: live.version, startsAt: live.startsAt, privacy: live.privacy })
    assert.equal(live.differs, null)
    assert.deepEqual([there(live).title, Date.parse(there(live).start), there(live).privacy], ['Judul dari Studio', plannedStart, 'public'])
    assert.equal(live.events[0].kind, 'sent-again')
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('sends only what a person changed here, and leaves the rest as it is at YouTube', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Hanya judul' }).id, { version: 1 })
    there(live).description = 'Deskripsi dari Studio, lengkap dengan link.'
    live = await lives.changeLive(ctx('zero'), live.id, { version: live.version, title: 'Hanya judul, baru' })
    assert.deepEqual([there(live).title, there(live).description], ['Hanya judul, baru', 'Deskripsi dari Studio, lengkap dengan link.'])
    assert.deepEqual(live.differs, { description: 'Deskripsi dari Studio, lengkap dengan link.' })
    // Lines and spaces that a platform tidies up are no change.
    there(live).description = live.description + '\r\n '
    assert.equal((await control.lookNow(ctx('zero'), live.id)).differs, null)
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('goes live only for a person who saw what people will see', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Judul rencana', startsAt: clock + 5 * MINUTE }).id, { version: 1 })
    yt.encoder(keyOf(live), true)
    there(live).title = 'Judul di sana'
    await refuses(() => start(live), 'stale')
    assert.equal(there(live).life, 'ready')
    live = read(live.id)
    there(live).privacy = 'unlisted'
    await refuses(() => control.goLive(ctx('zero'), live.id, { title: live.differs!.title!, accountId: live.accountId, privacy: 'public' }), 'stale')
    await control.goLive(ctx('zero'), live.id, { title: live.differs!.title!, accountId: live.accountId, privacy: 'unlisted' })
    await pass(10_000)
    assert.equal(read(live.id).state, 'live')
    await control.endLive(ctx('zero'), live.id)
  })
  it('says that YouTube keeps a cover that was taken off here', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Cover', coverId: kit.asset('zero', 'zero-coffee') }).id, { version: 1 })
    const note = (one: LiveFull) => one.auto.find((c) => c.key === 'cover')!.note
    assert.equal(note(live), '')
    live = await lives.changeLive(ctx('zero'), live.id, { version: live.version, coverId: null })
    assert.ok(there(live).thumb)
    assert.match(note(live), /still shows the old cover/)
    await lives.cancelLive(ctx('zero'), live.id, { version: live.version })
  })
  it('looks in time when the live moves closer', async () => {
    let live = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Dimajukan', startsAt: clock + 2 * DAY }).id, { version: 1 })
    live = await lives.changeLive(ctx('zero'), live.id, { version: live.version, startsAt: clock + 30 * MINUTE })
    yt.encoder(keyOf(live), true)
    await pass(2 * MINUTE)
    assert.equal(read(live.id).state, 'ready')
    await lives.cancelLive(ctx('zero'), live.id, { version: read(live.id).version })
  })
  it('keeps to the limits of each platform', async () => {
    await refuses(() => plan('zero', 'youtube', { title: 'x'.repeat(101) }), /A title on .* characters at most/)
    await refuses(() => plan('zero', 'youtube', { title: 'a < b' }), /< and >/)
    await refuses(() => plan('jenang-gemi', 'shopee', { description: 'x'.repeat(201) }), /characters at most/)
    await refuses(() => plan('zero', 'facebook', { privacy: 'private' }), /always public/)
    await refuses(() => lives.planLive(ctx('zero', 'creator'), { accountId: 'ac_zero_ig', title: 'Lama', startsAt: clock + DAY, minutes: 90 }), /minutes at most/)
    await refuses(() => plan('zero', 'youtube', { startsAt: clock - HOUR }), /in the future/)
  })
})

describe('a live in an app', () => {
  it('is never said to be live by the platform', async () => {
    let live = plan('zero', 'tiktok', { startsAt: clock + 10 * MINUTE })
    await refuses(() => control.makeLive(ctx('zero'), live.id, { version: live.version }), 'by-hand')
    await refuses(() => start(live), 'by-hand')
    await refuses(() => control.revealKey(ctx('zero'), live.id), 'by-hand')
    await refuses(() => lives.setClock(ctx('zero', 'claude'), live.id, { on: true }), 'person-only')
    live = lives.setClock(ctx('zero', 'creator'), live.id, { on: true })
    assert.equal(live.state, 'planned')
    assert.equal(live.clock, 'person')
    assert.equal(phaseOf(live, clock), 'running')
    clock += 45 * MINUTE
    live = lives.setClock(ctx('zero', 'creator'), live.id, { on: false })
    assert.equal(live.state, 'ended')
    assert.deepEqual([live.results.live_minutes!.value, live.results.live_minutes!.source, live.results.live_minutes!.how], [45 * MINUTE, 'person', 'clock'])
    // Saving other numbers leaves the measured time alone. Typing another time replaces it.
    live = lives.saveResults(ctx('zero', 'creator'), live.id, { values: { live_viewers: 300, live_minutes: 45 * MINUTE } })
    assert.deepEqual([live.results.live_minutes!.how, live.results.live_viewers!.how], ['clock', undefined])
    live = lives.saveResults(ctx('zero', 'creator'), live.id, { values: { live_minutes: 40 * MINUTE } })
    assert.deepEqual([live.results.live_minutes!.value, live.results.live_minutes!.how], [40 * MINUTE, undefined])
    await refuses(() => control.resultsNow(ctx('zero'), live.id), 'by-hand')
  })
  it('asks whether it took place when nobody pressed anything', () => {
    const live = plan('zero', 'tiktok', { title: 'Lupa ditekan', startsAt: clock + 10 * MINUTE })
    clock += 3 * HOUR
    assert.equal(phaseOf(read(live.id), clock), 'over')
    assert.ok(lives.liveAttention(ctx('zero')).some((one) => one.key === 'live-over:' + live.id))
    const done = lives.saveResults(ctx('zero', 'creator'), live.id, { values: { live_viewers: 420, est_sales: 1_250_000 } })
    assert.equal(done.state, 'ended')
    assert.equal(done.startedAt, null, 'nobody knows when it really started')
  })
  it('only a person who was there says that a live took place', async () => {
    let live = plan('zero', 'tiktok', { title: 'Mulai terlambat', startsAt: clock + 10 * MINUTE })
    clock += 11 * MINUTE
    const run = kit.app.tools.find('live_results_add')!.run
    // A note says nothing about it, and neither does an app, whatever numbers it brings.
    await refuses(() => run(ctx('zero', 'claude'), { id: live.id, notes: 'Host sakit, dibatalkan?' }), /Nobody has said yet/)
    await refuses(() => run(ctx('zero', 'claude'), { id: live.id, values: { live_viewers: 12 } }), /Nobody has said yet/)
    await refuses(() => control.writeResults(ctx('zero', 'creator'), live.id, { notes: 'Host sakit, dibatalkan?' }), /Nobody has said yet/)
    // So the team can still begin.
    live = lives.setClock(ctx('zero', 'creator'), live.id, { on: true })
    assert.equal(phaseOf(live, clock), 'running')
    clock += 20 * MINUTE
    lives.setClock(ctx('zero', 'creator'), live.id, { on: false })
    const other = plan('zero', 'tiktok', { title: 'Jadi, tanpa angka', startsAt: clock + 10 * MINUTE })
    clock += 2 * HOUR
    assert.equal((await control.writeResults(ctx('zero', 'creator'), other.id, { tookPlace: true, notes: 'Ramai.' })).state, 'ended')
    assert.equal(read(other.id).notes, 'Ramai.')
  })
  it('asks after the planned time whether it still runs, and writes down when it really ended', async () => {
    let live = plan('zero', 'tiktok', { title: 'Lupa diakhiri', startsAt: clock + 10 * MINUTE, minutes: 30 })
    const begun = (clock += 10 * MINUTE)
    live = lives.setClock(ctx('zero', 'creator'), live.id, { on: true })
    clock += 45 * MINUTE
    assert.equal(phaseOf(live, clock), 'running', 'a live may run a little longer')
    clock += DAY
    live = read(live.id)
    assert.equal(phaseOf(live, clock), 'overtime')
    assert.equal(nextStep(live, clock).key, 'stopped')
    assert.ok(lives.listLives(ctx('zero')).upcoming.some((one) => one.id === live.id), 'it stays in sight')
    const lines = lives.liveAttention(ctx('zero')).filter((one) => one.key.endsWith(live.id))
    assert.deepEqual(lines.map((one) => [one.key, one.level]), [['live-overtime:' + live.id, 'amber']], 'nobody claims that it is live now')
    for (const endedAt of [begun - MINUTE, clock + MINUTE]) await refuses(() => lives.setClock(ctx('zero', 'creator'), live.id, { on: false, endedAt }), /between the start of the live and now/)
    live = lives.setClock(ctx('zero', 'creator'), live.id, { on: false, endedAt: begun + 35 * MINUTE })
    assert.deepEqual([live.state, live.endedAt], ['ended', begun + 35 * MINUTE])
    // Somebody typed this time, so it does not say that the clock measured it.
    assert.deepEqual([live.results.live_minutes!.value, live.results.live_minutes!.how], [35 * MINUTE, undefined])
  })
  it('a personal check needs a person', async () => {
    const live = plan('zero', 'tiktok')
    await refuses(() => lives.tickCheck(ctx('zero', 'claude'), live.id, { item: live.checks[0].id, done: true }), 'person-only')
    const done = lives.tickCheck(ctx('zero', 'creator'), live.id, { item: live.checks[0].id, done: true })
    assert.equal(done.checks[0].done!.by.name, 'Putri')
    assert.equal(done.version, live.version)
  })
})

describe('numbers that somebody pasted', () => {
  it('reads them in English and Indonesian, whichever comes first', () => {
    assert.deepEqual(readPaste('Analisis LIVE\nPenonton\n1.240\nPuncak penonton\n96\nKomentar\n85\nSuka\n3,4 rb\nPesanan\n12\nPenjualan\nRp 1.932.000\nDurasi\n1 jam 2 menit'), {
      live_viewers: 1240, live_peak: 96, comments: 85, likes: 3400, est_orders: 12, est_sales: 1_932_000, live_minutes: 62 * MINUTE,
    })
    assert.deepEqual(readPaste('LIVE analytics\n1,234\nViewers\n56\nComments\n3.4K\nLikes'), { live_viewers: 1234, comments: 56, likes: 3400 })
    assert.deepEqual(readPaste('Viewers: 1.240\n23 orders\nGMV: Rp 1,9 jt'), { live_viewers: 1240, est_orders: 23, est_sales: 1_900_000 })
    assert.deepEqual(readPaste('Title,Viewers,Comments\n"Promo, tengah bulan","1,890",268'), { live_viewers: 1890, comments: 268 })
    assert.deepEqual(readPaste('Viewers\t1.240\tComments\t85'), { live_viewers: 1240, comments: 85 })
  })
  it('leaves out everything that could mean two things', () => {
    // No currency, another currency, a "M" that is a thousand million here, minutes or hours, and a number that is no count.
    assert.deepEqual(readPaste('GMV 1932\nSales: $120\nPenjualan Rp1,2 M\nDuration 1:23\nViewers 1.2'), {})
    // Two orders, two lives in one table, one name between two numbers.
    assert.deepEqual(readPaste('Orders 40\nPaid orders 23\nComments 5'), { comments: 5 })
    assert.deepEqual(readPaste('Title\tViewers\tComments\nA\t10\t2\nB\t20\t3'), {})
    assert.deepEqual(readPaste('12\nViewers\n340'), {})
    assert.deepEqual(readPaste('28 Dec 2026\nhttps://example.com/live/123\n' + 'x '.repeat(9000)), {})
  })
})

describe('brands and permissions', () => {
  it('keeps the brands apart', async () => {
    const live = plan('zero', 'youtube')
    await refuses(() => lives.getLive(ctx('jenang-gemi', 'manager'), live.id), 'missing')
    await refuses(() => lives.getLive(kit.app.ctx(actorFor('zfit', 'creator'), 'zero'), live.id), 'missing')
    await refuses(() => control.revealKey(ctx('jenang-gemi', 'manager'), live.id), 'missing')
    await refuses(() => lives.planLive(ctx('jenang-gemi', 'creator'), { accountId: 'ac_zero_yt', title: 'x', startsAt: clock + DAY, minutes: 30 }), 'missing')
    await refuses(() => plan('zero', 'youtube', { coverId: kit.asset('jenang-gemi', 'jg-bowl') }), 'missing')
    assert.ok(!JSON.stringify(lives.listStreams(ctx('jenang-gemi', 'viewer'), { from: '2027-01-01', to: '2027-12-31' })).includes(live.id))
    const connection = connections.connectionOf(kit.app.db, 'zero', 'ac_zero_yt')!
    await refuses(() => connections.disconnect(ctx('jenang-gemi', 'manager'), connection.id), 'missing')
  })
  it('shows older lives page by page, also when two started in the same minute', () => {
    const { db } = kit.app
    const insert = (n: number, startsAt: number) =>
      db.run(
        "INSERT INTO streams (id, brand_id, account_id, title, starts_at, minutes, state, started_at, ended_at, created_by, created_at, updated_at) VALUES (?, 'zfit', 'ac_zfit_tt', ?, ?, 30, 'ended', ?, ?, '{}', ?, ?)",
        `st_page_${String(n).padStart(3, '0')}`, `Halaman ${n}`, startsAt, startsAt, startsAt + 30 * MINUTE, startsAt, startsAt,
      )
    for (let n = 0; n < 60; n++) insert(n, clock - 100 * DAY - Math.floor(n / 2) * DAY)
    const seen: string[] = []
    let page = lives.pastLives(ctx('zfit', 'viewer'))
    for (;;) {
      seen.push(...page.past.map((one) => one.id))
      if (!page.more) break
      page = lives.pastLives(ctx('zfit', 'viewer'), page.past.at(-1)!.id)
    }
    assert.equal(new Set(seen).size, seen.length)
    assert.equal(seen.filter((id) => id.startsWith('st_page_')).length, 60)
    assert.throws(() => lives.pastLives(ctx('zfit', 'viewer'), 'st_nothing'), /not here any more/)
    db.run("DELETE FROM streams WHERE id LIKE 'st_page_%'")
  })
  it('lists lives for the calendar', () => {
    const { items } = lives.listStreams(ctx('zero', 'viewer'), { from: '2027-01-14', to: '2027-02-28' })
    assert.ok(items.length > 5)
    assert.deepEqual(Object.keys(items[0]), ['id', 'title', 'platform', 'handle', 'startsAt', 'minutes', 'state', 'cover'])
  })
})

describe('over HTTP', () => {
  const sessions: Record<string, string> = {}
  async function call(who: string, method: string, path: string, body?: unknown) {
    if (!sessions[who]) {
      const response = await fetch(base + '/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ZFM': '1', Origin: base }, body: JSON.stringify({ login: who, password: PASSWORD }) })
      assert.equal(response.status, 200, await response.clone().text())
      sessions[who] = response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
    }
    const response = await fetch(base + path, { method, redirect: 'manual', headers: { Cookie: sessions[who], 'X-ZFM': '1', Origin: base, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await response.text()
    return { status: response.status, headers: response.headers, body: text.startsWith('{') ? JSON.parse(text) : text }
  }
  it('plans, makes and reveals with the right people only', async () => {
    const made = await call('putri', 'POST', '/api/b/zero/live', { accountId: 'ac_zero_yt', title: 'Lewat halaman', startsAt: clock + 2 * HOUR, minutes: 45 })
    assert.equal(made.status, 200, JSON.stringify(made.body))
    const path = '/api/b/zero/live/' + made.body.id
    assert.equal((await call('putri', 'POST', path + '/make', { version: 1 })).status, 403)
    assert.equal((await call('wulan', 'GET', path)).status, 404)
    assert.equal((await call('dimas', 'POST', path + '/make', { version: 1 })).body.state, 'created')
    assert.equal((await call('putri', 'POST', path + '/key')).status, 403)
    const key = await call('dimas', 'POST', path + '/key')
    assert.equal(key.headers.get('cache-control'), 'no-store')
    assert.ok(key.body.key)
    assert.ok(!JSON.stringify((await call('dimas', 'GET', path)).body).includes(key.body.key))
    assert.equal((await call('putri', 'POST', path + '/tick', { item: made.body.checks[0].id, done: true })).status, 200)
    assert.equal((await call('dimas', 'GET', '/api/b/zero/live')).status, 200)
    assert.equal((await call('dimas', 'GET', '/api/b/zero/streams?from=2027-01-14&to=2027-02-28')).status, 200)
    assert.equal((await call('dimas', 'POST', path + '/cancel', { version: 99 })).status, 409)
  })
  it('comes back from Google to the page of the brand', async () => {
    const begin = await call('sari', 'POST', '/api/b/zfit/live/connections', { provider: 'youtube', back: 'https://evil.example/' })
    const allow = new URL(begin.body.url.replace('/o/oauth2/v2/auth?', '/fake/answer?'))
    allow.searchParams.set('channel', fakeYoutube.CHANNELS[1].id)
    const back = new URL((await fetch(allow, { redirect: 'manual' })).headers.get('location')!)
    assert.equal((await call('dimas', 'GET', back.pathname + back.search)).headers.get('location')!.split('?')[1], 'connect=old')
    const again = await call('sari', 'POST', '/api/b/zfit/live/connections', { provider: 'youtube' })
    const allow2 = new URL(again.body.url.replace('/o/oauth2/v2/auth?', '/fake/answer?'))
    allow2.searchParams.set('channel', fakeYoutube.CHANNELS[1].id)
    const back2 = new URL((await fetch(allow2, { redirect: 'manual' })).headers.get('location')!)
    const done = await call('sari', 'GET', back2.pathname + back2.search)
    assert.equal(done.status, 303)
    assert.match(done.headers.get('location')!, /^\/zfit\/live\?connect=ok/)
  })
})

describe('tools for Claude and ChatGPT', () => {
  it('plan and prepare, and nothing that reaches a platform', async () => {
    const names = kit.app.tools.list.filter((tool) => tool.name.startsWith('live_')).map((tool) => tool.name)
    assert.deepEqual(names, ['live_list', 'live_get', 'live_plan', 'live_change', 'live_cancel', 'live_results_add'])
    const run = async (name: string, args: Record<string, unknown>) => {
      const tool = kit.app.tools.find(name)!
      assert.equal(validate(tool.input, args), null)
      return (await tool.run(ctx('zero', 'claude'), args)) as any
    }
    const list = await run('live_list', {})
    const { accountId } = list.accounts.find((a: any) => a.platform === 'YouTube')
    const made = await run('live_plan', { accountId, title: 'Dari asisten', startsAt: '2027-03-01T19:00', minutes: 60, rundown: [{ minute: 0, what: 'Salam' }], checks: ['Stok siap'] })
    assert.deepEqual([made.status, made.startsAt], ['Planned', '2027-03-01T19:00'])
    assert.equal(read(made.id).createdBy.type, 'agent')
    const changed = await run('live_change', { id: made.id, version: made.version, title: 'Dari asisten, revisi' })
    assert.equal(changed.title, 'Dari asisten, revisi')
    await refuses(() => run('live_results_add', { id: made.id, values: { views: 1 } }), /after the live/)
    await refuses(() => run('live_plan', { accountId, title: 'x', startsAt: '2027-02-30T19:00', minutes: 60 }), /does not exist/)
  })
  it('take back a plan, and nothing that a platform has or that may be on air', async () => {
    const claude = () => ctx('zero', 'claude')
    /** The app of somebody who may approve. */
    const strong = () => {
      const { actor } = claude()
      return kit.app.ctx({ ...actor, memberships: { zero: { role: 'manager', profit: true } } } as typeof actor, 'zero')
    }
    const cancel = (live: LiveFull, who = claude) => kit.app.tools.find('live_cancel')!.run(who(), { id: live.id, version: read(live.id).version }) as Promise<{ status: string }>
    const planned = plan('zero', 'youtube', { title: 'Batal saja' })
    await refuses(() => lives.cancelLive(claude(), planned.id, { version: 9 }), 'stale')
    assert.equal((await cancel(planned)).status, 'Cancelled')
    assert.deepEqual([read(planned.id).state, read(planned.id).events[0].by.type], ['cancelled', 'agent'])

    const made = await control.makeLive(ctx('zero'), plan('zero', 'youtube', { title: 'Sudah di YouTube' }).id, { version: 1 })
    for (const who of [claude, strong]) await refuses(() => cancel(made, who), 'person-only')
    assert.ok(there(made), 'YouTube still has it')
    await lives.cancelLive(ctx('zero'), made.id, { version: read(made.id).version })

    // A person who goes live in the app of TikTok may forget to say so.
    const app = plan('zero', 'tiktok', { title: 'Mungkin sudah mulai', startsAt: clock + 10 * MINUTE })
    await pass(11 * MINUTE)
    await refuses(() => cancel(app, strong), 'person-only')
    assert.equal(read(app.id).state, 'planned')
    lives.setClock(ctx('zero', 'creator'), app.id, { on: true })
    await refuses(() => cancel(app, strong), /running/)
    await pass(MINUTE)
    lives.setClock(ctx('zero', 'creator'), app.id, { on: false })
  })
})

describe('the log', () => {
  it('holds no secret after all of this', () => {
    const secrets = [...Object.keys(yt.state.access), ...Object.keys(yt.state.refresh), ...Object.keys(fb.state.pageKeys), ...Object.keys(fb.state.users), ...Object.values(yt.state.streams).map((s) => s.key), fakeYoutube.env.YOUTUBE_CLIENT_SECRET, fakeFacebook.env.FACEBOOK_APP_SECRET]
    assert.ok(secrets.length > 20)
    const log = lines.join('\n')
    for (const one of secrets) assert.ok(!log.includes(one))
    const tables = ['streams', 'stream_events', 'audit_log', 'jobs', 'connections', 'connect_visits'].map((table) => JSON.stringify(kit.app.db.all(`SELECT * FROM ${table}`))).join()
    for (const one of secrets) assert.ok(!tables.includes(one))
  })
})
