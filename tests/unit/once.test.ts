import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { Browser, openWorld } from './agents.kit.ts'
import { booksOf } from './books.kit.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'

/** Sent twice, done once: what happens when the answer to a change gets lost and somebody presses again. */
const world = await openWorld()
const { app } = world.kit
const { db } = app
after(() => world.close())
app.jobs.wake = () => {}
const [owner, sari, putri] = await Promise.all(['owner', 'sari', 'putri'].map((login) => Browser.as(world, login)))

/** How many rows each table has. The kept answers themselves do not count, and neither does what only counts attempts. */
const rows = () =>
  Object.fromEntries(
    db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('answers', 'limits', 'pulses')").map(({ name }) => [name, db.get(`SELECT count(*) AS n FROM ${name}`)!.n]),
  )
const total = () => Object.values(rows()).reduce((sum: number, n) => sum + n, 0)
let made = 0
const newKey = () => `key-${++made}`
const once = async (who: Browser, method: string, path: string, body: unknown, key: string) => {
  const res = await who.send(method, path, body, { 'X-ZFM-Once': key })
  return { status: res.status, body: await res.json() }
}

const draft = { posts: [{ accountId: 'ac_zero_ig', caption: 'Teh lemon untuk siang yang panas' }], submit: false }
const campaign = await owner.json('POST', '/api/b/zero/campaigns', { name: 'Segar tanpa gula', start: true })
const post = (await owner.json('POST', '/api/b/zero/posts', draft)).ids[0]
const page = await owner.json('POST', '/api/b/zero/pages', { kind: 'landing', template: 'launch', title: 'Kopi susu' })
const order = booksOf(() => world.kit)
order.executive('2026-12-01')
order.sold('2026-12-20', 90_000)

test('every place that makes something new does it once for each key, and says the same again', async () => {
  const places: [string, unknown][] = [
    ['/posts', draft],
    [`/posts/${post}/copy`, { accountIds: ['ac_zero_fb'], sameSet: true }],
    ['/campaigns', { name: 'Ramadan tanpa gula', landing: { kind: 'url', url: '/' }, links: [{ placement: 'email' }] }],
    [`/campaigns/${campaign.campaign.id}/links`, { links: [{ placement: 'print', label: 'Kartu di paket', to: { kind: 'url', url: '/' } }] }],
    ['/pages', { kind: 'landing', template: 'launch', title: 'Paket hemat' }],
    ['/pages', { kind: 'landing', from: page.id, title: 'Kopi susu (salinan)' }],
    ['/live', { accountId: 'ac_zero_tt', title: 'Live sore', startsAt: world.clock.now + DAY, minutes: 45 }],
    ['/analytics/numbers', { accountId: 'ac_zero_ig', day: '2026-12-20', values: { followers: 5200, views: 900 } }],
    ['/metrics', { name: 'Simpan per tayangan', formula: 'saves / views' }],
    ['/accounts', { platform: 'instagram', handle: 'zerofoods.kopi' }],
    ['/team', { name: 'Cici', login: 'cici', role: 'creator' }],
    ['/profit/credit', { order: 'O-1', campaignId: campaign.campaign.id, note: 'Kode promo di chat' }],
  ]
  for (const [path, body] of places) {
    const key = newKey()
    const before = total()
    const first = await once(owner, 'POST', `/api/b/zero${path}`, body, key)
    assert.equal(first.status, 200, `${path}: ${JSON.stringify(first.body)}`)
    const then = rows()
    assert.ok(total() > before, `${path} made something`)
    const second = await once(owner, 'POST', `/api/b/zero${path}`, body, key)
    assert.deepEqual(second, first, `${path} says the same again`)
    assert.deepEqual(rows(), then, `${path} made nothing more`)
  }
})

