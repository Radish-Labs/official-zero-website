import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createApp, type App } from '../../server/core/app.ts'
import { loadConfig } from '../../server/core/config.ts'
import { openDb } from '../../server/core/db.ts'
import { HOUR, MINUTE } from '../../shared/time.ts'

/** The queue of background work across several processes: one that dies, one that takes long, and one that has to end. */
const temporary = mkdtempSync(join(tmpdir(), 'zfm-jobs-'))
after(() => rmSync(temporary, { recursive: true, force: true }))

let count = 0
/** `start` opens one more process on the same data. All of them read the same clock. */
function place() {
  const home = join(temporary, 'h' + ++count)
  const clock = { now: Date.parse('2027-01-12T03:00:00Z') }
  return { clock, start: () => createApp(loadConfig({ APP_MODE: 'test', APP_HOME: home }), () => clock.now) }
}
const never = () => new Promise<void>(() => {})
const job = (app: App, key = 'work') => app.db.get('SELECT * FROM jobs WHERE key=?', key)
/** Takes the job and is gone in the middle of it. Nothing of that process can write any more. */
function dies(app: App) {
  app.jobs.on('work', never)
  void app.jobs.run()
  app.db.close()
}

test('a job goes on by itself when its process died in the middle', async () => {
  const { clock, start } = place()
  const first = start()
  first.jobs.add('work', 'work', clock.now, { post: 7 })
  dies(first)
  const next = start()
  const ran: unknown[] = []
  next.jobs.on('work', (_, { payload }) => void ran.push(payload))
  await next.jobs.run()
  assert.deepEqual(ran, [], 'the other process may still be at it')
  clock.now += 20_000
  await next.jobs.run()
  assert.deepEqual(ran, [{ post: 7 }], 'nobody asked for it again')
  assert.equal(job(next), undefined)
})

test('a job that brings its process down leaves more time after each fall', async () => {
  const { clock, start } = place()
  const first = start()
  first.jobs.add('work', 'work', clock.now)
  dies(first)
  clock.now += 20_000
  dies(start())
  const third = start()
  let ran = 0
  third.jobs.on('work', () => void ran++)
  clock.now += 20_000
  await third.jobs.run()
  assert.equal(ran, 0)
  clock.now += MINUTE
  await third.jobs.run()
  assert.equal(ran, 1)
})

test('a job that takes long stays with its process, and what somebody asks for meanwhile is done afterwards', async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { clock, start } = place()
  const [mine, other] = [start(), start()]
  let finish = () => {}
  let twice = 0
  mine.jobs.on('work', () => new Promise<void>((done) => (finish = done)))
  other.jobs.on('work', () => void twice++)
  mine.jobs.add('work', 'work', clock.now)
  const running = mine.jobs.run()
  for (let i = 0; i < 60; i++) {
    clock.now += 5000
    t.mock.timers.tick(5000)
    await other.jobs.run()
  }
  assert.equal(twice, 0, 'nobody else starts it while it runs')
  other.jobs.add('work', 'work', clock.now + MINUTE)
  finish()
  await running
  assert.deepEqual([job(mine)?.run_at, job(mine)?.lease_until], [clock.now + MINUTE, 0])
})

test('a process that stood still for long does not close a job that another one has taken over', async () => {
  const { clock, start } = place()
  const [asleep, awake] = [start(), start()]
  let wake = () => {}
  asleep.jobs.on('work', () => new Promise<void>((done) => (wake = done)))
  awake.jobs.on('work', () => new Promise<number>((done) => setTimeout(() => done(clock.now + HOUR), 20)))
  asleep.jobs.add('work', 'work', clock.now)
  const late = asleep.jobs.run()
  clock.now += 20_000
  const taken = awake.jobs.run()
  wake()
  await late
  assert.ok(job(awake)!.lease_until > clock.now, 'it still belongs to the one that works on it')
  await taken
  assert.deepEqual([job(awake)?.run_at, job(awake)?.lease_until], [clock.now + HOUR, 0])
})

