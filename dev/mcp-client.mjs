#!/usr/bin/env node
/**
 * A small app for the connection of the dashboard, to try it without Claude or ChatGPT. It goes the same way as they do: it finds the
 * sign-in, registers, asks the person, keeps its key and renews it.
 *
 *   node dev/mcp-client.mjs connect --as putri              the demo: signs in with the demo password and allows everything
 *   node dev/mcp-client.mjs connect                         prints an address; open it in the browser and press Allow
 *   node dev/mcp-client.mjs tools                           what this connection may use
 *   node dev/mcp-client.mjs call posts_list '{"status":"sent_back"}'
 *   node dev/mcp-client.mjs upload photo.jpg "Kopi pagi"    asks for an upload link and sends the file
 *   node dev/mcp-client.mjs guide                           what the app reads first
 *   node dev/mcp-client.mjs leave                           ends the connection
 *
 * --url http://localhost:4300   the dashboard        --brands zero,zfit   --scopes read,content.write   (with --as)
 * --name Claude                 what the dashboard calls this app
 * --old                         speaks the protocol from before 2026-07-28
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, dirname, resolve } from 'node:path'

const args = process.argv.slice(2)
const option = (name) => {
  const at = args.indexOf('--' + name)
  return at < 0 ? undefined : args.splice(at, 2)[1]
}
const flag = (name) => {
  const at = args.indexOf('--' + name)
  return at >= 0 && !!args.splice(at, 1)
}
const base = (option('url') ?? `http://localhost:${process.env.PORT || 4300}`).replace(/\/+$/, '')
const [as, brands, scopes, name, old] = [option('as'), option('brands'), option('scopes'), option('name') ?? 'Terminal', flag('old')]
const file = resolve(process.env.MCP_KEYS ?? '.demo/mcp-client.json')
const [command = 'help', ...rest] = args
const stop = (text) => (console.error(text), process.exit(1))
const show = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2))

const saved = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8'))[base] : undefined)
const keep = (keys) => {
  mkdirSync(dirname(file), { recursive: true })
  const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  if (keys) all[base] = keys
  else delete all[base]
  writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 })
}
const json = async (address, init) => {
  const res = await fetch(address, init)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${res.status} ${body.error_description ?? body.error ?? res.statusText}`)
  return body
}
const form = (address, fields) => json(address, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) })

/* ---- Signing in ---- */

async function connect() {
  const first = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  const about = first.headers.get('www-authenticate')?.match(/resource_metadata="([^"]+)"/)?.[1]
  if (first.status !== 401 || !about) stop(`${base}/mcp does not ask for a sign-in (${first.status}).`)
  const resource = await json(about)
  const issuer = resource.authorization_servers[0]
  const server = await json(`${issuer}/.well-known/oauth-authorization-server`)

  let arrived
  const answer = new Promise((done) => (arrived = done))
  const listener = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname !== '/callback') return void res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<p style="font:16px system-ui;padding:40px">Done. You can close this window.</p>')
    arrived(url.searchParams)
  })
  await new Promise((done) => listener.listen(0, '127.0.0.1', done))
  const redirect = `http://127.0.0.1:${listener.address().port}/callback`
  const client = await json(server.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }) })
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(12).toString('hex')
  const ask = new URL(server.authorization_endpoint)
  ask.search = new URLSearchParams({
    response_type: 'code', client_id: client.client_id, redirect_uri: redirect, state, resource: resource.resource,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', scope: scopes?.replaceAll(',', ' ') ?? resource.scopes_supported.join(' '),
  })

  if (as) await allow(ask)
  else console.log(`Open this address, and press Allow:\n\n  ${ask.href}\n`)
  const back = await answer
  listener.close()
  if (back.get('error')) stop(`Not allowed: ${back.get('error_description') ?? back.get('error')}`)
  if (back.get('state') !== state || back.get('iss') !== server.issuer) stop('The answer does not belong to this request.')
  const keys = await form(server.token_endpoint, { grant_type: 'authorization_code', code: back.get('code'), redirect_uri: redirect, client_id: client.client_id, code_verifier: verifier, resource: resource.resource })
  keep({ ...keys, client_id: client.client_id, token_endpoint: server.token_endpoint, revocation_endpoint: server.revocation_endpoint, until: Date.now() + keys.expires_in * 1000 })
  console.log(`Connected. It may: ${keys.scope}`)
}

