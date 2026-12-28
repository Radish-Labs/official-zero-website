import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed, PASSWORD } from '../../dev/seed/kit.ts'
import { serve } from '../../server/core/http.ts'

/**
 * Walks over every address the server knows. A new feature is covered the moment it registers its routes, so nobody has to remember
 * to write this test again.
 */
const home = mkdtempSync(join(tmpdir(), 'zfm-isolation-'))
const kit = await openSeed({ APP_MODE: 'demo', APP_HOME: home, APP_ORIGIN: 'http://localhost:1', APP_WEB: home }, Date.UTC(2026, 11, 28, 3))
kit.release()
const { app } = kit
app.jobs.wake = () => {}
app.log = () => {}
const server = createServer((req, res) => void serve(app, req, res))
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
test.after(() => {
  server.close()
  rmSync(home, { recursive: true, force: true })
})

const own = { Origin: base, 'X-ZFM': '1', 'Content-Type': 'application/json' }
async function cookieOf(login: string) {
  const res = await fetch(base + '/api/sign-in', { method: 'POST', headers: own, body: JSON.stringify({ login, password: PASSWORD }) })
  assert.equal(res.status, 200, `${login} cannot sign in: ${await res.clone().text()}`)
  return res.headers.get('set-cookie')!.split(';')[0]
}
const filled = (pattern: string, brand: string) => pattern.replace(':brand', brand).replace(/:[a-z]+/gi, 'xx_0000000000000000')
const ask = (method: string, path: string, headers: Record<string, string>) =>
  fetch(base + path, { method, headers, body: method === 'GET' || method === 'DELETE' ? undefined : '{}' })

const brandRoutes = app.router.routes.filter((r) => r.pattern.startsWith('/api/b/:brand'))
const closed = app.router.routes.filter((r) => r.access !== 'public')

test('nobody gets in without signing in', async () => {
  assert.ok(brandRoutes.length > 20)
  for (const route of closed) {
    const res = await ask(route.method, filled(route.pattern, 'zero'), own)
    assert.equal(res.status, 401, `${route.method} ${route.pattern} answered ${res.status}`)
  }
})

test('a person of one brand gets nothing from another brand', async () => {
  const cookie = await cookieOf('wulan') // Jenang Gemi, manager with profit
  for (const route of brandRoutes) {
    for (const brand of ['zero', 'zfit', 'other', 'ZERO']) {
      const res = await ask(route.method, filled(route.pattern, brand), { ...own, Cookie: cookie })
      const answer = await res.text()
      // Exactly the answer for a brand that does not exist, so nobody can find out which brands there are.
      assert.deepEqual([res.status, JSON.parse(answer)], [404, { error: 'This brand is not here any more.', vars: {}, code: 'missing' }], `${route.method} ${route.pattern} for ${brand} answered ${res.status} ${answer.slice(0, 200)}`)
    }
  }
})

test('a creator cannot approve, manage or see profit', async () => {
  const cookie = await cookieOf('putri') // ZERO, creator
  for (const route of brandRoutes.filter((r) => ['approve', 'manage', 'profit'].includes(r.access))) {
    const res = await ask(route.method, filled(route.pattern, 'zero'), { ...own, Cookie: cookie })
    assert.equal(res.status, 403, `${route.method} ${route.pattern} (${route.access}) answered ${res.status}`)
  }
})

test('a change from another website is refused, also with a valid cookie', async () => {
  const cookie = await cookieOf('sari')
  for (const route of closed.filter((r) => r.method !== 'GET')) {
    const path = filled(route.pattern, 'zero')
    const foreign = await ask(route.method, path, { Origin: 'https://example.com', 'X-ZFM': '1', 'Content-Type': 'application/json', Cookie: cookie })
    assert.equal(foreign.status, 403, `${route.method} ${route.pattern} accepted another website`)
    const plain = await ask(route.method, path, { Origin: base, 'Content-Type': 'application/json', Cookie: cookie })
    assert.equal(plain.status, 403, `${route.method} ${route.pattern} works without the header that a form cannot send`)
  }
})

test('leaving a team works at once, not at the next sign-in', async () => {
  const cookie = await cookieOf('rani') // ZFIT, creator
  assert.equal((await ask('GET', '/api/b/zfit/counts', { Cookie: cookie })).status, 200)
  app.db.run("DELETE FROM memberships WHERE user_id=(SELECT id FROM users WHERE login='rani')")
  assert.equal((await ask('GET', '/api/b/zfit/counts', { Cookie: cookie })).status, 404)
})