test('a process that has to end finishes its job, starts no other one, and leaves nothing locked', async () => {
  const { clock, start } = place()
  const [old, next] = [start(), start()]
  const ran: string[] = []
  const work = (name: string) => async () => (await new Promise((done) => setTimeout(done, 20)), void ran.push(name))
  old.jobs.on('work', work('old'))
  next.jobs.on('work', work('next'))
  old.jobs.add('work', 'first', clock.now - 2)
  old.jobs.add('work', 'second', clock.now - 1)
  void old.jobs.run()
  await old.jobs.stop()
  assert.deepEqual(ran, ['old'])
  await next.jobs.run()
  assert.deepEqual(ran, ['old', 'next'])

  // One that takes too long is cut off, and the next process does it again at once.
  const slow = start()
  slow.jobs.on('work', never)
  slow.jobs.add('work', 'third', clock.now)
  void slow.jobs.run()
  await slow.jobs.stop(10)
  await next.jobs.run()
  assert.deepEqual(ran, ['old', 'next', 'next'])
})

test('when the data cannot be written, the timer makes longer and longer breaks, and goes on as soon as it can', async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { clock, start } = place()
  const app = start()
  // The timer sleeps in the tests, so this one says that it is the real thing.
  app.config.mode = 'demo'
  const said: string[] = []
  app.log = (_, message) => void said.push(message)
  let ran = 0
  app.jobs.on('work', () => void ran++)
  app.jobs.recurring.length = 0
  app.jobs.wake()
  app.jobs.add('work', 'work', clock.now)
  const write = app.db.tx
  app.db.tx = () => {
    throw new Error('database or disk is full')
  }
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 1000) {
      clock.now += 1000
      t.mock.timers.tick(1000)
      for (let i = 0; i < 10; i++) await Promise.resolve()
    }
  }
  await pass(HOUR)
  assert.ok(said.length >= 5 && said.length <= 12, `${said.length} lines in an hour`)
  assert.equal(ran, 0)
  app.db.tx = write
  await pass(10 * MINUTE)
  assert.equal(ran, 1, 'there is room again, and nobody had to press anything')
  app.jobs.add('work', 'work', clock.now)
  await pass(1000)
  assert.equal(ran, 2, 'and the breaks are forgotten')
})

const portOf = (server: Server) => (server.address() as AddressInfo).port
const open = async (server: Server) => (await once(server.listen(0, '127.0.0.1'), 'listening'), server)

test('an update ends the server only after its job is written down', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const [release, home] = [join(temporary, 'release'), join(temporary, 'data')]
  mkdirSync(join(release, 'dist'), { recursive: true })
  cpSync(join(root, 'server.js'), join(release, 'server.js'))
  writeFileSync(join(release, 'dist/server.mjs'), `export { start } from ${JSON.stringify(new URL('../../server/main.ts', import.meta.url).href)}\n`)
  // Reading Executive is the first thing that a new dashboard does. This Executive needs a moment, and then says no.
  const executive = await open(createServer((_, res) => void setTimeout(() => res.writeHead(403).end('{}'), 400)))
  const spare = await open(createServer())
  const port = portOf(spare)
  spare.close()
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
    cwd: release,
    env: { PATH: process.env.PATH, PORT: String(port), APP_MODE: 'local', APP_HOME: home, EXECUTIVE_URL: `http://127.0.0.1:${portOf(executive)}`, EXECUTIVE_READ_TOKEN: 'reading' },
    stdio: 'ignore',
  })
  const soon = { signal: AbortSignal.timeout(20_000) }
  try {
    const asked = once(executive, 'request', soon)
    // The first visit wakes the background work.
    while (!(await fetch(`http://127.0.0.1:${port}/api/me`, soon).then(() => true, (error) => soon.signal.aborted && assert.fail(error)))) await new Promise((done) => setTimeout(done, 50))
    await asked
    child.kill('SIGTERM')
    assert.deepEqual(await once(child, 'exit', soon), [0, null])
    const db = openDb(join(home, 'marketing.sqlite'))
    const { run_at, lease_until } = db.get("SELECT * FROM jobs WHERE key='executive.sync'")!
    assert.equal(lease_until, 0)
    assert.ok(run_at < Date.now() + HOUR, 'the next process goes on with it soon')
    assert.equal(db.get("SELECT count(*) AS n FROM sync_runs WHERE state='running'")!.n, 0, 'what the run found out is written down')
    db.close()
  } finally {
    child.kill('SIGKILL')
    executive.closeAllConnections()
    executive.close()
  }
})
