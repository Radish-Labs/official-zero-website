import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PASSWORD } from '../../dev/seed/kit.ts'
import { DAY } from '../../shared/time.ts'
import { Agent, Browser, agentFor, connect, openWorld, type World } from './agents.kit.ts'

/** One account for all dashboards. Executive is played by a small server that says exactly what the real one says. */
type Account = { id: string; name: string; email: string; tier?: 'master' | 'admin'; owner?: boolean; access: Record<string, string>; archived?: boolean }
class Executive {
  state: 'before' | 'old' | 'on' | 'broken' = 'before'
  people: Account[] = []
  signins = new Map<string, { person: string; until: number; ended?: boolean }>()
  codes = new Map<string, { challenge: string; signin: string }>()
  asked: string[] = []
  private server: Server
  constructor(clock: () => number) {
    this.server = createServer(async (req, res) => {
      let text = ''
      for await (const part of req) text += part
      const say = (status: number, body: object) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
      if (this.state === 'before') return say(404, {})
      if (this.state === 'broken') return res.writeHead(502, { 'Content-Type': 'text/html' }).end('<h1>Bad gateway</h1>')
      const ask = JSON.parse(text)
      this.asked.push(ask.op)
      assert.equal(req.url, '/api/staff-login/')
      assert.equal(ask.app, 'marketing')
      const base = { staff: 1, mode: this.state }
      const about = (id: string) => {
        const one = this.people.find((p) => p.id === id)!
        return { person: { id: one.id, name: one.name, master: one.tier === 'master', admin: one.tier === 'admin', access: one.access }, email: one.email }
      }
      const reason = (id: string) => {
        const one = this.people.find((p) => p.id === id)
        if (!one || one.archived) return 'archived'
        return one.tier || Object.keys(one.access).some((area) => area.startsWith('marketing-')) ? '' : 'no-access'
      }
      if (ask.op === 'status') return say(200, base)
      if (ask.op === 'exchange') {
        const code = this.codes.get(ask.code)
        this.codes.delete(ask.code)
        if (!code || code.challenge !== createHash('sha256').update(ask.verifier).digest('hex')) return say(403, { staff: 1, error: 'no' })
        const signin = this.signins.get(code.signin)!
        return say(200, { ...base, pass: `pass ${code.signin}`, until: signin.until, watch: `watch ${signin.person}`, owner: this.people.find((p) => p.id === signin.person)!.owner === true, ...about(signin.person) })
      }
      if (ask.op === 'check' && ask.watch) {
        const id = ask.watch.slice(6)
        return say(200, { ...base, active: !reason(id), reason: reason(id), ...(reason(id) ? {} : about(id)) })
      }
      const signin = this.signins.get(String(ask.pass).slice(5))
      if (!signin) return say(403, { staff: 1, error: 'not from here' })
      if (ask.op === 'end') return (signin.ended = true), say(200, { ...base, ended: true })
      const no = reason(signin.person) || (signin.ended ? 'ended' : signin.until * 1000 <= clock() ? 'expired' : '')
      return say(200, { ...base, active: !no, reason: no, ...(no ? {} : { until: signin.until, ...about(signin.person) }) })
    })
  }
  listen = async () => {
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done))
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }
  close = () => (this.server.closeAllConnections(), new Promise((done) => this.server.close(done)))
}

let world: World
let executive: Executive
let url = ''
let turn = 0
before(async () => {
  executive = new Executive(() => world.clock.now)
  url = await executive.listen()
  world = await openWorld(undefined, { ACCOUNTS_URL: url })
  executive.people = [
    { id: 'bima', name: 'Bima', email: 'bima@example.test', tier: 'master', access: {} },
    { id: 'ratna', name: 'Ratna', email: 'boss@example.test', tier: 'master', owner: true, access: {} },
    { id: 'sari', name: 'Sari', email: 'sari@example.test', access: { 'marketing-zero': 'write' } },
    { id: 'putri', name: 'Putri', email: 'putri@example.test', access: { 'marketing-zero': 'publish', 'marketing-zero-profit': 'read', 'marketing-zfit': 'read', sales: 'edit' } },
    { id: 'dewi', name: 'Dewi', email: 'dewi@example.test', access: { 'marketing-jenang-gemi': 'manage' } },
  ]
})
after(async () => {
  await world.close()
  await executive.close()
})

