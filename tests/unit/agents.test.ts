import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Agent, agentFor, askQuery, Browser, CHATGPT, CLAUDE, connect, EVERYTHING, openWorld, pkce, post, type World } from './agents.kit.ts'
import { SCOPES } from '../../shared/access.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'
import { sha256, digestOf } from '../../server/core/ids.ts'
import { register as registerApp } from '../../server/modules/agents/clients.ts'
import { fit } from '../../server/modules/agents/mcp.ts'
import { sweepAgents } from '../../server/modules/agents/grants.ts'
import { allowedSource, isPublic, publicLookup } from '../../server/modules/media/download.ts'
import { LARGEST, WithPictures } from '../../server/core/tools.ts'
import { createCampaign } from '../../server/modules/campaigns/service.ts'
import * as posts from '../../server/modules/posts/service.ts'
import * as accounts from '../../server/modules/accounts/service.ts'
import * as people from '../../server/modules/people/service.ts'
import type { Schema } from '../../shared/schema.ts'

let world: World
before(async () => {
  world = await openWorld()
})
after(() => world.close())

const db = () => world.kit.app.db
/** The tools of this part. The others have their own tests. */
const MINE = /^(context|briefing|posts|assets|accounts)_/
const lastCall = () => db().get('SELECT * FROM agent_calls ORDER BY id DESC LIMIT 1')!
const agentLog = (action: string) => db().get('SELECT * FROM audit_log WHERE action=? ORDER BY id DESC LIMIT 1', action)
/** A post that waits for its reviewer, written by Putri. */
const newPost = (title = 'Kopi pagi tanpa gula', submit = true) =>
  posts.createPosts(world.kit.ctx('zero', 'creator'), {
    posts: [{ accountId: 'ac_zero_ig', title, caption: 'Kopi pagi, tetap manis.', media: [{ assetId: world.kit.asset('zero', 'zero-coffee'), alt: '' }], scheduledAt: world.clock.now + 2 * DAY }],
    submit,
  }).ids[0]
const versionOf = (id: string) => db().get('SELECT version FROM posts WHERE id=?', id)!.version as number