test('a file with numbers comes in once, and its answer still says which numbers it brought', async () => {
  const send = (path: string, settings: object, headers: Record<string, string>) =>
    fetch(`${world.origin}/api/b/zero/analytics/imports${path}?name=tiktok.csv&settings=${encodeURIComponent(JSON.stringify(settings))}`, {
      method: 'POST',
      headers: { Cookie: owner.cookie, Origin: world.origin, 'X-ZFM': '1', ...headers },
      body: 'Date,Video views\n2026-12-02,900\n2026-12-03,1100\n',
    }).then(async (res) => ({ status: res.status, body: await res.json() }))
  const look = await send('/look', { accountId: 'ac_zero_tt' }, {})
  const [first, second] = [await send('', look.body.settings, { 'X-ZFM-Once': 'the-file' }), await send('', look.body.settings, { 'X-ZFM-Once': 'the-file' })]
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.deepEqual(second, first)
  assert.equal((await send('', look.body.settings, {})).body.error, 'All of these numbers are already here.', 'without a key the same file is refused, as before')
})

test('two at the same moment are one, and the second waits for the answer of the first', async () => {
  let go = () => {}
  const wait = new Promise<void>((done) => (go = done))
  let runs = 0
  app.router.post('/api/test/slow', 'person', async () => {
    runs++
    await wait
    return { run: runs }
  })
  const both = [1, 2].map(() => once(sari, 'POST', '/api/test/slow', {}, 'the-same'))
  await new Promise((done) => setTimeout(done, 60))
  go()
  assert.deepEqual((await Promise.all(both)).map((one) => one.body), [{ run: 1 }, { run: 1 }])
  assert.equal(runs, 1)
})

test('another key, another person and no key are something else', async () => {
  const before = db.get('SELECT count(*) AS n FROM posts')!.n
  const ids = [
    await once(owner, 'POST', '/api/b/zero/posts', draft, 'mine'),
    await once(owner, 'POST', '/api/b/zero/posts', draft, 'mine-too'),
    await once(putri, 'POST', '/api/b/zero/posts', draft, 'mine'),
    { body: await putri.json('POST', '/api/b/zero/posts', draft) },
  ].map((one) => one.body.ids[0])
  assert.equal(new Set(ids).size, 4)
  assert.equal(db.get('SELECT count(*) AS n FROM posts')!.n, before + 4)
})

test('who may not do it any more gets no old answer', async () => {
  const first = await once(putri, 'POST', '/api/b/zero/posts', draft, 'before-she-left')
  assert.equal(first.status, 200)
  await sari.json('DELETE', '/api/b/zero/team/us_putri')
  const second = await once(putri, 'POST', '/api/b/zero/posts', draft, 'before-she-left')
  assert.ok([401, 404].includes(second.status), JSON.stringify(second))
  db.run("INSERT OR IGNORE INTO memberships (user_id, brand_id, role, profit, created_at) VALUES ('us_putri', 'zero', 'creator', 0, 0)")
})

test('a change that names its version is no fight with oneself when its answer got lost', async () => {
  const id = (await sari.json('POST', '/api/b/zero/posts', draft)).ids[0]
  const { version } = await sari.json('GET', `/api/b/zero/posts/${id}`)
  const change = { version, caption: 'Teh lemon, tanpa gula' }
  const first = await once(sari, 'PATCH', `/api/b/zero/posts/${id}`, change, 'new-words')
  assert.deepEqual(await once(sari, 'PATCH', `/api/b/zero/posts/${id}`, change, 'new-words'), first)
  assert.equal((await sari.json('GET', `/api/b/zero/posts/${id}`)).version, first.body.version)
  assert.equal((await sari.send('PATCH', `/api/b/zero/posts/${id}`, change)).status, 409, 'somebody else with the old version is still told')
  // A page is saved every few seconds while somebody writes, so only the newest answer stays.
  const kept = () => db.get('SELECT count(*) AS n FROM answers')!.n
  const before = kept()
  for (const words of ['Teh', 'Teh lemon', 'Teh lemon dingin']) {
    const now = await sari.json('GET', `/api/b/zero/posts/${id}`)
    await once(sari, 'PATCH', `/api/b/zero/posts/${id}`, { version: now.version, caption: words }, newKey())
  }
  assert.equal(kept(), before)
})