const later = (seconds: number) => void (world.clock.now += seconds * 1000)
/** What the sign-in page of Executive does: it takes the question and sends the browser back with a code. */
async function arrive(id: string, browser = new Browser(world), to = '/zero/calendar') {
  const start = await browser.send('GET', `/api/staff/start?to=${encodeURIComponent(to)}`)
  assert.equal(start.status, 303)
  const there = new URL(start.headers.get('location')!)
  assert.equal(there.origin + there.pathname, `${url}/accounts/sign-in/`)
  assert.equal(there.searchParams.get('app'), 'marketing')
  const state = there.searchParams.get('state')!
  assert.match(state, /^[a-f0-9]{32}$/)
  assert.match(there.searchParams.get('challenge')!, /^[a-f0-9]{64}$/)
  const signin = `s${++turn}`
  executive.signins.set(signin, { person: id, until: Math.floor(world.clock.now / 1000) + 90 * 86_400 })
  executive.codes.set(`code${turn}`, { challenge: there.searchParams.get('challenge')!, signin })
  const back = await browser.send('GET', `/api/staff/return?code=code${turn}&state=${state}`)
  return { browser, back, signin, state }
}
const me = async (browser: Browser) => (await browser.json('GET', '/api/me')).me
const brandsOf = async (browser: Browser) => Object.fromEntries((await me(browser)).brands.map((b: any) => [b.id, `${b.role}${b.profit ? '+profit' : ''}`]))
const account = (id: string) => executive.people.find((p) => p.id === id)!

let old: Browser
let app: Agent
test('until the accounts are switched on, everything stays as it was', async () => {
  old = await Browser.as(world, 'sari')
  app = await agentFor(world, 'sari')
  assert.equal((await old.json('GET', '/api/me')).accounts, null)
  assert.equal((await old.send('GET', '/api/staff/start?to=/zero')).headers.get('location'), '/zero', 'the new way is closed')
  executive.state = 'old'
  later(61)
  assert.equal((await me(old)).name, 'Sari')
})

test('after the switch only the accounts open the dashboard', async () => {
  executive.state = 'on'
  later(61)
  const state = await old.json('GET', '/api/me')
  assert.deepEqual([state.me, state.setup, state.accounts], [null, false, `${url}/accounts/`])
  assert.equal((await old.send('GET', '/api/b/zero/posts')).status, 401)
  const anybody = new Browser(world)
  for (const [path, body] of [
    ['/api/sign-in', { login: 'sari', password: PASSWORD }],
    ['/api/set-up', { code: 'x' }],
    ['/api/recover', { code: 'x' }],
    ['/api/join/abc', { password: 'four unrelated words' }],
  ] as const) {
    const answer = await anybody.send('POST', path, body)
    assert.deepEqual([path, answer.status, (await answer.json()).code], [path, 409, 'accounts'])
  }
  await assert.rejects(app.call('posts_list', { brand: 'zero' }), 'an app of somebody whom Executive does not know waits')
})

let sari: Awaited<ReturnType<typeof arrive>>
test('the way there and back signs somebody in, on the page they wanted', async () => {
  sari = await arrive('sari')
  assert.equal(sari.back.headers.get('location'), '/zero/calendar')
  const cookie = sari.back.headers.getSetCookie().find((c) => /^zfm=/.test(c))!
  assert.match(cookie, /HttpOnly/)
  assert.equal(Number(cookie.match(/Max-Age=(\d+)/)![1]), 90 * 86_400, 'the cookie ends with the sign-in, not before')
  const profile = await me(sari.browser)
  assert.equal(profile.id, 'us_sari', 'the same person as before, with all posts and history')
  assert.deepEqual(await brandsOf(sari.browser), { zero: 'creator' }, 'what Executive says counts, not what was here before')
  assert.ok(await app.call('posts_list', { brand: 'zero' }), 'the connected app goes on as soon as its person is known')
})