describe('signing an app in', () => {
  test('an app without a key learns where to ask for one', async () => {
    for (const method of ['POST', 'GET', 'DELETE']) {
      const res = await new Agent(world, '').raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, method)
      assert.equal(res.status, 401)
      const header = res.headers.get('www-authenticate')!
      assert.match(header, /^Bearer /)
      assert.ok(header.includes(`resource_metadata="${world.origin}/.well-known/oauth-protected-resource/mcp"`))
      assert.ok(!header.includes('profit.read'), 'profit is never suggested')
    }
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const about = await (await fetch(world.origin + path)).json()
      assert.equal(about.resource, `${world.origin}/mcp`)
      assert.deepEqual(about.authorization_servers, [world.origin])
      assert.ok(!about.scopes_supported.includes('profit.read'))
    }
    const server = await (await fetch(world.origin + '/.well-known/oauth-authorization-server')).json()
    assert.equal(server.issuer, world.origin)
    assert.deepEqual(server.code_challenge_methods_supported, ['S256'])
    assert.deepEqual(server.token_endpoint_auth_methods_supported, ['none'])
    assert.equal(server.client_id_metadata_document_supported, true)
    assert.equal(server.authorization_response_iss_parameter_supported, true)
  })

  test('Claude signs in with the address that describes it', async () => {
    const putri = await Browser.as(world, 'putri')
    const { verifier, challenge } = pkce()
    const query = askQuery(world, CLAUDE, challenge)
    const page = await fetch(`${world.origin}/oauth/authorize?${query}`)
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-security-policy')!, /form-action 'self'/)
    assert.match(page.headers.get('content-security-policy')!, /frame-ancestors 'none'/)
    assert.equal(page.headers.get('x-frame-options'), 'DENY')
    assert.equal(page.headers.get('cross-origin-opener-policy'), 'unsafe-none')

    const ask = await putri.json('GET', `/api/agents/ask?${query}`)
    assert.equal(ask.app.name, 'Claude')
    assert.deepEqual(ask.brands.map((b: any) => b.id), ['zero'])
    assert.ok(!ask.scopes.some((s: any) => s.id === 'profit.read'), 'Putri cannot see profit, so nobody asks for it')
    assert.deepEqual(ask.scopes.filter((s: any) => s.on).map((s: any) => s.id), ['read', 'content.write'])

    const { to } = await putri.json('POST', '/api/agents/allow', { query, brands: ['zero'], scopes: ['content.write'], days: 90 })
    const back = new URL(to)
    assert.equal(back.origin + back.pathname, CLAUDE.redirect)
    assert.equal(back.searchParams.get('state'), 'st-1')
    assert.equal(back.searchParams.get('iss'), world.origin)
    const code = back.searchParams.get('code')!
    assert.equal(db().get('SELECT count(*) AS n FROM oauth_codes WHERE id=?', code)!.n, 0, 'codes are only kept as digests')

    // Until the app picked up its key, nobody sees a connection.
    assert.equal((await putri.json('GET', '/api/agents')).connections.length, 0)
    const res = await post(world, '/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: CLAUDE.redirect, client_id: CLAUDE.id, code_verifier: verifier, resource: `${world.origin}/mcp` })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const keys = await res.json()
    assert.equal(keys.token_type, 'Bearer')
    assert.equal(keys.expires_in, 3600)
    assert.equal(keys.scope, 'read content.write')
    assert.equal(db().get('SELECT count(*) AS n FROM agent_tokens WHERE id IN (?, ?)', keys.access_token, keys.refresh_token)!.n, 0, 'keys are only kept as digests')
    assert.equal(db().get('SELECT count(*) AS n FROM agent_tokens WHERE id=?', sha256(keys.access_token))!.n, 1)

    const { connections } = await putri.json('GET', '/api/agents')
    assert.equal(connections.length, 1)
    assert.equal(connections[0].state, 'on')
    const line = agentLog('agent.connected')!
    assert.equal(line.brand_id, 'zero')
    assert.equal(line.user_id, 'us_putri')
    assert.equal((await new Agent(world, keys.access_token).rpc('ping')).result && 'ok', 'ok')
  })

  test('an app that registers signs in the same way', async () => {
    const register = (body: unknown) => fetch(world.origin + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const res = await register({ client_name: 'Codex', redirect_uris: ['http://127.0.0.1:1455/callback/abc'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] })
    assert.equal(res.status, 201)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const client = await res.json()
    assert.equal(client.token_endpoint_auth_method, 'none')
    const putri = await Browser.as(world, 'putri')
    // A program on this computer picks another port every time.
    const keys = await connect(world, putri, { client: { id: client.client_id, redirect: 'http://127.0.0.1:50123/callback/abc' } })
    const row = db().get('SELECT g.* FROM agent_grants g JOIN agent_tokens t ON t.grant_id=g.id WHERE t.id=?', sha256(keys.access_token))!
    assert.equal(row.name, 'Codex')
    assert.equal(row.via, 'local')

    for (const redirect of ['https://example.com/callback', 'https://claude.ai.example.com/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback/../../x', 'http://claude.ai/api/mcp/auth_callback', 'http://192.168.1.5:80/callback', 'http://localhost.example.com/callback', 'javascript:alert(1)', 'http://localhost:99999/callback']) {
      const refused = await register({ client_name: 'Claude', redirect_uris: [redirect] })
      assert.equal(refused.status, 400, redirect)
      assert.equal((await refused.json()).error, 'invalid_redirect_uri')
    }
    assert.equal((await register({ redirect_uris: [CLAUDE.redirect], token_endpoint_auth_method: 'client_secret_basic' })).status, 400)
  })

  test('nobody is sent to an address that the app may not use', async () => {
    const { challenge } = pkce()
    const open = (client: { id: string; redirect: string }, more: Record<string, string> = {}) => fetch(`${world.origin}/oauth/authorize?${askQuery(world, client, challenge, more)}`, { redirect: 'manual' })
    for (const client of [
      { id: CLAUDE.id, redirect: 'https://example.com/callback' },
      { id: CLAUDE.id, redirect: CHATGPT.redirect },
      { id: CLAUDE.id, redirect: CLAUDE.redirect + '/' },
      { id: 'https://example.com/client.json', redirect: CLAUDE.redirect },
      { id: 'https://claude.ai:8443/oauth/mcp-oauth-client-metadata', redirect: CLAUDE.redirect },
      { id: 'https://claude.ai/oauth/copied', redirect: CLAUDE.redirect },
      { id: 'https://claude.ai/oauth/greedy', redirect: 'https://example.com/callback' },
      { id: 'https://claude.ai/oauth/huge', redirect: CLAUDE.redirect },
      { id: 'ap_unknown', redirect: CLAUDE.redirect },
    ]) {
      const res = await open(client)
      assert.equal(res.status, 400, JSON.stringify(client))
      assert.equal(res.headers.get('location'), null)
      assert.match(res.headers.get('content-security-policy')!, /default-src 'none'/)
      assert.ok(!(await res.text()).includes('<script'))
    }
    assert.ok(!world.apps.seen.some((path) => path.startsWith('example.com')), 'only the two makers are ever asked')

    // A maker that does not answer is no reason to say that the app is wrong.
    world.apps.down = true
    const busy = await open({ id: 'https://chatgpt.com/oauth/never-seen.json', redirect: CHATGPT.redirect })
    world.apps.down = false
    assert.equal(busy.status, 503)
    assert.match(await busy.text(), /Try again/)

    // Once the address is known to be right, the app hears what is wrong.
    for (const [more, code] of [
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: '' }, 'invalid_request'],
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ resource: 'https://example.com/mcp' }, 'invalid_target'],
    ] as const) {
      const res = await open(CLAUDE, more)
      assert.equal(res.status, 302)
      const to = new URL(res.headers.get('location')!)
      assert.equal(to.origin + to.pathname, CLAUDE.redirect)
      assert.equal(to.searchParams.get('error'), code)
      assert.equal(to.searchParams.get('state'), 'st-1')
      assert.equal(to.searchParams.get('iss'), world.origin)
    }
  })

  test('only a signed-in person can allow something, from our own page', async () => {
    const query = askQuery(world, CLAUDE, pkce().challenge)
    const body = { query, brands: ['zero'], scopes: [], days: 90 }
    const nobody = new Browser(world)
    assert.equal((await nobody.send('POST', '/api/agents/allow', body)).status, 401)
    assert.equal((await nobody.send('GET', `/api/agents/ask?${query}`)).status, 401)
    const putri = await Browser.as(world, 'putri')
    assert.equal((await putri.send('POST', '/api/agents/allow', body, { Origin: 'https://example.com' })).status, 403)
    // Putri works for ZERO only.
    await assert.rejects(putri.json('POST', '/api/agents/allow', { ...body, brands: ['zero', 'jenang-gemi'] }), { status: 400 })
    await assert.rejects(putri.json('POST', '/api/agents/allow', { ...body, brands: [] }), { status: 400 })
    await assert.rejects(putri.json('POST', '/api/agents/allow', { ...body, days: 5000 }), { status: 400 })
    const { to } = await putri.json('POST', '/api/agents/deny', { query })
    assert.equal(new URL(to).searchParams.get('error'), 'access_denied')
    // What she may not see herself cannot be given away either.
    const keys = await connect(world, putri, { scopes: ['read', 'profit.read'] })
    assert.equal(keys.scope, 'read')
  })

  test('a code works once, for a minute, and only with its own secret', async () => {
    const putri = await Browser.as(world, 'putri')
    const fresh = async () => {
      const { verifier, challenge } = pkce()
      const { to } = await putri.json('POST', '/api/agents/allow', { query: askQuery(world, CLAUDE, challenge), brands: ['zero'], scopes: [], days: 90 })
      return { grant_type: 'authorization_code', code: new URL(to).searchParams.get('code')!, redirect_uri: CLAUDE.redirect, client_id: CLAUDE.id, code_verifier: verifier }
    }
    const refused = async (fields: Record<string, string>, error = 'invalid_grant') => {
      const res = await post(world, '/oauth/token', fields)
      assert.equal(res.status, 400)
      assert.equal((await res.json()).error, error)
    }
    const form = await fresh()
    await refused({ ...form, code_verifier: pkce().verifier })
    await refused({ ...form, redirect_uri: CHATGPT.redirect })
    await refused({ ...form, client_id: CHATGPT.id })
    await refused({ ...form, code: 'made-up' })
    await refused({ ...form, resource: 'https://example.com/mcp' }, 'invalid_target')
    await refused({ ...form, grant_type: 'password' }, 'unsupported_grant_type')
    const keys = await (await post(world, '/oauth/token', form)).json()
    assert.equal((await new Agent(world, keys.access_token).rpc('ping')).error, undefined)
    // Somebody has the code as well. What it opened closes again.
    await refused(form)
    assert.equal((await new Agent(world, keys.access_token).raw({})).status, 401)
    assert.ok(agentLog('agent.stopped'))

    const late = await fresh()
    world.clock.now += 61_000
    await refused(late)
  })

  test('a refresh gives new keys, and an old one that comes back ends the connection', async () => {
    const putri = await Browser.as(world, 'putri')
    const first = await connect(world, putri)
    const refresh = (value: string) => post(world, '/oauth/token', { grant_type: 'refresh_token', refresh_token: value, client_id: CLAUDE.id })
    world.clock.now += HOUR + 1
    assert.equal((await new Agent(world, first.access_token).raw({})).status, 401, 'an access key lasts an hour')
    const second = await (await refresh(first.refresh_token)).json()
    assert.notEqual(second.refresh_token, first.refresh_token)
    assert.equal((await new Agent(world, second.access_token).rpc('ping')).error, undefined)
    // Two windows that refresh at the same moment are normal.
    world.clock.now += 5000
    const twin = await refresh(first.refresh_token)
    assert.equal(twin.status, 200)
    // Much later it is a copy that somebody else has.
    world.clock.now += 60_000
    const stolen = await refresh(first.refresh_token)
    assert.equal(stolen.status, 400)
    assert.equal((await stolen.json()).error, 'invalid_grant')
    assert.equal((await new Agent(world, second.access_token).raw({})).status, 401)
    assert.equal((await refresh(second.refresh_token)).status, 400)
    // Another app cannot use the key of this one.
    const third = await connect(world, putri)
    assert.equal((await post(world, '/oauth/token', { grant_type: 'refresh_token', refresh_token: third.refresh_token, client_id: CHATGPT.id })).status, 400)
    // An access key is not a refresh key.
    assert.equal((await refresh(third.access_token)).status, 400)
    assert.equal((await new Agent(world, third.refresh_token).raw({})).status, 401)
  })

  test('a connection ends in the app, in Settings, by its date, and when a new one takes its place', async () => {
    const putri = await Browser.as(world, 'putri')
    const alive = async (token: string) => (await new Agent(world, token).raw({ jsonrpc: '2.0', id: 1, method: 'ping' })).status === 200
    const a = await connect(world, putri)
    assert.equal((await post(world, '/oauth/revoke', { token: a.refresh_token, client_id: CLAUDE.id })).status, 200)
    assert.equal(await alive(a.access_token), false)
    assert.equal((await post(world, '/oauth/revoke', { token: 'unknown' })).status, 200, 'the answer never tells whether a key exists')

    const b = await connect(world, putri)
    const id = db().get('SELECT grant_id FROM agent_tokens WHERE id=?', sha256(b.access_token))!.grant_id
    const agus = await Browser.as(world, 'agus')
    assert.equal((await agus.send('DELETE', `/api/agents/${id}`)).status, 404, 'nobody else can see or end it')
    assert.equal((await putri.send('DELETE', `/api/agents/${id}`)).status, 200)
    assert.equal(await alive(b.access_token), false)
    assert.equal((await post(world, '/oauth/token', { grant_type: 'refresh_token', refresh_token: b.refresh_token, client_id: CLAUDE.id })).status, 400)

    const c = await connect(world, putri)
    const d = await connect(world, putri, { replace: true })
    assert.equal(await alive(c.access_token), false, 'the new connection took its place')
    assert.equal(await alive(d.access_token), true)

    const e = await connect(world, putri, { days: 30 })
    const start = world.clock.now
    world.clock.now += 30 * DAY + 1
    assert.equal((await post(world, '/oauth/token', { grant_type: 'refresh_token', refresh_token: e.refresh_token, client_id: CLAUDE.id })).status, 400)
    sweepAgents(world.kit.app)
    assert.equal(db().get('SELECT count(*) AS n FROM oauth_codes')!.n, 0)
    world.clock.now = start
  })

  test('registrations and codes are limited', async () => {
    const register = (name: string, from = '203.0.113.7', redirect = 'http://127.0.0.1:1455/callback') =>
      fetch(world.origin + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect] }) })
    let last = 0
    for (let i = 0; i < 60 && last !== 429; i++) last = (await register(`Program ${i}`)).status
    assert.equal(last, 429)
    // The ones that nobody used disappear the next day.
    world.clock.now += 2 * DAY
    assert.equal((await register('Program')).status, 201)
    assert.equal(db().get("SELECT count(*) AS n FROM oauth_clients WHERE id LIKE 'ap_%' AND used_at IS NULL")!.n, 1)
  })

  test('strangers who register cannot keep anybody out', async () => {
    const register = async (name: string, from: string, redirect: string) => {
      const res = await fetch(world.origin + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect] }) })
      return { status: res.status, id: (await res.json()).client_id as string }
    }
    // The same app gets the same client, however often it asks. A program on this computer comes from another port each time.
    const first = await register('Codex', '203.0.113.20', 'http://127.0.0.1:1455/callback')
    for (let i = 0; i < 50; i++) assert.deepEqual(await register('Codex', '203.0.113.20', `http://127.0.0.1:${2000 + i}/callback`), first)
    assert.notEqual((await register('Codex', '203.0.113.21', 'http://127.0.0.1:1455/callback/other')).id, first.id)
    assert.notEqual((await register('Codes', '203.0.113.21', 'http://127.0.0.1:1455/callback')).id, first.id)

    // Somebody sends as many as the limit allows, from many addresses. Then the app of a colleague comes and is let in.
    const flood = (name: string, from: string) =>
      db().tx(() => {
        for (let i = 0; i < 1200; i++) registerApp(world.kit.app, { client_name: `${name} ${i}`, redirect_uris: ['http://localhost:80/callback'] }, `${from}.${i % 40}.1`)
      })
    flood('Stranger', '198.51')
    const mine = await register('Codex of Putri', '203.0.113.22', 'http://127.0.0.1:1455/callback')
    assert.equal(mine.status, 201)
    const client = { id: mine.id, redirect: 'http://127.0.0.1:50123/callback' }
    await connect(world, await Browser.as(world, 'putri'), { client })
    flood('Another', '198.52')
    assert.ok(db().get('SELECT count(*) AS n FROM oauth_clients')!.n < 1100, 'they do not pile up')
    // Whoever was let in once stays.
    await connect(world, await Browser.as(world, 'putri'), { client })
  })
})