/** What the browser does when somebody presses Allow. Only for the demo, where everybody has the same password. */
async function allow(ask) {
  const page = await fetch(ask, { redirect: 'manual' })
  if (page.status !== 200) stop(`The question does not open (${page.status}).`)
  const headers = { 'Content-Type': 'application/json', Origin: base, 'X-ZFM': '1' }
  const signIn = await fetch(`${base}/api/sign-in`, { method: 'POST', headers, body: JSON.stringify({ login: as, password: process.env.DEMO_PASSWORD ?? 'demo-marketing' }) })
  if (!signIn.ok) stop(`${as} cannot sign in.`)
  headers.Cookie = signIn.headers.getSetCookie()[0].split(';')[0]
  const query = ask.searchParams.toString()
  const question = await json(`${base}/api/agents/ask?${query}`, { headers })
  const wish = { query, brands: brands?.split(',') ?? question.brands.map((b) => b.id), scopes: scopes?.split(',') ?? question.scopes.filter((s) => s.on).map((s) => s.id), days: 30, replace: true }
  const { to } = await json(`${base}/api/agents/allow`, { method: 'POST', headers, body: JSON.stringify(wish) })
  await fetch(to)
}

async function key() {
  const keys = saved()
  if (!keys) stop('Not connected yet. Run: node dev/mcp-client.mjs connect --as putri')
  if (keys.until - Date.now() > 60_000) return keys.access_token
  const next = await form(keys.token_endpoint, { grant_type: 'refresh_token', refresh_token: keys.refresh_token, client_id: keys.client_id }).catch((error) => (keep(null), stop(`${error.message}`)))
  keep({ ...keys, ...next, until: Date.now() + next.expires_in * 1000 })
  return next.access_token
}

/* ---- Talking ---- */

const NOW = '2026-07-28'
const BEFORE = '2025-11-25'
async function rpc(method, params = {}) {
  const headers = { Authorization: `Bearer ${await key()}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': old ? BEFORE : NOW }
  if (!old) {
    headers['Mcp-Method'] = method
    if (params.name ?? params.uri) headers['Mcp-Name'] = params.name ?? params.uri
    params = { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': NOW, 'io.modelcontextprotocol/clientInfo': { name: 'terminal', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } }
  }
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const body = await res.json()
  if (res.status === 401) stop('The connection has ended. Connect again.')
  if (body.error && !body.result) stop(`${body.error.code ?? ''} ${body.error.message ?? body.error}`)
  return body.result
}
async function call(name, input) {
  const result = await rpc('tools/call', { name, arguments: input })
  if (result.isError) stop(result.content[0].text)
  return result
}

const commands = {
  connect,
  async tools() {
    for (const tool of (await rpc('tools/list')).tools) console.log(`${tool.name.padEnd(24)} ${tool.annotations.readOnlyHint ? '      ' : 'writes'}  ${tool.title}`)
  },
  async call() {
    const result = await call(rest[0], rest[1] ? JSON.parse(rest[1]) : {})
    show(JSON.parse(result.content[0].text))
    for (const part of result.content.slice(1)) console.log(part.type === 'image' ? `[picture: ${part.mimeType}, ${Math.round((part.data.length * 3) / 4 / 1024)} KB]` : part.text)
  },
  async upload() {
    const [path, title] = rest
    const { structuredContent: link } = await call('assets_upload_link', { name: basename(path), bytes: statSync(path).size, ...(title ? { title } : {}), ...(brands ? { brand: brands } : {}) })
    show(await json(link.address, { method: 'PUT', body: readFileSync(path) }))
  },
  async guide() {
    const hello = old ? await rpc('initialize', { protocolVersion: BEFORE, capabilities: {}, clientInfo: { name: 'terminal', version: '1' } }) : await rpc('server/discover')
    show(hello.instructions)
    show('\n' + (await rpc('resources/read', { uri: 'zfm://guide' })).contents[0].text)
  },
  async leave() {
    const keys = saved()
    if (!keys) return
    await form(keys.revocation_endpoint, { token: keys.refresh_token, client_id: keys.client_id })
    keep(null)
    if (existsSync(file) && readFileSync(file, 'utf8').trim() === '{}') rmSync(file)
    console.log('The connection has ended.')
  },
  help: () => show(readFileSync(new URL(import.meta.url), 'utf8').match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^ \* ?/gm, '').trim()),
}
await (commands[command] ?? commands.help)()