test('a code opens nothing in another browser, and no other address is taken', async () => {
  const stranger = new Browser(world)
  const { state } = sari
  executive.codes.set('stolen', { challenge: 'x', signin: sari.signin })
  assert.equal((await stranger.send('GET', `/api/staff/return?code=stolen&state=${state}`)).headers.get('location'), '/signed-out?why=old')
  assert.equal(await me(stranger), null)
  assert.ok(executive.codes.has('stolen'), 'Executive is not even asked')
  for (const to of ['https://evil.test', '//evil.test', '/\\evil.test', '/api/me', '/signed-out?why=old', '/a b']) {
    assert.equal((await arrive('sari', new Browser(world), to)).back.headers.get('location'), '/', to)
  }
})

test('each brand has its own level, and a change arrives within a minute', async () => {
  const { browser } = await arrive('putri')
  assert.deepEqual(await brandsOf(browser), { zero: 'approver+profit', zfit: 'viewer' })
  assert.equal((await browser.send('GET', '/api/b/jenang-gemi/posts')).status, 404)
  account('putri').access = { 'marketing-zero': 'read', 'marketing-jenang-gemi': 'write', 'marketing-jenang-gemi-profit': 'read' }
  later(46)
  assert.deepEqual(await brandsOf(browser), { zero: 'viewer', 'jenang-gemi': 'creator+profit' })
  assert.equal((await browser.send('POST', '/api/b/zero/posts', {})).status, 403)

  account('putri').tier = 'admin'
  later(46)
  assert.equal((await me(browser)).owner, false, 'an Admin has what is ticked')
  assert.deepEqual(await brandsOf(browser), { zero: 'viewer', 'jenang-gemi': 'creator+profit' })
  const ticked = account('putri').access
  account('putri').access = Object.fromEntries(['zero', 'jenang-gemi', 'zfit'].flatMap((brand) => [[`marketing-${brand}`, 'manage'], [`marketing-${brand}-profit`, 'read']]))
  later(46)
  const admin = await me(browser)
  assert.equal(admin.id, 'us_putri', 'the same account with more access')
  assert.deepEqual([admin.owner, admin.brands.length], [true, 3])
  delete account('putri').tier
  account('putri').access = ticked
  later(46)
  assert.equal((await me(browser)).owner, false)
  assert.deepEqual(await brandsOf(browser), { zero: 'viewer', 'jenang-gemi': 'creator+profit' })
})

test('a Master may do everything, the owner keeps their place, and people are changed in Executive only', async () => {
  const bima = await me((await arrive('bima')).browser)
  assert.equal(bima.owner, true)
  assert.notEqual(bima.id, 'us_owner', 'another Master does not take the place of the owner')
  const { browser } = await arrive('ratna')
  const boss = await me(browser)
  assert.deepEqual([boss.id, boss.owner], ['us_owner', true])
  const { browser: dewi } = await arrive('dewi')
  assert.equal((await me(dewi)).login, 'dewi@example.test', 'somebody new')
  const team = await browser.json<any[]>('GET', '/api/b/jenang-gemi/team')
  assert.deepEqual(team.map((one) => [one.name, one.joined]), [['Bima', true], ['Ratna', true], ['Dewi', true], ['Putri', true]], 'only people with an account')
  const id = (await me(dewi)).id
  for (const [method, path, body] of [
    ['POST', '/api/b/zero/team', { login: 'x@example.test', name: 'Xx', role: 'viewer' }],
    ['PATCH', `/api/b/jenang-gemi/team/${id}`, { role: 'viewer' }],
    ['DELETE', `/api/b/jenang-gemi/team/${id}`, undefined],
    ['POST', `/api/b/jenang-gemi/team/${id}/link`, {}],
    ['PATCH', '/api/me', { name: 'Somebody' }],
    ['PATCH', '/api/me', { password: 'four unrelated words', current: PASSWORD }],
    ['DELETE', '/api/me/devices/others', undefined],
  ] as const) {
    assert.equal((await browser.send(method, path, body)).status, 409, `${method} ${path}`)
  }
  assert.equal((await browser.json('PATCH', '/api/me', { lang: 'id' })).lang, 'id', 'the language stays here')
})

