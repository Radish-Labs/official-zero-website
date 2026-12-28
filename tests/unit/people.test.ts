import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../../server/core/app.ts'
import { loadConfig } from '../../server/core/config.ts'
import * as people from '../../server/modules/people/service.ts'
import { PASSWORD } from '../../dev/seed/kit.ts'
import { DAY } from '../../shared/time.ts'
import { Agent, Browser, agentFor, connect, openWorld } from './agents.kit.ts'

/** Who may let whom in. Everything here goes through the real addresses, because that is where somebody would try. */
const world = await openWorld()
after(() => world.close())
const { app } = world.kit
const owner = await Browser.as(world, 'owner')
const sari = await Browser.as(world, 'sari') // manager of ZERO and ZFIT, sees profit
const wulan = await Browser.as(world, 'wulan') // manager of Jenang Gemi, sees profit

const refused = async (work: Promise<unknown>, status: number, sentence: RegExp) => {
  const error = await work.then((out) => assert.fail(`This should have been refused: ${JSON.stringify(out)}`), (e) => e)
  assert.equal(error.status, status, error.message)
  assert.match(error.message, sentence)
  return error.body as { code?: string; vars: Record<string, string | number> }
}
const tokenOf = (link: string) => link.split('/join/')[1]
const join_ = async (link: string, password = 'four unrelated words') => {
  const browser = new Browser(world)
  await browser.json('POST', `/api/join/${tokenOf(link)}`, { password })
  return browser
}
const opens = async (link: string) => (await new Browser(world).send('GET', `/api/join/${tokenOf(link)}`)).status === 200
const member = async (of: Browser, brand: string, id: string) => (await of.json<any[]>('GET', `/api/b/${brand}/team`)).find((one) => one.id === id)

test('a link into an account comes only from somebody who may do everything that the account may do', async () => {
  const bayu = { login: 'bayu@example.test', name: 'Bayu' }
  const first = await sari.json('POST', '/api/b/zero/team', { ...bayu, role: 'manager', profit: true })
  assert.equal(first.name, 'Bayu')
  assert.equal(first.until, world.clock.now + 7 * DAY)

  // Another brand invites the same person before the link was opened. A link from there would open ZERO as well.
  await refused(wulan.json('POST', '/api/b/jenang-gemi/team', { ...bayu, role: 'viewer' }), 409, /Another brand has invited/)
  assert.equal(await member(wulan, 'jenang-gemi', first.id), undefined)
  assert.ok(await opens(first.link), 'the link of the first brand still works')

  // The other way round: whoever holds the first link must not get what a second brand adds.
  const cici = await wulan.json('POST', '/api/b/jenang-gemi/team', { login: 'cici', name: 'Cici', role: 'viewer' })
  await refused(sari.json('POST', '/api/b/zero/team', { login: 'cici', name: 'Cici', role: 'manager', profit: true }), 409, /Another brand has invited/)
  assert.ok(await opens(cici.link))
  // The owner runs every brand. The person then gets one link for everything.
  const both = await owner.json('POST', '/api/b/zero/team', { login: 'cici', name: 'Cici', role: 'viewer' })
  assert.equal(await opens(cici.link), false)
  assert.ok(await opens(both.link))

  // After joining, the person belongs to nobody's link any more, and another brand can add them.
  await join_(first.link)
  const added = await wulan.json('POST', '/api/b/jenang-gemi/team', { ...bayu, role: 'viewer', known: 'Bayu' })
  assert.deepEqual(added, { id: first.id, name: 'Bayu' })
  await refused(sari.json('POST', `/api/b/zero/team/${first.id}/link`), 403, /only the owner can make a new link/)
  await refused(wulan.json('POST', `/api/b/jenang-gemi/team/${first.id}/link`), 403, /only the owner can make a new link/)
  const reset = await owner.json('POST', `/api/b/zero/team/${first.id}/link`)
  assert.equal(reset.until, world.clock.now + DAY)
  assert.ok(await opens(reset.link))
})