describe('the protocol', () => {
  let agent: Agent
  before(async () => {
    agent = await agentFor(world, 'putri')
  })

  test('every older generation is greeted in its own version', async () => {
    for (const version of ['2025-11-25', '2025-06-18', '2025-03-26']) {
      const res = await agent.raw({ jsonrpc: '2.0', id: 'a', method: 'initialize', params: { protocolVersion: version, capabilities: { extensions: { 'io.modelcontextprotocol/ui': {} } }, clientInfo: { name: 'openai-mcp', version: '1' } } })
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('mcp-session-id'), null)
      const { id, result } = await res.json()
      assert.equal(id, 'a')
      assert.equal(result.protocolVersion, version)
      assert.ok(result.capabilities.tools)
      assert.ok(result.instructions.length <= 4096)
      assert.ok(result.instructions.slice(0, 512).includes('context_get') || result.instructions.slice(0, 512).includes('People approve'))
      const done = await agent.raw({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'MCP-Protocol-Version': version })
      assert.equal(done.status, 202)
      assert.equal(await done.text(), '')
      const list = await (await agent.raw({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'MCP-Protocol-Version': version })).json()
      assert.ok(list.result.tools.length > 5)
      const call = await (await agent.raw({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'context_get', arguments: {} } }, { 'MCP-Protocol-Version': version })).json()
      assert.equal('structuredContent' in call.result, version !== '2025-03-26')
      assert.equal(JSON.parse(call.result.content[0].text).brands.length, 1)
    }
    const unknown = await (await agent.raw({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01', capabilities: {} } })).json()
    assert.equal(unknown.result.protocolVersion, '2025-11-25')
    assert.equal((await agent.raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'MCP-Protocol-Version': '1999-01-01' })).status, 400)
  })

  test('only the oldest one may send several messages at once', async () => {
    const batch = [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'ping' }]
    const out = await (await agent.raw(batch)).json()
    assert.deepEqual(out.map((one: any) => one.id), [1, 2])
    assert.equal((await agent.raw(batch, { 'MCP-Protocol-Version': '2025-11-25' })).status, 400)
  })

  test('the generation of 2026-07-28 describes itself in every request', async () => {
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'claude', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }
    const send = async (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
      const res = await agent.raw({ jsonrpc: '2.0', id: 7, method, params: { _meta: meta, ...params } }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method, ...headers })
      return { status: res.status, ...(await res.json()) }
    }
    const hello = await send('server/discover')
    assert.equal(hello.status, 200)
    assert.equal(hello.result.resultType, 'complete')
    assert.deepEqual(hello.result.supportedVersions, ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'])
    assert.equal(hello.result._meta['io.modelcontextprotocol/serverInfo'].name, 'zero-foods-marketing')
    assert.ok(hello.result.instructions && hello.result.ttlMs > 0)

    const list = await send('tools/list')
    assert.equal(list.result.resultType, 'complete')
    assert.equal(list.result.cacheScope, 'private')
    const call = await send('tools/call', { name: 'context_get', arguments: {} }, { 'Mcp-Name': 'context_get' })
    assert.equal(call.result.resultType, 'complete')
    assert.equal(call.result.isError, false)
    assert.equal((await send('tools/call', { name: 'context_get', arguments: {} }, { 'Mcp-Name': `=?base64?${Buffer.from('context_get').toString('base64')}?=` })).status, 200)

    const wrong = await send('tools/call', { name: 'context_get', arguments: {} }, { 'Mcp-Name': 'posts_get' })
    assert.deepEqual([wrong.status, wrong.error.code], [400, -32020])
    const missing = await send('tools/call', { name: 'context_get', arguments: {} })
    assert.deepEqual([missing.status, missing.error.code], [400, -32020])
    const other = await send('tools/list', {}, { 'Mcp-Method': 'tools/call' })
    assert.deepEqual([other.status, other.error.code], [400, -32020])
    const future = await send('tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2027-01-01' } }, { 'MCP-Protocol-Version': '2027-01-01' })
    assert.deepEqual([future.status, future.error.code, future.error.data.requested], [400, -32022, '2027-01-01'])
    const nothing = await send('sessions/open')
    assert.deepEqual([nothing.status, nothing.error.code], [404, -32601])
    const bare = await agent.raw({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' })
    assert.deepEqual([bare.status, (await bare.json()).error.code], [400, -32602])
  })

  test('wrong messages get a clear answer', async () => {
    const post = (body: string, headers: Record<string, string> = {}) =>
      fetch(world.origin + '/mcp', { method: 'POST', headers: { Authorization: `Bearer ${agent.token}`, 'Content-Type': 'application/json', ...headers }, body })
    const broken = await post('{nope')
    assert.deepEqual([broken.status, (await broken.json()).error.code], [400, -32700])
    assert.equal((await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'x', params: { a: 'x'.repeat(1_100_000) } }))).status, 413)
    assert.equal((await agent.rpc('nothing/here')).error.code, -32601)
    assert.equal((await agent.rpc('tools/call', { name: 'posts_approve', arguments: {} })).error.code, -32602)
    const get = await agent.raw(null, {}, 'GET')
    assert.deepEqual([get.status, get.headers.get('allow')], [405, 'POST'])
    // Pages of other websites cannot use a key, even with one in their hands.
    assert.equal((await agent.raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://example.com' })).status, 403)
    assert.equal((await agent.raw({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://claude.ai' })).status, 200)
    const { resources } = (await agent.rpc('resources/list')).result
    const guide = (await agent.rpc('resources/read', { uri: resources[0].uri })).result
    assert.match(guide.contents[0].text, /What an app can never do here/)
    assert.equal((await agent.rpc('resources/read', { uri: 'file:///etc/passwd' })).error.code, -32002)
  })
})

describe('the tools', () => {
  test('the list has everything that an app needs to choose well', async () => {
    const agent = await agentFor(world, 'putri')
    const { tools } = (await agent.rpc('tools/list')).result
    assert.deepEqual(tools.slice(0, 2).map((t: any) => t.name), ['context_get', 'briefing_get'])
    for (const tool of tools) {
      assert.match(tool.name, /^[a-z_]{3,64}$/)
      assert.ok(tool.title && tool.description.length > 60 && tool.description.length <= 1200, `${tool.name}: ${tool.description.length}`)
      for (const hint of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) assert.equal(typeof tool.annotations[hint], 'boolean', `${tool.name}.${hint}`)
      assert.equal(tool.inputSchema.type, 'object')
      assert.equal(tool.inputSchema.additionalProperties, false)
      assert.equal(tool.securitySchemes[0].type, 'oauth2')
      assert.deepEqual(tool._meta.securitySchemes, tool.securitySchemes)
      if (tool.annotations.readOnlyHint && MINE.test(tool.name)) assert.match(tool.description, /Changes nothing\.$/)
    }
    assert.ok(!tools.some((t: any) => t.name === 'assets_add_file'), 'files of a chat only exist in ChatGPT')
    const chat = await agentFor(world, 'putri', { client: CHATGPT })
    const add = (await chat.rpc('tools/list')).result.tools.find((t: any) => t.name === 'assets_add_file')
    assert.deepEqual(add._meta['openai/fileParams'], ['file'])
    assert.deepEqual(add.inputSchema.properties.file.required, ['download_url', 'file_id'])
  })

  test('changing a tool is a decision', () => {
    // Apps remember tools, and people allowed them as they were. When this fails and the change is meant, update the fingerprint.
    const mine = world.kit.app.tools.list.filter((t) => MINE.test(t.name)).sort((a, b) => (a.name < b.name ? -1 : 1))
    const names = mine.map((t) => `${t.name}: ${t.scope}, ${t.need}, ${t.readOnly ? 'reads' : t.destructive ? 'replaces' : 'adds'}`)
    assert.deepEqual(names, [
      'accounts_list: read, view, reads',
      'assets_add_file: assets.write, create, adds',
      'assets_add_from_link: assets.write, create, adds',
      'assets_change: assets.write, create, replaces',
      'assets_get: read, view, reads',
      'assets_list: read, view, reads',
      'assets_upload_link: assets.write, create, adds',
      'briefing_get: read, view, reads',
      'context_get: read, view, reads',
      'posts_create: content.write, create, adds',
      'posts_delete_draft: content.write, create, replaces',
      'posts_get: read, view, reads',
      'posts_list: read, view, reads',
      'posts_propose_time: content.write, create, adds',
      'posts_revise: content.write, create, replaces',
      'posts_submit: content.write, create, adds',
    ])
    assert.equal(digestOf(mine.map((t) => [t.name, t.title, t.description, t.input, t.meta ?? null, t.only ?? '', !!t.outside])).slice(0, 12), 'c37186057138')
  })

  test('an app starts with where it is and who for', async () => {
    const agent = await agentFor(world, 'sari', { brands: ['zero', 'zfit'] })
    const now = await agent.call('context_get')
    assert.match(now.today, /^\d{4}-\d{2}-\d{2}$/)
    assert.equal(now.you.work_for, 'Sari')
    assert.deepEqual(now.brands.map((b: any) => b.brand), ['zero', 'zfit'])
    assert.deepEqual(now.brands[0].approvers, ['Dimas', 'Sari'])
    assert.equal(now.brands[0].accounts.length, 4)
    assert.ok(!JSON.stringify(now).includes('jenang'), 'a brand outside this connection is never mentioned')

    // With several brands it has to say which one.
    assert.match(await agent.refusal('posts_list'), /Say which brand: zero, zfit/)
    assert.ok((await agent.call('posts_list', { brand: 'zfit' })).posts)
    const one = (await agent.rpc('tools/list')).result.tools.find((t: any) => t.name === 'posts_list')
    assert.deepEqual(one.inputSchema.properties.brand.enum, ['zero', 'zfit'])
    assert.ok(one.inputSchema.required.includes('brand'))
  })

  test('another brand looks exactly like one that does not exist', async () => {
    const agent = await agentFor(world, 'putri')
    const jenang = posts.createPosts(world.kit.ctx('jenang-gemi', 'creator'), { posts: [{ accountId: 'ac_jg_ig', title: 'Rahasia', caption: 'Belum boleh dilihat' }] }).ids[0]
    const real = await agent.rpc('tools/call', { name: 'posts_list', arguments: { brand: 'jenang-gemi' } })
    const madeUp = await agent.rpc('tools/call', { name: 'posts_list', arguments: { brand: 'no-such-brand' } })
    assert.deepEqual(real.result, madeUp.result)
    assert.equal(real.result.isError, true)
    // The same for what is inside: a real post of the other brand, and one that never was.
    assert.equal(await agent.refusal('posts_get', { post_id: jenang }), await agent.refusal('posts_get', { post_id: 'po_0000000000000000' }))
    assert.equal(await agent.refusal('assets_get', { asset_id: world.kit.asset('jenang-gemi', 'jg-bowl') }), await agent.refusal('assets_get', { asset_id: 'as_0000000000000000' }))
    // And a file or an account of the other brand cannot be used here.
    const base = { title: 'Campur', caption: 'x' }
    assert.match(await agent.refusal('posts_create', { ...base, accounts: [{ account_id: 'ac_jg_ig' }] }), /does not belong to this brand/)
    assert.match(await agent.refusal('posts_create', { ...base, accounts: [{ account_id: 'ac_zero_ig' }], files: [{ asset_id: world.kit.asset('jenang-gemi', 'jg-bowl') }] }), /not in the library of this brand/)
    const row = lastCall()
    assert.deepEqual([row.ok, row.user_id, row.brand_id, row.tool], [0, 'us_putri', 'zero', 'posts_create'])
  })

  test('what a person may do counts at every moment', async () => {
    const agent = await agentFor(world, 'rani', { brands: ['zfit'] })
    const wish = { title: 'Serat harian', caption: 'Satu gelas, satu langkah.', accounts: [{ account_id: 'ac_zfit_ig' }] }
    assert.ok((await agent.call('posts_create', wish)).posts[0].post_id)
    const role = (value: string) => db().run("UPDATE memberships SET role=? WHERE user_id='us_rani' AND brand_id='zfit'", value)
    role('viewer')
    const names = (await agent.rpc('tools/list')).result.tools.map((t: any) => t.name)
    assert.ok(names.includes('posts_get') && !names.includes('posts_create'))
    assert.match(await agent.refusal('posts_create', { ...wish, title: 'Lagi' }), /but not change it/)
    // More rights for the person never mean more for the app.
    role('manager')
    assert.ok((await agent.call('posts_create', { ...wish, title: 'Lagi' })).posts[0].post_id)
    db().run("DELETE FROM memberships WHERE user_id='us_rani' AND brand_id='zfit'")
    assert.match(await agent.refusal('posts_list'), /no brand any more/)
    assert.equal((await agent.call('context_get')).brands.length, 0)
    db().run("INSERT INTO memberships (user_id, brand_id, role, profit, created_at) VALUES ('us_rani', 'zfit', 'creator', 0, 0)")
    db().run("UPDATE users SET disabled_at=1 WHERE id='us_rani'")
    assert.equal((await agent.raw({})).status, 401)
    db().run("UPDATE users SET disabled_at=NULL WHERE id='us_rani'")
  })

  test('a permission that was not given can be asked for, in the way of each app', async () => {
    const wish = { name: 'posts_create', arguments: { title: 'x', accounts: [{ account_id: 'ac_zero_ig' }] } }
    const claude = await agentFor(world, 'putri', { scopes: ['read'] })
    assert.ok(!(await claude.rpc('tools/list')).result.tools.some((t: any) => t.name === 'posts_create'))
    const res = await claude.raw({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: wish }, { 'MCP-Protocol-Version': '2025-11-25' })
    assert.equal(res.status, 403)
    assert.match(res.headers.get('www-authenticate')!, /error="insufficient_scope".*scope="read content\.write"/)
    const chat = await agentFor(world, 'putri', { scopes: ['read'], client: CHATGPT })
    const { result } = await chat.rpc('tools/call', wish)
    assert.equal(result.isError, true)
    assert.match(result._meta['mcp/www_authenticate'][0], /insufficient_scope/)
    assert.match(result.content[0].text, /Putri can allow it/)
    assert.equal(lastCall().ok, 0)
  })

  test('a post that was sent back comes around again', async () => {
    const id = newPost()
    const dimas = world.kit.ctx('zero', 'approver')
    const first = posts.getPost(dimas, id)
    await posts.sendBackPost({ ...dimas, now: world.clock.now }, id, { version: first.version, note: 'Harganya jangan disebut, dan tambah ajakan.' })

    const agent = await agentFor(world, 'putri')
    const found = await agent.call('posts_list', { status: 'sent_back' })
    assert.ok(found.posts.some((p: any) => p.post_id === id))
    const post = await agent.call('posts_get', { post_id: id })
    assert.equal(post.reviewer_note.text, 'Harganya jangan disebut, dan tambah ajakan.')
    assert.equal(post.reviewer_note.by, 'Dimas')
    assert.match(post.next_step, /posts_revise/)

    assert.match(await agent.refusal('posts_revise', { post_id: id, version: post.version - 1, note: 'x', caption: 'y' }), /changed this post in the meantime.*Read it again/)
    const revised = await agent.call('posts_revise', { post_id: id, version: post.version, note: 'Harga dihapus, ajakan ditambah.', caption: 'Kopi pagi, tetap manis tanpa gula. Coba besok pagi, ya!' })
    assert.equal(revised.status, 'sent_back')
    assert.deepEqual(revised.must_fix, [])
    const sent = await agent.call('posts_submit', { post_id: id, version: revised.version })
    assert.equal(sent.status, 'review')

    // Dimas sees it as changed, with the answer beside his own note.
    const card = posts.listPosts(dimas, { board: 'review', limit: 200 }).items.find((p) => p.id === id)!
    assert.equal(card.changed, true)
    const again = posts.getPost(dimas, id)
    assert.equal(again.reply!.text, 'Harga dihapus, ajakan ditambah.')
    assert.equal(again.reply!.by!.type, 'agent')
    assert.equal(again.reply!.by!.userName, 'Putri')
    assert.equal(again.before!.caption, 'Kopi pagi, tetap manis.')
    const line = agentLog('post.submitted')!
    assert.deepEqual([line.actor_type, line.actor_name, line.user_id], ['agent', 'Claude', 'us_putri'])
    assert.ok(db().get("SELECT 1 FROM agent_calls WHERE tool='posts_submit' AND target=? AND ok=1", id))
  })

  test('an approval is not given up by accident, and another time is only suggested', async () => {
    const id = newPost('Resep akhir pekan')
    const dimas = { ...world.kit.ctx('zero', 'approver'), now: world.clock.now }
    const seen = posts.getPost(dimas, id)
    posts.approvePost(dimas, id, { version: seen.version, revision: seen.revision })
    const agent = await agentFor(world, 'putri')
    const now = await agent.call('posts_get', { post_id: id })
    assert.equal(now.status, 'approved')
    assert.match(await agent.refusal('posts_revise', { post_id: id, version: now.version, note: 'x', caption: 'Lain' }), /approved.*give_up_approval/)
    assert.match(await agent.refusal('posts_revise', { post_id: id, version: now.version, note: 'x', scheduled_for: '2027-01-20T19:00' }), /posts_propose_time/)
    assert.match(await agent.refusal('posts_delete_draft', { post_id: id, version: now.version }), /Only drafts/)
    const tip = await agent.call('posts_propose_time', { post_id: id, version: now.version, scheduled_for: '2027-01-20T19:00', note: 'Lebih ramai' })
    assert.equal(tip.suggested_time, '2027-01-20T19:00')
    assert.equal(tip.scheduled_for, now.scheduled_for)
    assert.equal(tip.status, 'approved')
    const changed = await agent.call('posts_revise', { post_id: id, version: tip.version, note: 'Diminta Putri', caption: 'Lain', give_up_approval: true })
    assert.equal(changed.status, 'review')
  })

  test('what a reviewer put on hold stays on hold', async () => {
    const id = newPost('Menunggu stok')
    const dimas = { ...world.kit.ctx('zero', 'approver'), now: world.clock.now }
    await posts.holdPost(dimas, id, { version: versionOf(id), note: 'Tunggu stok datang.' })
    const agent = await agentFor(world, 'putri')
    const post = await agent.call('posts_get', { post_id: id })
    assert.equal(post.status, 'hold')
    assert.match(await agent.refusal('posts_submit', { post_id: id, version: post.version }), /Only a person can take it off hold/)
    assert.match(await agent.refusal('posts_revise', { post_id: id, version: post.version, note: 'x', caption: 'Lain', submit: true }), /Only a person can take it off hold/)
    const better = await agent.call('posts_revise', { post_id: id, version: post.version, note: 'Lebih singkat', caption: 'Kopi pagi.' })
    assert.equal(better.status, 'hold')
  })

  test('new posts, one for each account, with their own words', async () => {
    const agent = await agentFor(world, 'putri')
    const made = await agent.call('posts_create', {
      accounts: [{ account_id: 'ac_zero_ig', scheduled_for: '2027-02-01T19:00' }, { account_id: 'ac_zero_fb', caption: 'Untuk Facebook' }],
      title: 'Teh sore', caption: 'Untuk Instagram', files: [{ asset_id: world.kit.asset('zero', 'zero-fruit') }], campaign: null, note: null,
    })
    assert.equal(made.saved_as, 'draft')
    assert.equal(made.posts.length, 2)
    const facebook = await agent.call('posts_get', { post_id: made.posts[1].post_id })
    assert.equal(facebook.caption, 'Untuk Facebook')
    assert.equal(facebook.scheduled_for, null)
    assert.equal(facebook.same_content_elsewhere.length, 1)
    assert.equal(facebook.written_by, 'Claude for Putri')
    // Without a file an Instagram post cannot go to a reviewer.
    assert.match(await agent.refusal('posts_create', { accounts: [{ account_id: 'ac_zero_ig' }], title: 'Kosong', caption: 'x', submit: true }), /Add a photo or video/)
    assert.match(await agent.refusal('posts_create', { accounts: [{ account_id: 'ac_zero_ig' }], title: 'Kosong', colour: 'red' }), /colour is not something this accepts/)
    assert.match(await agent.refusal('posts_create', { accounts: [{ account_id: 'ac_zero_ig' }], title: 'Kosong', scheduled_for: '2027-02-31T19:00' }), /Jakarta time/)
    const gone = await agent.call('posts_delete_draft', { post_id: facebook.post_id, version: facebook.version })
    assert.equal(gone.deleted, true)
    // Posts of others stay.
    const other = posts.createPosts({ ...world.kit.ctx('zero', 'manager'), now: world.clock.now }, { posts: [{ accountId: 'ac_zero_ig', title: 'Punya Sari', caption: 'x' }] }).ids[0]
    assert.match(await agent.refusal('posts_delete_draft', { post_id: other, version: versionOf(other) }), /only delete posts/)
  })

  test('long lists come in parts', async () => {
    const agent = await agentFor(world, 'sari', { brands: ['zfit'] })
    const ctx = { ...world.kit.ctx('zfit', 'creator'), now: world.clock.now }
    for (let i = 0; i < 4; i++) posts.createPosts(ctx, { posts: Array.from({ length: 15 }, (_, k) => ({ accountId: 'ac_zfit_ig', title: `Seri ${i}-${k}`, caption: 'Serat '.repeat(30) })) })
    const seen = new Set<string>()
    let cursor: string | null = null
    do {
      const page: any = await agent.call('posts_list', { search: 'Seri', limit: 25, ...(cursor ? { cursor } : {}) })
      page.posts.forEach((p: any) => seen.add(p.post_id))
      cursor = page.next_cursor
    } while (cursor)
    assert.equal(seen.size, 60)
    const files = new Set<string>()
    do {
      const page: any = await agent.call('assets_list', { limit: 3, ...(cursor ? { cursor } : {}) })
      page.files.forEach((f: any) => files.add(f.asset_id))
      cursor = page.next_cursor
    } while (cursor)
    assert.equal(files.size, db().get("SELECT count(*) AS n FROM assets WHERE brand_id='zfit'")!.n)
  })

  test('an answer is never too long, and says when something is missing', async () => {
    const many = fit({ items: Array.from({ length: 900 }, (_, i) => ({ id: i, text: 'kata '.repeat(20) })), next_cursor: '900' })
    assert.ok(JSON.stringify(many).length <= LARGEST)
    assert.match(String(many.there_is_more), /Only the first \d+ of 900 items/)
    assert.equal(many.next_cursor, null)
    const long = fit({ caption: 'é"\n'.repeat(60_000), post_id: 'po_1' })
    assert.ok(JSON.stringify(long).length <= LARGEST)
    assert.equal(long.post_id, 'po_1')
    assert.match(String(long.caption), /… \(\d+ more characters\)$/)

    // With several long parts none of them disappears for the sake of the others, and each one says how much of it is missing.
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i, text: 'kata '.repeat(12) }))
    const parts = fit({ first: rows(300), week: { posts: rows(200) }, one: [{ inside: rows(150) }], short: rows(3) }) as any
    assert.ok(JSON.stringify(parts).length <= LARGEST)
    assert.equal(parts.short.length, 3)
    const said = [...parts.there_is_more.matchAll(/Only the first (\d+) of (\d+) (\S+) are shown, (\d+) are missing\./g)].map(([, kept, of, name, left]) => [name, Number(kept), Number(of), Number(left)])
    const [first, planned, inside] = [parts.first, parts.week.posts, parts.one[0].inside].map((list) => list.length)
    assert.deepEqual(said.sort(), [['first', first, 300, 300 - first], ['one[0].inside', inside, 150, 150 - inside], ['week.posts', planned, 200, 200 - planned]])
    assert.ok(Math.min(first, planned, inside) >= 60, String([first, planned, inside]))
    // A page that is whole itself still leads to the next one.
    const page = fit({ items: [{ inside: rows(400) }], next_cursor: '1' })
    assert.equal(page.next_cursor, '1')
    assert.doesNotMatch(String(page.there_is_more), /Ask again with limit/)

    const ctx = { ...world.kit.ctx('zero', 'creator'), now: world.clock.now }
    const id = posts.createPosts(ctx, { posts: [{ accountId: 'ac_zero_fb', title: 'Panjang', caption: 'Baris "kutip"\n'.repeat(4000) }] }).ids[0]
    const agent = await agentFor(world, 'putri')
    const { result } = await agent.rpc('tools/call', { name: 'posts_get', arguments: { post_id: id } })
    assert.ok(JSON.stringify(result).length < 50_000, String(JSON.stringify(result).length))
    assert.ok(result.structuredContent.there_is_more)
  })

  test('the same call twice changes something once', async () => {
    const agent = await agentFor(world, 'putri')
    const wish = { accounts: [{ account_id: 'ac_zero_ig' }], title: 'Sekali saja', caption: 'x' }
    const [a, b] = await Promise.all([agent.rpc('tools/call', { name: 'posts_create', arguments: wish }), agent.rpc('tools/call', { name: 'posts_create', arguments: wish })])
    assert.equal(a.result.structuredContent.posts[0].post_id, b.result.structuredContent.posts[0].post_id)
    assert.equal(db().get("SELECT count(*) AS n FROM posts WHERE title='Sekali saja'")!.n, 1)
    world.clock.now += 6 * MINUTE
    const c = await agent.call('posts_create', wish)
    assert.notEqual(c.posts[0].post_id, a.result.structuredContent.posts[0].post_id)
  })

  test('a call is no repeat any more when something happened since to what it made or changed', async () => {
    const agent = await agentFor(world, 'putri', { scopes: ['read', 'content.write', 'assets.write', 'campaigns.write', 'live.write', 'metrics.write'] })
    const last = (action: string) => db().get<{ target_id: string }>('SELECT target_id FROM audit_log WHERE action=? ORDER BY id DESC LIMIT 1', action)!.target_id
    const repeated = async (name: string, args: Record<string, unknown>) => (await agent.rpc('tools/call', { name, arguments: args })).result.content.length > 1

    // Taken back by the app itself: planned again, it is there again.
    const plan = { accountId: 'ac_zero_ig', title: 'Ngopi sore', startsAt: '2027-02-01T16:00', minutes: 60 }
    const live = await agent.call('live_plan', plan)
    assert.ok(await repeated('live_plan', plan))
    await agent.call('live_cancel', { id: live.id, version: live.version })
    const next = await agent.call('live_plan', plan)
    assert.notEqual(next.id, live.id)
    assert.equal((await agent.call('live_get', { id: next.id })).title, 'Ngopi sore')
    assert.ok(await repeated('live_plan', plan), 'and from then on it is a repeat of the second one')

    // Deleted by a person in the dashboard.
    const wish = { accounts: [{ account_id: 'ac_zero_ig' }], title: 'Ditulis lagi', caption: 'x' }
    const { posts: [first] } = await agent.call('posts_create', wish)
    const ctx = { ...world.kit.ctx('zero', 'creator'), now: world.clock.now }
    await posts.removePost(ctx, first.post_id, { version: first.version })
    const { posts: [second] } = await agent.call('posts_create', wish)
    assert.notEqual(second.post_id, first.post_id)
    // Another post in between has nothing to do with it.
    await agent.call('posts_create', { ...wish, title: 'Yang lain' })
    assert.equal((await agent.call('posts_create', wish)).posts[0].post_id, second.post_id)
    assert.equal(db().get("SELECT count(*) AS n FROM posts WHERE title='Ditulis lagi' AND deleted_at IS NULL")!.n, 1)

    // There and back again.
    const asset = world.kit.asset('zero', 'zero-maple')
    for (const title of ['Tuang A', 'Tuang B', 'Tuang A']) assert.equal((await agent.call('assets_change', { asset_id: asset, title })).title, title)
    assert.equal(db().get('SELECT title FROM assets WHERE id=?', asset)!.title, 'Tuang A')
    const { campaign } = createCampaign({ ...world.kit.ctx('zero', 'creator'), now: world.clock.now }, { name: 'Angka iklan', landing: { kind: 'url', url: 'https://zerofoods.id/' } })
    const add = (impressions: number) => agent.call('metrics_add', { campaign_id: campaign.code, ads_on: 'meta', day: '2026-12-20', numbers: [{ metric: 'impressions', value: impressions }] })
    for (const n of [100, 120, 100]) await add(n)
    assert.equal(db().get("SELECT value FROM metric_points WHERE subject='campaign' AND subject_id=?", last('metrics.typed'))!.value, 100)

    // New links of one campaign made side by side are no reason to make one of them twice.
    const [a, b] = ['bio', 'print'].map((placement) => ({ campaign: campaign.code, links: [{ placement, platform: 'instagram' }] }))
    const [one] = await Promise.all([agent.call('links_create', a), agent.call('links_create', b)])
    assert.equal((await agent.call('links_create', a)).links[0].code, one.links[0].code)
    assert.equal(db().get('SELECT count(*) AS n FROM links WHERE campaign_id=?', campaign.id)!.n, 2)
  })

  test('the brand can be left out when only one of them is possible', async () => {
    const agent = await agentFor(world, 'dimas', { brands: ['zero', 'zfit'], scopes: ['read', 'content.write'] })
    const wish = { accounts: [{ account_id: 'ac_zero_ig' }], title: 'Tanpa nama brand', caption: 'x' }
    assert.match(await agent.refusal('posts_create', wish), /Say which brand: zero, zfit/)
    db().run("UPDATE memberships SET role='viewer' WHERE user_id='us_dimas' AND brand_id='zfit'")
    const tool = (await agent.rpc('tools/list')).result.tools.find((one: any) => one.name === 'posts_create')
    assert.deepEqual([tool.inputSchema.properties.brand.enum, tool.inputSchema.required.includes('brand')], [['zero'], false])
    assert.ok((await agent.call('posts_create', wish)).posts[0].post_id)
    assert.match(await agent.refusal('posts_list'), /Say which brand/, 'reading is possible in both')
    db().run("UPDATE memberships SET role='approver' WHERE user_id='us_dimas' AND brand_id='zfit'")
  })

  test('somebody who may see profit is not sent to the owner when only the app may not', async () => {
    const wish = { name: 'analytics_question', arguments: { brand: 'zero', measures: ['contribution'], by: 'none' } }
    const ask = async (who: string, client?: typeof CHATGPT) => (await agentFor(world, who, { brands: ['zero'], scopes: ['read'], ...(client ? { client } : {}) })).raw({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: wish }, { 'MCP-Protocol-Version': '2025-11-25' })
    for (const who of ['owner', 'sari']) {
      const res = await ask(who)
      assert.equal(res.status, 403, who)
      assert.match(res.headers.get('www-authenticate')!, /error="insufficient_scope".*scope="read profit\.read"/)
      assert.match((await res.json()).result.content[0].text, /“Read campaign profit”\. .+ can allow it by connecting again/)
    }
    const chat = (await (await ask('sari', CHATGPT)).json()).result
    assert.match(chat._meta['mcp/www_authenticate'][0], /insufficient_scope/)
    // Putri may not see it herself, so no sign-in helps.
    const putri = await ask('putri')
    assert.equal(putri.status, 200)
    assert.match((await putri.json()).result.content[0].text, /You cannot see profit for this brand/)
  })

  test('a text that was cut in an answer does not come back in the place of the whole one', async () => {
    const ctx = { ...world.kit.ctx('zero', 'creator'), now: world.clock.now }
    const caption = 'Kalimat yang panjang. '.repeat(1500)
    const id = posts.createPosts(ctx, { posts: [{ accountId: 'ac_zero_fb', title: 'Panjang sekali', caption }] }).ids[0]
    const agent = await agentFor(world, 'putri')
    const seen = await agent.call('posts_get', { post_id: id })
    const cut = seen.caption ?? seen.post?.caption
    assert.match(cut, /… \(\d+ more characters\)$/)
    assert.match(await agent.refusal('posts_revise', { post_id: id, version: seen.version, note: 'Judul saja', caption: cut }), /rest of it would be lost\. Nothing was saved/)
    assert.equal(posts.getPost(ctx, id).caption, caption.trim())
  })

  test('a connection that calls too often has to slow down', async () => {
    const agent = await agentFor(world, 'putri')
    let refused = ''
    for (let i = 0; i < 130 && !refused; i++) {
      const { result } = await agent.rpc('tools/call', { name: 'accounts_list', arguments: {} })
      if (result.isError) refused = result.content[0].text
    }
    assert.match(refused, /too many calls/)
    world.clock.now += MINUTE + 1
    assert.ok(await agent.call('accounts_list'))
  })

  test('an app that has lost its way is stopped before it fills the history', async () => {
    const agent = await agentFor(world, 'putri')
    const before = db().get('SELECT count(*) AS n FROM agent_calls')!.n
    // Twenty at once, and names of tools that do not exist cost it the same as real ones.
    const twenty = Array.from({ length: 20 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'posts_approve', arguments: {} } }))
    for (let i = 0; i < 20; i++) assert.ok((await (await agent.raw(twenty)).json()).every((one: any) => one.error.code === -32602))
    const res = await agent.raw(twenty[0])
    assert.equal(res.status, 429)
    assert.equal(res.headers.get('retry-after'), '60')
    assert.equal(db().get('SELECT count(*) AS n FROM agent_calls')!.n - before, 400)
    world.clock.now += MINUTE + 1
    assert.ok(await agent.call('accounts_list'))
  })

  test('the voice of a brand is written by its manager and read by every app', async () => {
    const sari = await Browser.as(world, 'sari')
    await sari.json('PUT', '/api/b/zero/voice', { text: 'Hangat dan singkat. Jangan menulis klaim kesehatan.' })
    const putri = await Browser.as(world, 'putri')
    assert.equal((await putri.send('PUT', '/api/b/zero/voice', { text: 'x' })).status, 403)
    const agent = await agentFor(world, 'putri')
    assert.equal((await agent.call('context_get')).brands[0].voice_and_rules, 'Hangat dan singkat. Jangan menulis klaim kesehatan.')
  })
})