test('a refusal is not kept: what was missing may be there now', async () => {
  const early = await once(sari, 'POST', '/api/b/zero/team', { name: 'Eko', login: 'putri', role: 'viewer' }, 'eko')
  assert.equal(early.status, 409)
  db.run("UPDATE users SET login='putri.lama' WHERE id='us_putri'")
  const later = await once(sari, 'POST', '/api/b/zero/team', { name: 'Eko', login: 'putri', role: 'viewer' }, 'eko')
  assert.equal(later.status, 200, JSON.stringify(later.body))
  assert.match(later.body.link, /\/join\//)
})

test('nobody can read an invitation in the table, and after a day nothing is left of it', async () => {
  const { body } = await once(sari, 'POST', '/api/b/zero/team', { name: 'Dewi', login: 'dewi', role: 'viewer' }, 'dewi')
  const kept = db.all('SELECT * FROM answers')
  assert.ok(kept.length > 10)
  assert.equal(JSON.stringify(kept).includes(body.link.split('/join/')[1]), false)
  assert.equal(JSON.stringify(kept).includes('dewi'), false)
  const clean = async () => {
    app.jobs.add('upkeep.answers', 'upkeep.answers', 0)
    await app.jobs.run()
  }
  world.clock.now += DAY
  await clean()
  assert.deepEqual(await once(sari, 'POST', '/api/b/zero/team', { name: 'Dewi', login: 'dewi', role: 'viewer' }, 'dewi').then((one) => one.body), body, 'for a day the page may still ask')
  world.clock.now += 2 * HOUR
  await clean()
  assert.equal(db.get('SELECT count(*) AS n FROM answers')!.n, 0)
})

test('work that was cut off in the middle is not done a second time without asking', async () => {
  const send = () => once(sari, 'POST', '/api/b/zero/posts', draft, 'cut-off')
  await send()
  // As if the process had ended before it could write down the answer.
  db.run('UPDATE answers SET answer=NULL WHERE rowid=(SELECT max(rowid) FROM answers)')
  const before = rows()
  assert.deepEqual(await send().then(({ status, body }) => [status, body.code]), [409, 'running'], 'another process may still be at work')
  world.clock.now += 3 * MINUTE
  assert.deepEqual(await send().then(({ status, body }) => [status, body.code]), [409, 'unsure'])
  assert.deepEqual(rows(), before)
})

/* ---- The page ---- */

test('the page keeps the key until an answer comes, also over a reload, and takes a new one for something new', async () => {
  const store = new Map<string, string>()
  const seen: { path: string; key: string | null }[] = []
  /** What the line does with the next request. */
  let line: 'answers' | 'loses the answer' | 'breaks off' | { status: number; body: string } = 'answers'
  const real = globalThis.fetch
  const page = {
    window: new EventTarget(),
    document: { documentElement: { lang: 'en' } },
    localStorage: { getItem: (name: string) => store.get(name) ?? null, setItem: (name: string, value: string) => void store.set(name, value), removeItem: (name: string) => void store.delete(name) },
    fetch: async (path: string, init: RequestInit) => {
      seen.push({ path, key: new Headers(init.headers).get('x-zfm-once') })
      if (line === 'loses the answer') throw new TypeError('Failed to fetch')
      if (line === 'breaks off') return new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }))
      return line === 'answers' ? new Response('{"ok":true}') : new Response(line.body, { status: line.status })
    },
  }
  Object.assign(globalThis, page)
  try {
    const { api, make, send } = await import('../../client/app/api.ts')
    const press = async (what: () => Promise<unknown>, does: typeof line = 'answers') => {
      line = does
      await what().catch(() => {})
      return seen.at(-1)!.key
    }
    const post = (caption: string, draft = 'draft-1') => () => make('/api/b/zero/posts', { posts: [{ caption }] }, draft)

    const key = await press(post('Teh lemon'), 'loses the answer')
    assert.ok(key)
    assert.equal(await press(post('Teh lemon'), 'breaks off'), key, 'half an answer is none')
    assert.equal(await press(post('Teh lemon'), { status: 504, body: '<html>Gateway time-out</html>' }), key, 'a proxy knows nothing')
    assert.equal(await press(post('Teh lemon'), { status: 401, body: '{"error":"Sign in to continue."}' }), key, 'signing in again comes first')
    assert.equal(await press(post('Teh lemon'), { status: 409, body: '{"error":"This is still being saved. Wait a moment, then try again.","code":"running"}' }), key)
    assert.ok(![...store.values()].join().includes('Teh lemon'), 'what somebody wrote is not kept here')
    assert.notEqual(await press(post('Teh lemon dingin'), 'loses the answer'), key, 'something else was written')
    assert.equal(await press(post('Teh lemon'), 'loses the answer'), key, 'and now the old words stand there again')
    // Meanwhile another post is written and approved. The first draft still waits.
    assert.notEqual(await press(post('Kopi susu', 'draft-2')), key)
    await press(() => send('POST', '/api/b/zero/posts/po_1/approve', { version: 3 }))
    assert.equal(await press(post('Teh lemon')), key, 'this time the answer comes')
    assert.notEqual(await press(post('Teh lemon')), key, 'so the same again is a second post')
    assert.deepEqual(JSON.parse([...store.values()][0]), [])

    // The post was there after all, and somebody deleted it to go on with the draft.
    const gone = await press(post('Es kopi'), 'loses the answer')
    await press(() => send('DELETE', '/api/b/zero/posts/po_2?version=1'))
    assert.notEqual(await press(post('Es kopi')), gone)
    // An order was given to a campaign, taken back, and given again.
    const credit = () => make('/api/b/zero/profit/credit', { order: 'O-1', campaignId: 'ca_1', note: 'Promo' })
    const given = await press(credit, 'loses the answer')
    await press(() => send('POST', '/api/b/zero/profit/credit/undo', { order: 'O-1' }))
    assert.notEqual(await press(credit), given)

    // A page saves itself while somebody writes, and that says nothing about the copy of it that they asked for.
    const copy = () => make('/api/b/zero/pages', { kind: 'landing', from: 'pg_1', title: 'Teh (copy)' })
    const copied = await press(copy, 'loses the answer')
    await press(() => send('PATCH', '/api/b/zero/pages/pg_1', { version: 7, title: 'Teh lemon' }))
    assert.equal(await press(copy, 'loses the answer'), copied)
    // It was there after all, and somebody deleted it.
    await press(() => send('DELETE', '/api/b/zero/pages/pg_2?version=1'))
    assert.notEqual(await press(copy), copied)

    const change = () => send('PATCH', '/api/b/zero/posts/po_1', { version: 4, caption: 'Teh' })
    assert.equal(await press(change, 'loses the answer'), await press(change))
    assert.equal(await press(() => send('POST', '/api/b/zero/accounts/ac_1/auto-publish', { on: false }), 'loses the answer'), null, 'a switch may be pressed twice')
    assert.equal(await press(() => api('/api/b/zero/live/lv_1/look', { body: { auto: true } })), null)
    // Nothing of what waits is older than a day.
    const old = await press(post('Sirup'), 'loses the answer')
    const now = Date.now
    Date.now = () => now() + DAY + 1
    assert.notEqual(await press(post('Sirup')), old)
    Date.now = now
  } finally {
    globalThis.fetch = real
  }
})