test('a manager without profit cannot get at it, and can do everything else', async () => {
  const invited = await owner.json('POST', '/api/b/jenang-gemi/team', { login: 'budi', name: 'Budi', role: 'manager' })
  const budi = await join_(invited.link)
  await refused(budi.json('POST', '/api/b/jenang-gemi/team/us_wulan/link'), 403, /only the owner can make a new link/)
  // Not for others either, and not away from somebody who then could not get it back from this manager.
  const change = (id: string, role: string, profit: boolean) => budi.json('PATCH', `/api/b/jenang-gemi/team/${id}`, { role, profit })
  await refused(change('us_agus', 'creator', true), 403, /decides who else sees it/)
  await refused(change('us_wulan', 'manager', false), 403, /decides who else sees it/)
  await change('us_wulan', 'approver', true)
  assert.deepEqual((({ role, profit }) => ({ role, profit }))(await member(owner, 'jenang-gemi', 'us_wulan')), { role: 'approver', profit: true })
  await owner.json('PATCH', '/api/b/jenang-gemi/team/us_wulan', { role: 'manager', profit: true })

  // A link is judged again when somebody opens it: Agus may see profit by now, and in the end Budi is gone.
  const link = async () => (await budi.json('POST', '/api/b/jenang-gemi/team/us_agus/link')).link as string
  const early = await link()
  assert.ok(await opens(early))
  await wulan.json('PATCH', '/api/b/jenang-gemi/team/us_agus', { role: 'creator', profit: true })
  assert.equal(await opens(early), false)
  await wulan.json('PATCH', '/api/b/jenang-gemi/team/us_agus', { role: 'creator', profit: false })
  const late = await link()
  const newcomer = await budi.json('POST', '/api/b/jenang-gemi/team', { login: 'eko', name: 'Eko', role: 'viewer' })
  assert.equal((await member(wulan, 'jenang-gemi', newcomer.id)).invitedUntil, newcomer.until)
  await wulan.json('DELETE', `/api/b/jenang-gemi/team/${invited.id}`)
  assert.equal(await opens(late), false)
  assert.equal((await new Browser(world).send('POST', `/api/join/${tokenOf(late)}`, { password: 'four unrelated words' })).status, 410)
  assert.equal((await member(wulan, 'jenang-gemi', newcomer.id)).invitedUntil, null, 'the team list does not promise a link that is dead')
})

test('a username that belongs to somebody adds that person, and only after a yes to that name', async () => {
  const agus = { login: 'agus', name: 'Agus Salim', role: 'manager', profit: true }
  const { code, vars } = await refused(sari.json('POST', '/api/b/zero/team', agus), 409, /This username belongs to/)
  assert.equal(code, 'known')
  assert.equal(vars.name, 'Agus')
  assert.equal(await member(sari, 'zero', 'us_agus'), undefined)
  await refused(sari.json('POST', '/api/b/zero/team', { ...agus, known: 'Agus Salim' }), 409, /This username belongs to/)
  assert.deepEqual(await sari.json('POST', '/api/b/zero/team', { ...agus, role: 'viewer', profit: false, known: 'Agus' }), { id: 'us_agus', name: 'Agus' })
  await sari.json('DELETE', '/api/b/zero/team/us_agus')

  // Somebody who left and still knows the old password is no newcomer either.
  await sari.json('DELETE', '/api/b/zfit/team/us_rani')
  await refused(sari.json('POST', '/api/b/zero/team', { login: 'rani', name: 'Rani Baru', role: 'viewer' }), 409, /This username belongs to/)
  await sari.json('POST', '/api/b/zfit/team', { login: 'rani', name: 'Rani', role: 'creator', known: 'Rani' })

  // An invitation that nobody opened can be worded again.
  const wrong = await sari.json('POST', '/api/b/zero/team', { login: 'fani', name: 'Fanni', role: 'viewer' })
  await sari.json('DELETE', `/api/b/zero/team/${wrong.id}`)
  assert.equal((await sari.json('POST', '/api/b/zero/team', { login: 'fani', name: 'Fani', role: 'viewer' })).name, 'Fani')
})

test('usernames are for the people who run the team', async () => {
  const putri = await Browser.as(world, 'putri')
  const list = await putri.json<{ id: string; login: string | null }[]>('GET', '/api/b/zero/team')
  assert.deepEqual(list.filter((one) => one.login !== null).map((one) => one.id), ['us_putri'])
  assert.ok((await sari.json<{ login: string | null }[]>('GET', '/api/b/zero/team')).every((one) => one.login))
})

test('wrong passwords of a stranger keep nobody out', async () => {
  const putri = await Browser.as(world, 'putri')
  await putri.send('POST', '/api/sign-out')
  const from = (address: string) => ({ 'X-Forwarded-For': address })
  const attempt = async (browser: Browser, address: string, password: string) => (await browser.send('POST', '/api/sign-in', { login: 'putri', password }, from(address))).status
  for (let i = 0; i < 25; i++) assert.equal(await attempt(new Browser(world), `203.0.113.${i}`, 'wrong password'), 401)
  assert.equal(await attempt(new Browser(world), '198.51.100.7', PASSWORD), 200, 'from another address')

  // One address is stopped after ten, also when it is a block of IPv6 addresses.
  for (let i = 0; i < 10; i++) assert.equal(await attempt(new Browser(world), `2001:db8:0:7::${i + 1}`, 'wrong password'), 401)
  assert.equal(await attempt(new Browser(world), '2001:db8:0:7:ffff::1', PASSWORD), 429)
  assert.equal(await attempt(new Browser(world), '2001:db8:0:8::1', PASSWORD), 200)
  // The office of Putri has the same address as the stranger. Her own browser is known here.
  assert.equal(await attempt(putri, '2001:db8:0:7::1', PASSWORD), 200)
  // That is no free pass for guessing.
  for (let i = 0; i < 10; i++) assert.equal(await attempt(putri, `192.0.2.${i}`, 'wrong password'), 401)
  assert.equal(await attempt(putri, '192.0.2.99', PASSWORD), 429)
  // And it counts for the people who signed in there, not for somebody else.
  const dimas = await Browser.as(world, 'dimas')
  assert.equal(await attempt(dimas, '2001:db8:0:7::1', PASSWORD), 429)
})