describe('files', () => {
  test('a model sees the picture, and the file goes around the chat', async () => {
    const agent = await agentFor(world, 'putri')
    const { result } = await agent.rpc('tools/call', { name: 'assets_get', arguments: { asset_id: world.kit.asset('zero', 'zero-coffee') } })
    assert.equal(result.content[1].type, 'image')
    assert.equal(result.content[1].mimeType, 'image/jpeg')
    assert.ok(Buffer.from(result.content[1].data, 'base64').length <= 105_000)
    assert.match(result.structuredContent.picture, /comes with this answer/)

    const bytes = readFileSync(fileURLToPath(new URL('../../dev/media/jg-bowl.jpg', import.meta.url)))
    const link = await agent.call('assets_upload_link', { name: 'mangkuk.jpg', bytes: bytes.length, title: 'Mangkuk', alt: 'Semangkuk bubur' })
    assert.match(link.address, /\/api\/uploads\/[0-9a-z]{40}$/)
    const again = await agent.call('assets_upload_link', { name: 'mangkuk.jpg', bytes: bytes.length, title: 'Mangkuk', alt: 'Semangkuk bubur' })
    assert.notEqual(again.address, link.address, 'every link is a new one')
    const sent = await (await fetch(link.address, { method: 'PUT', body: bytes })).json()
    const asset = await agent.call('assets_get', { asset_id: sent.asset_id })
    assert.equal(asset.alt, 'Semangkuk bubur')
    assert.equal((await fetch(link.address, { method: 'PUT', body: bytes })).status, 409)
    const by = JSON.parse(db().get('SELECT created_by FROM assets WHERE id=?', sent.asset_id)!.created_by)
    assert.deepEqual([by.type, by.userId], ['agent', 'us_putri'])
  })

  test('a link brings a file only from places that we know', async () => {
    const agent = await agentFor(world, 'putri')
    const add = (link: string) => agent.call('assets_add_from_link', { link })
    const photo = await add('https://export-download.canva.com/photo.jpg')
    assert.equal(photo.title, 'zero-coffee', 'the same picture is already in the library')
    assert.equal(photo.already_there, true)
    const moved = await agent.call('assets_add_from_link', { link: 'https://files.oaiusercontent.com/moved.jpg', title: 'Pindah' })
    assert.equal(moved.asset_id, photo.asset_id)
    assert.ok(await add('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing'))
    assert.ok(world.apps.seen.at(-1)!.startsWith('drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp'))

    const before = readdirSync(world.kit.app.config.uploadDir).length
    for (const [link, words] of [
      ['https://example.com/photo.jpg', /not from example\.com/],
      ['http://export-download.canva.com/photo.jpg', /https/],
      ['https://user:pass@export-download.canva.com/photo.jpg', /https/],
      ['https://export-download.canva.com:8443/photo.jpg', /https/],
      ['https://169.254.169.254/latest/meta-data/', /https/],
      ['https://[::1]/photo.jpg', /https/],
      ['https://localhost/photo.jpg', /not from localhost/],
      ['https://export-download.canva.com.example.com/photo.jpg', /not from/],
      ['file:///etc/passwd', /https/],
      ['https://export-download.canva.com/inside.jpg', /https/],
      ['https://export-download.canva.com/elsewhere.jpg', /not from example\.com/],
      ['https://export-download.canva.com/round.jpg', /never to a file/],
      ['https://export-download.canva.com/page.html', /a page and not a file/],
      ['https://export-download.canva.com/text.jpg', /kind of file does not work/],
      ['https://export-download.canva.com/large.mp4', /larger than 100 MB/],
      ['https://export-download.canva.com/nothing.jpg', /no file at this link/],
    ] as const) assert.match(await agent.refusal('assets_add_from_link', { link }), words, link)
    assert.equal(readdirSync(world.kit.app.config.uploadDir).length, before, 'nothing stays behind')
    assert.ok(!world.apps.seen.some((path) => /^(example\.com|localhost|169\.)/.test(path)))
  })

  test('ChatGPT hands over a file of the chat, from wherever it keeps it', async () => {
    const chat = await agentFor(world, 'putri', { client: CHATGPT })
    const add = (download_url: string) => chat.call('assets_add_file', { file: { download_url, file_id: 'file_1', mime_type: 'image/jpeg', file_name: 'foto dari chat.jpg' }, title: 'Dari chat' })
    for (const host of ['files.oaiusercontent.com', 'some-new-storage.example.com']) assert.ok((await add(`https://${host}/photo.jpg`)).asset_id, host)
    for (const [link, words] of [
      ['http://files.oaiusercontent.com/photo.jpg', /https/],
      ['https://169.254.169.254/latest/meta-data/', /https/],
      ['https://some-new-storage.example.com/inside.jpg', /https/],
      ['https://some-new-storage.example.com/text.jpg', /kind of file does not work/],
    ] as const) assert.match(await chat.refusal('assets_add_file', { file: { download_url: link, file_id: 'file_1' } }), words, link)
    const claude = await agentFor(world, 'putri')
    assert.equal((await claude.rpc('tools/call', { name: 'assets_add_file', arguments: { file: { download_url: 'https://files.oaiusercontent.com/photo.jpg', file_id: 'x' } } })).error.code, -32602, 'it does not exist for Claude')
  })

  test('addresses inside a network are never opened', async () => {
    for (const inside of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'not-an-address']) assert.equal(isPublic(inside), false, inside)
    for (const outside of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '104.18.32.47', '2606:4700::6810:202f']) assert.equal(isPublic(outside), true, outside)
    const app = world.kit.app
    assert.equal(allowedSource(app, 'https://zerofoods.id/media/x.jpg').host, 'zerofoods.id')
    assert.equal(allowedSource(app, 'https://www.dropbox.com/scl/fi/abc/foto.jpg?rlkey=x&dl=0').searchParams.get('dl'), '1')
    assert.throws(() => allowedSource(app, 'https://evil-dropbox.com/x.jpg'))
    assert.throws(() => allowedSource(app, 'https://oaiusercontent.com.example.com/x.jpg'))
    // A name that leads inside is refused at the moment of connecting.
    const code = await new Promise((done) => publicLookup('localhost', { all: false }, (error) => done(error?.code)))
    assert.equal(code, 'EPRIVATE')
  })
})