test('nothing ends a sign-in early: Executive is down, for a minute or for a day', async () => {
  executive.state = 'broken'
  for (const wait of [46, 3600, 86_400]) {
    later(wait)
    assert.equal((await me(sari.browser)).name, 'Sari', `${wait} seconds`)
    // The key of an app lasts an hour, and the app gets the next one by itself.
    if (wait < 60) assert.ok(await app.call('posts_list', { brand: 'zero' }), 'nor does it stop a connected app')
  }
  assert.equal((await new Browser(world).json('GET', '/api/me')).accounts, `${url}/accounts/`, 'and the old sign-in stays closed')
  executive.state = 'on'
  await rest()
})
/** After a failed try Marketing leaves Executive alone for 20 seconds of real time. The test does not want to wait. */
const rest = async () => void ((world.kit.app.staff as any).pausedUntil = 0)

test('it ends 90 days after the sign-in, and use does not make it longer', async () => {
  const { browser } = await arrive('sari')
  for (let day = 0; day < 89; day += 11) {
    later(11 * 86_400 - (day ? 0 : 60))
    if (day + 11 < 90) assert.ok(await me(browser), `day ${day + 11}`)
  }
  world.clock.now = executive.signins.get(`s${turn}`)!.until * 1000 - 1000
  assert.ok(await me(browser), 'one second before')
  later(2)
  assert.equal(await me(browser), null, 'one second after')
})

test('signing out ends it on every dashboard, and another device goes on', async () => {
  const [here, there] = [await arrive('sari'), await arrive('sari')]
  const { next } = await here.browser.json('POST', '/api/sign-out')
  assert.equal(next, `${url}/logout/?app=marketing`)
  assert.ok(executive.signins.get(here.signin)!.ended)
  assert.equal(await me(here.browser), null)
  assert.ok(await me(there.browser))
  // Ended on another dashboard, so this one follows.
  executive.signins.get(there.signin)!.ended = true
  later(46)
  assert.equal(await me(there.browser), null)
})

test('an archived account is out within a minute, and so is its app', async () => {
  const fresh = await arrive('sari')
  app = new Agent(world, (await connect(world, fresh.browser)).access_token)
  assert.ok(await app.call('posts_list', { brand: 'zero' }))
  account('sari').archived = true
  later(46)
  // The app asks by itself. No browser of this person is open.
  await assert.rejects(app.call('posts_list', { brand: 'zero' }))
  assert.equal(await me(fresh.browser), null)
  account('sari').archived = false
  later(46)
  const again = await arrive('sari')
  assert.equal((await me(again.browser)).id, 'us_sari', 'back from the archive as the same person')
  await assert.rejects(app.call('posts_list', { brand: 'zero' }), 'the app has to be connected again')
})

test('without Marketing in the account the dashboard closes, and the account goes on', async () => {
  const { browser } = await arrive('dewi')
  account('dewi').access = { sales: 'read' }
  later(46)
  assert.equal(await me(browser), null)
  const row = world.kit.app.db.get("SELECT disabled_at FROM users WHERE staff_id='dewi'")!
  assert.equal(row.disabled_at, null)
  assert.equal(world.kit.app.db.get("SELECT count(*) AS n FROM memberships m JOIN users u ON u.id=m.user_id WHERE u.staff_id='dewi'")!.n, 0)
})

test('many requests of one page ask Executive once', async () => {
  const { browser } = await arrive('putri')
  later(61)
  executive.asked = []
  await Promise.all(Array.from({ length: 12 }, () => browser.send('GET', '/api/b/zero/posts')))
  assert.deepEqual(executive.asked.sort(), ['check', 'status'])
})

test('switched back, the old sign-in works again', async () => {
  executive.state = 'old'
  later(61)
  const browser = await Browser.as(world, 'putri')
  assert.equal((await me(browser)).id, 'us_putri')
  assert.equal((await browser.json('GET', '/api/me')).accounts, null)
  assert.ok(world.clock.now > 90 * DAY)
})