test('a person who is signed in can change the password while others try to guess it', async () => {
  const dimas = await Browser.as(world, 'dimas')
  for (let i = 0; i < 12; i++) await new Browser(world).send('POST', '/api/sign-in', { login: 'dimas', password: 'wrong password' })
  await dimas.json('PATCH', '/api/me', { current: PASSWORD, password: 'another good sentence' })
  for (let i = 0; i < 10; i++) await refused(dimas.json('PATCH', '/api/me', { current: 'wrong password', password: 'one more good sentence' }), 403, /current password/)
  await refused(dimas.json('PATCH', '/api/me', { current: 'another good sentence', password: 'one more good sentence' }), 429, /Too many/)
})

test('a new password that came through a link also ends the connected apps', async () => {
  const works = async (agent: Agent) => (await agent.raw({ jsonrpc: '2.0', id: 1, method: 'ping' })).status === 200
  const id = 'us_rani'
  const rani = await Browser.as(world, 'rani')
  const claude = new Agent(world, (await connect(world, rani, { brands: ['zfit'] })).access_token)

  // A change from inside signs out other devices and kills open links. The apps go on until the person says otherwise.
  const other = await Browser.as(world, 'rani')
  const open = await sari.json('POST', `/api/b/zfit/team/${id}/link`)
  await rani.json('PATCH', '/api/me', { current: PASSWORD, password: 'rani picks this one' })
  assert.equal((await other.send('GET', '/api/me/devices')).status, 401)
  assert.equal(await opens(open.link), false)
  assert.ok(await works(claude))
  assert.deepEqual((await rani.json('GET', '/api/agents')).connections.map((one: any) => [one.person.me, one.state]), [[true, 'on']])
  await rani.json('DELETE', '/api/agents')
  assert.equal(await works(claude), false)
  assert.ok((await rani.json('GET', '/api/agents')).connections.every((one: any) => one.state === 'off'))

  const again = new Agent(world, (await connect(world, rani, { brands: ['zfit'] })).access_token)
  const reset = await sari.json('POST', `/api/b/zfit/team/${id}/link`)
  await join_(reset.link, 'rani picks a new one')
  assert.equal(await works(again), false)
  assert.equal((await rani.send('GET', '/api/me/devices')).status, 401)
  assert.ok((await sari.json('GET', '/api/b/zfit/activity?who=user')).items.some((one: any) => one.action === 'agent.ended'), 'the manager can see it')
})

test('an owner who forgot the password comes back with a new code on the host', async () => {
  const claude = await agentFor(world, 'owner', { brands: ['zero'] })
  const stranger = new Browser(world)
  const recover = (code: string, password = 'the owner is back') => stranger.json('POST', '/api/recover', { code, password })
  await refused(recover(''), 403, /Setup is closed/)
  app.config.setupCode = 'a code that is new'
  await refused(recover('a code that is wrong'), 403, /not right/)
  await refused(recover('a code that is new', 'short'), 400, /at least 10/)
  assert.deepEqual(await recover('a code that is new'), { login: 'owner' })
  assert.equal((await stranger.json('GET', '/api/me')).me.owner, true)
  assert.equal((await owner.send('GET', '/api/me/devices')).status, 401)
  assert.equal((await claude.raw({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401)
  assert.equal((await new Browser(world).send('POST', '/api/sign-in', { login: 'owner', password: 'the owner is back' })).status, 200)
  // A code that stays on the host opens nothing a second time.
  await refused(recover('a code that is new'), 403, /used before/)
  app.config.setupCode = 'and another new code'
  await recover('and another new code', 'the owner is back again')
  app.config.setupCode = ''
})

test('the code of the first day opens nothing later', async () => {
  const home = mkdtempSync(join(tmpdir(), 'zfm-setup-'))
  const fresh = createApp(loadConfig({ APP_MODE: 'test', APP_HOME: home, APP_WEB: home, SETUP_CODE: 'the very first code' }))
  try {
    const input = { code: 'the very first code', login: 'ratna', name: 'Ratna', password: 'four unrelated words' }
    await assert.rejects(people.recover(fresh, '127.0.0.1', { code: input.code, password: input.password }), /no owner yet/)
    await people.setUp(fresh, '127.0.0.1', input)
    await assert.rejects(people.setUp(fresh, '127.0.0.1', input), /already has an owner/)
    await assert.rejects(people.recover(fresh, '127.0.0.1', { code: input.code, password: input.password }), /used before/)
  } finally {
    fresh.db.close()
    rmSync(home, { recursive: true, force: true })
  }
})