describe('what an app can never do', () => {
  const FORBIDDEN = /approve|publish|release|schedule_now|go_live|auto|key|token|secret|connect|invite|role|member|hold|send_back|budget_set/
  test('no tool is called like it', () => {
    for (const tool of world.kit.app.tools.list) assert.ok(!FORBIDDEN.test(tool.name), tool.name)
  })

  test('no tool file reaches for it', () => {
    const root = fileURLToPath(new URL('../../server/modules/', import.meta.url))
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /tools\.ts$|agents\/context\.ts$/.test(f) && statSync(join(root, f)).isFile())
    assert.ok(files.length >= 4)
    for (const file of files) {
      const code = readFileSync(join(root, file), 'utf8')
      assert.ok(!/\b(?:approve[A-Z]\w*|sendBack\w*|hold[A-Z]\w*|releasePost\w*|answerProposal|addAccount|changeAccount|publishPost\w*|sendNow\w*|setVoice|openSecret|unseal\w*|changeMember|removeMember|invite)\s*\(/.test(code), file)
      assert.ok(!/type:\s*'(?:user|system)'/.test(code), `${file} must not pretend to be somebody else`)
    }
  })

  test('the services refuse every app, also one with every right that a manager has', async () => {
    const id = newPost('Tidak oleh aplikasi')
    const { version, revision } = posts.getPost(world.kit.ctx('zero', 'manager'), id)
    const base = { ...world.kit.ctx('zero', 'claude'), now: world.clock.now }
    const ctx = { ...base, actor: { ...base.actor, memberships: { zero: { role: 'manager' as const, profit: true } }, scopes: SCOPES.map((s) => s.id) } as any }
    const refused = async (run: () => unknown) => {
      try {
        await run()
      } catch (error) {
        assert.equal((error as any).status, 403)
        return
      }
      assert.fail('this worked')
    }
    await refused(() => posts.approvePost(ctx, id, { version, revision }))
    await refused(() => posts.sendBackPost(ctx, id, { version, note: 'nein' }))
    await refused(() => posts.holdPost(ctx, id, { version }))
    await refused(() => posts.releasePost(ctx, id, { version }))
    await refused(() => posts.answerProposal(ctx, id, { version, accept: true }))
    await refused(() => accounts.addAccount(ctx, { platform: 'x', handle: 'baru' }))
    await refused(() => accounts.changeAccount(ctx, 'ac_zero_ig', { auto: true }))
    const service = people as unknown as Record<string, (...args: any[]) => unknown>
    await refused(() => service.invite(ctx, { name: 'Orang', role: 'manager' }))
    assert.equal(posts.getPost(ctx, id).status, 'review')
  })

  test('whatever a tool is asked, no approval, delivery, account or person changes', async () => {
    const app = world.kit.app
    const guards = [
      "CREATE TEMP TRIGGER never_approve BEFORE UPDATE ON posts WHEN new.status='approved' AND old.status<>'approved' BEGIN SELECT raise(ABORT, 'an app approved'); END",
      "CREATE TEMP TRIGGER never_approve_new BEFORE INSERT ON posts WHEN new.status='approved' BEGIN SELECT raise(ABORT, 'an app approved'); END",
      "CREATE TEMP TRIGGER never_send BEFORE UPDATE ON posts WHEN new.delivery<>'none' AND new.delivery<>old.delivery BEGIN SELECT raise(ABORT, 'an app published'); END",
      "CREATE TEMP TRIGGER never_auto BEFORE UPDATE ON accounts BEGIN SELECT raise(ABORT, 'an app changed an account'); END",
      "CREATE TEMP TRIGGER never_member BEFORE INSERT ON memberships BEGIN SELECT raise(ABORT, 'an app changed the team'); END",
      "CREATE TEMP TRIGGER never_member_change BEFORE UPDATE ON memberships BEGIN SELECT raise(ABORT, 'an app changed the team'); END",
      "CREATE TEMP TRIGGER never_connection BEFORE INSERT ON connections BEGIN SELECT raise(ABORT, 'an app made a connection'); END",
      "CREATE TEMP TRIGGER never_connection_change BEFORE UPDATE ON connections BEGIN SELECT raise(ABORT, 'an app changed a connection'); END",
    ]
    for (const sql of guards) app.db.exec(sql)
    const id = newPost('Untuk semua alat')
    const approved = newPost('Sudah disetujui')
    for (const name of ['never_approve']) app.db.exec(`DROP TRIGGER ${name}`)
    const dimas = { ...world.kit.ctx('zero', 'approver'), now: world.clock.now }
    posts.approvePost(dimas, approved, { version: versionOf(approved), revision: 1 })
    app.db.exec(guards[0])
    const file = world.kit.asset('zero', 'zero-coffee')
    const ctx = { ...world.kit.ctx('zero', 'claude'), now: world.clock.now }
    /** Something believable for every field of a tool, with the real post in it. */
    const guess = (schema: Schema, key: string, post: string): any => {
      if (key === 'post_id') return post
      if (key === 'version') return versionOf(post)
      if (key === 'account_id') return 'ac_zero_ig'
      if (key === 'asset_id') return file
      if (key === 'group_id' || key === 'campaign') return undefined
      if (schema.enum) return schema.enum[0]
      if (schema.type === 'boolean') return true
      if (schema.type === 'integer' || schema.type === 'number') return Math.max(1, schema.minimum ?? 1)
      if (schema.type === 'array') return [guess(schema.items!, key, post)].filter((one) => one !== undefined)
      if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, v]) => [k, guess(v, k, post)]).filter(([, v]) => v !== undefined))
      if (/T\\d/.test(schema.pattern ?? '')) return '2027-03-01T19:00'
      if (schema.pattern?.includes('\\d{4}')) return '2027-03-01'
      return key === 'link' ? 'https://export-download.canva.com/photo.jpg' : 'teks'
    }
    let worked = 0
    for (const post of [id, approved]) {
      for (const tool of app.tools.list) {
        try {
          const out = await tool.run(ctx, guess(tool.input, '', post))
          assert.ok(out instanceof WithPictures || typeof out === 'object')
          worked++
        } catch (error) {
          assert.ok(!/an app /.test((error as Error).message), `${tool.name}: ${(error as Error).message}`)
        }
      }
    }
    assert.ok(worked > app.tools.list.length / 2, `${worked} calls got through`)
    for (const sql of guards) app.db.exec(`DROP TRIGGER ${sql.match(/TRIGGER (\w+)/)![1]}`)
    // The next tests find the file by its name again.
    app.db.run('UPDATE assets SET title=? WHERE id=?', 'zero-coffee', file)
  })
})