test('everything that the page sends without a key may safely arrive twice', () => {
  // Each of these sets something, asks again or takes something back, so doing it twice changes no more than doing it once. The first one
  // names its version a line above.
  const TWICE_IS_FINE = [
    '/posts/…/…', '/team/…/link', '/api/agents/allow', '/api/agents/deny', '/posts/…/restore', '/posts/schedule', '/accounts/…/auto-publish', '/connections/…/test', '/profit/credit/undo', '/profit/refresh',
    '/live/…/…', '/live/…/tick', '/live/…/key', '/live/connections', '/live/connections/…/check', '/live/connections/…/choose', '/pages/…/restore', '/pages/…/preview', '/analytics/read',
  ]
  const found = new Set<string>()
  const folder = new URL('../../client/', import.meta.url)
  for (const file of readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name)))
    for (const [line, , , address] of readFileSync(new URL(file, folder), 'utf8').matchAll(/\bsend(<[^\n]*?>)?\('POST', (at\()?[`']([^`']+)[`'].*/g))
      if (!/version/.test(line)) found.add(address.replace(/\$\{[^}]*\}/g, '…'))
  assert.ok(found.size > 10, 'the search works')
  assert.deepEqual([...found].filter((address) => !TWICE_IS_FINE.includes(address)), [], 'whatever makes something new uses make()')
})
