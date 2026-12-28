import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { Browser, openWorld } from './agents.kit.ts'

/** What the web server itself does with every request, whatever address it is for. */
const world = await openWorld()
after(() => world.close())
const { app } = world.kit
const lines: string[] = []
app.log = (_level, message, error) => void lines.push(`${message} ${error instanceof Error ? error.message : ''}`)

test('a body that is no list of fields is a wrong request, everywhere', async () => {
  const owner = await Browser.as(world, 'owner')
  const { link } = await owner.json('POST', '/api/b/zero/team', { login: 'cici', name: 'Cici', role: 'creator' })
  const places: [Browser, string, string][] = [
    [new Browser(world), 'POST', '/api/sign-in'],
    [new Browser(world), 'POST', '/api/set-up'],
    [new Browser(world), 'POST', '/api/recover'],
    [new Browser(world), 'POST', `/api/join/${link.split('/join/')[1]}`],
    [owner, 'PATCH', '/api/me'],
    [owner, 'POST', '/api/b/zero/team'],
    [owner, 'PATCH', '/api/b/zero/team/us_putri'],
    [owner, 'POST', '/api/b/zero/posts'],
    [owner, 'POST', '/api/b/zero/pages'],
  ]
  for (const [person, method, path] of places)
    for (const body of [null, [], 5, 'text', true]) {
      const res = await person.send(method, path, body)
      assert.equal(res.status, 400, `${method} ${path.slice(0, 30)} with ${JSON.stringify(body)}`)
      assert.equal((await res.json()).error, 'That could not be read. Reload the page and try again.')
    }
  assert.deepEqual(lines, [], 'nothing of this is a fault of the server')
  assert.equal((await new Browser(world).send('GET', `/api/join/${link.split('/join/')[1]}`)).status, 200, 'the invitation still works')
})

test('the log names the kind of address, because an address can be a secret', async () => {
  const secret = 'k7m2qd9xw4hs'
  app.router.get('/api/test/fails/:token', 'public', () => {
    throw new Error('a fault')
  })
  const clock = Date.now
  app.router.get('/api/test/slow/:token', 'public', () => {
    Date.now = () => clock() + 5000
    return { ok: true }
  })
  try {
    assert.equal((await fetch(`${world.origin}/api/test/fails/${secret}`)).status, 500)
    assert.equal((await fetch(`${world.origin}/api/test/slow/${secret}`)).status, 200)
  } finally {
    Date.now = clock
  }
  assert.match(lines[0], /^GET \/api\/test\/fails\/:token a fault/)
  assert.match(lines[1], /^slow GET \/api\/test\/slow\/:token \d+ms/)
  // The page for an invitation has the secret in its address too, and it is no route.
  app.config.webDir = '/nowhere'
  await fetch(`${world.origin}/join/${secret}`)
  assert.match(lines[2], /^GET \/join /)
  assert.equal(lines.join().includes(secret), false, lines.join('\n'))
})