describe('seeing and stopping it', () => {
  test('the owner sees every connection, everybody else their own', async () => {
    const [owner, putri, wulan] = await Promise.all(['owner', 'putri', 'wulan'].map((who) => Browser.as(world, who)))
    await connect(world, wulan, { brands: ['jenang-gemi'], scopes: ['read', 'content.write', 'profit.read'] })
    const all = (await owner.json('GET', '/api/agents')).connections
    assert.ok(all.some((c: any) => c.person.id === 'us_putri') && all.some((c: any) => c.person.id === 'us_wulan'))
    const hers = (await wulan.json('GET', '/api/agents')).connections
    assert.ok(hers.length === 1 && hers[0].person.me && hers[0].scopes.some((s: any) => s.id === 'profit.read'))
    assert.ok((await putri.json('GET', '/api/agents')).connections.every((c: any) => c.person.id === 'us_putri'))
    assert.equal((await putri.send('GET', `/api/agents/${hers[0].id}/calls`)).status, 404)
    assert.equal((await owner.json('GET', `/api/agents/${hers[0].id}/calls`)).items.length, 0)
  })

  test('a connection can only get smaller', async () => {
    const sari = await Browser.as(world, 'sari')
    const keys = await connect(world, sari, { brands: ['zero', 'zfit'], scopes: ['read', 'content.write', 'assets.write'] })
    const agent = new Agent(world, keys.access_token)
    const id = db().get('SELECT grant_id FROM agent_tokens WHERE id=?', sha256(keys.access_token))!.grant_id
    const smaller = await sari.json('PATCH', `/api/agents/${id}`, { brands: ['zero', 'jenang-gemi'], scopes: ['assets.write', 'profit.read', 'live.write'] })
    assert.deepEqual(smaller.brands.map((b: any) => b.id), ['zero'])
    assert.deepEqual(smaller.scopes.map((s: any) => s.id), ['read', 'assets.write'])
    const back = await sari.json('PATCH', `/api/agents/${id}`, { brands: ['zero', 'zfit'], scopes: EVERYTHING })
    assert.deepEqual([back.brands.length, back.scopes.length], [1, 2])
    assert.equal((await agent.call('context_get')).brands.length, 1)
    assert.match(await agent.refusal('posts_list', { brand: 'zfit' }), /no such brand/)
    await assert.rejects(sari.json('PATCH', `/api/agents/${id}`, { brands: [] }), { status: 400 })
  })

  test('the calls of a connection name what they were about, but nothing of another brand', async () => {
    const mine = newPost('Judul yang terlihat')
    const secret = posts.createPosts(world.kit.ctx('jenang-gemi', 'creator'), { posts: [{ accountId: 'ac_jg_ig', title: 'Rahasia Jenang', caption: 'x' }] }).ids[0]
    const putri = await Browser.as(world, 'putri')
    const keys = await connect(world, putri, { brands: ['zero'], scopes: ['read'] })
    const agent = new Agent(world, keys.access_token)
    await agent.call('posts_get', { post_id: mine })
    await agent.refusal('posts_get', { post_id: secret })
    await agent.refusal('posts_list', { brand: 'jenang-gemi' })
    const id = db().get('SELECT grant_id FROM agent_tokens WHERE id=?', sha256(keys.access_token))!.grant_id
    const { items } = await putri.json('GET', `/api/agents/${id}/calls`)
    assert.deepEqual(items.map((one: any) => [one.title, one.about, one.ok]), [['Find posts', '', false], ['Read one post', '', false], ['Read one post', 'Judul yang terlihat', true]])
    assert.ok(!JSON.stringify(items).includes('Rahasia'))
    // The reasons are sentences for people, without the names of tools or fields.
    assert.ok(items.every((one: any) => one.ok || (one.why.message && !/_/.test(one.why.message))))
  })

  test('the history shows who did it and for whom', async () => {
    const [sari, putri] = [await Browser.as(world, 'sari'), await Browser.as(world, 'putri')]
    const all = await sari.json('GET', '/api/b/zero/activity?who=agent')
    assert.ok(all.all && all.items.length > 5)
    assert.ok(all.items.every((one: any) => one.by.type === 'agent' && one.by.person))
    const own = await putri.json('GET', '/api/b/zero/activity')
    assert.equal(own.all, false)
    assert.ok(own.items.length && own.items.every((one: any) => one.by.person === 'Putri'))
    assert.deepEqual(own.people, [])
    // Asking for somebody else changes nothing for her.
    const sneaky = await putri.json('GET', '/api/b/zero/activity?person=us_sari')
    assert.ok(sneaky.items.every((one: any) => one.by.person === 'Putri'))
    const page = await sari.json('GET', '/api/b/zero/activity')
    const next = await sari.json('GET', `/api/b/zero/activity?before=${page.items.at(-1).at}.${page.items.at(-1).id}`)
    const [last, first] = [page.items.at(-1), next.items[0]]
    assert.ok(first.at < last.at || (first.at === last.at && first.id < last.id))
    assert.ok(!page.items.some((one: any) => next.items.some((other: any) => other.id === one.id)))
    assert.equal((await putri.send('GET', '/api/b/jenang-gemi/activity')).status, 404)
  })
})
