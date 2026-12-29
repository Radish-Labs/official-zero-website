import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '../../server/core/http.ts'
import { openSeed, PASSWORD, type Seed } from '../../dev/seed/kit.ts'
import { start as startApps, type FakeApps } from '../../dev/fakes/apps.ts'

/** The real server on a free port, with the demo people, and a browser and an app that talk to it over HTTP. */
export type World = {
  kit: Seed
  origin: string
  apps: FakeApps
  clock: { now: number }
  close(): Promise<void>
}

export async function openWorld(now = Date.parse('2026-12-28T03:00:00Z'), more: Record<string, string> = {}): Promise<World> {
  const home = mkdtempSync(join(process.env.TEST_HOME ?? tmpdir(), 'zfm-agents-'))
  const web = join(home, 'web')
  const apps = await startApps(0)
  let kit: Seed | null = null
  const server: Server = createServer((req, res) => void serve(kit!.app, req, res))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`
  const env = { APP_MODE: 'test', APP_HOME: join(home, 'data'), APP_WEB: web, APP_ORIGIN: origin, ENDPOINT_APPS: apps.url, ...more }
  const { mkdirSync } = await import('node:fs')
  mkdirSync(web, { recursive: true })
  mkdirSync(join(home, 'data'), { recursive: true })
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>app</title>')
  kit = await openSeed(env, now)
  const clock = { now }
  // One clock for everything, that a test can turn forward.
  kit.app.now = () => clock.now
  kit.app.ctx = (actor, brand) => ({ app: kit!.app, db: kit!.app.db, actor, brand: brand as never, now: clock.now })
  return {
    kit,
    origin,
    apps,
    clock,
    async close() {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
      await apps.close()
      kit!.app.db.close()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

/* ---- A person in a browser ---- */

export class Browser {
  world: World
  private jar = new Map<string, string>()
  constructor(world: World) {
    this.world = world
  }
  get cookie() {
    return [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ')
  }
  static async as(world: World, login: string): Promise<Browser> {
    const browser = new Browser(world)
    const res = await browser.send('POST', '/api/sign-in', { login, password: PASSWORD })
    if (res.status !== 200) throw new Error(`${login} cannot sign in: ${res.status} ${await res.text()}`)
    return browser
  }
  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const res = await fetch(this.world.origin + path, {
      method,
      redirect: 'manual',
      headers: { ...(this.cookie ? { Cookie: this.cookie } : {}), Origin: this.world.origin, 'X-ZFM': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    for (const set of res.headers.getSetCookie()) {
      const [, name, value] = set.match(/^([^=]+)=([^;]*)/)!
      if (value) this.jar.set(name, value)
      else this.jar.delete(name)
    }
    return res
  }
  async json<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.send(method, path, body)
    const out = await res.json()
    if (!res.ok) throw Object.assign(new Error(out.error ?? res.statusText), { status: res.status, body: out })
    return out
  }
}

/* ---- An app ---- */

export const CLAUDE = { id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', redirect: 'https://claude.ai/api/mcp/auth_callback' }
export const CHATGPT = { id: 'https://chatgpt.com/oauth/client.json', redirect: 'https://chatgpt.com/connector/oauth/demo' }

export const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

export const askQuery = (world: World, client: { id: string; redirect: string }, challenge: string, more: Record<string, string> = {}) =>
  new URLSearchParams({ response_type: 'code', client_id: client.id, redirect_uri: client.redirect, code_challenge: challenge, code_challenge_method: 'S256', resource: `${world.origin}/mcp`, state: 'st-1', scope: 'read content.write', ...more }).toString()

export const post = (world: World, path: string, fields: Record<string, string>) =>
  fetch(world.origin + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() })

export type Keys = { access_token: string; refresh_token: string; scope: string; expires_in: number }
export type Wish = { brands?: string[]; scopes?: string[]; days?: number; replace?: boolean; client?: { id: string; redirect: string } }

export const EVERYTHING = ['read', 'content.write', 'assets.write', 'campaigns.write', 'pages.write', 'live.write', 'metrics.write']

/** The whole way from the question to the keys, as Claude and ChatGPT go it. */
export async function connect(world: World, person: Browser, wish: Wish = {}): Promise<Keys & { client: { id: string; redirect: string } }> {
  const client = wish.client ?? CLAUDE
  const { verifier, challenge } = pkce()
  const query = askQuery(world, client, challenge, { scope: (wish.scopes ?? EVERYTHING).join(' ') })
  const { to } = await person.json('POST', '/api/agents/allow', { query, brands: wish.brands ?? ['zero'], scopes: wish.scopes ?? EVERYTHING, days: wish.days ?? 90, replace: wish.replace })
  const code = new URL(to).searchParams.get('code')!
  const res = await post(world, '/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: client.redirect, client_id: client.id, code_verifier: verifier, resource: `${world.origin}/mcp` })
  const keys = await res.json()
  if (!res.ok) throw new Error(JSON.stringify(keys))
  return { ...keys, client }
}

export class Agent {
  world: World
  token: string
  next = 1
  version = '2025-11-25'
  constructor(world: World, token: string) {
    this.world = world
    this.token = token
  }
  raw(body: unknown, headers: Record<string, string> = {}, method = 'POST'): Promise<Response> {
    return fetch(this.world.origin + '/mcp', {
      method,
      headers: { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
      body: method === 'POST' ? JSON.stringify(body) : undefined,
    })
  }
  async rpc(method: string, params?: unknown): Promise<any> {
    const res = await this.raw({ jsonrpc: '2.0', id: this.next++, method, ...(params ? { params } : {}) }, { 'MCP-Protocol-Version': this.version })
    return res.json()
  }
  /** One tool call. Returns the data, or throws the sentence that the model would read. */
  async call<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { result, error } = await this.rpc('tools/call', { name, arguments: args })
    if (error) throw new Error(`protocol ${error.code}: ${error.message}`)
    if (result.isError) throw new Error(result.content[0].text)
    return result.structuredContent
  }
  async refusal(name: string, args: Record<string, unknown> = {}): Promise<string> {
    try {
      const out = await this.call(name, args)
      throw Object.assign(new Error(`${name} worked: ${JSON.stringify(out).slice(0, 300)}`), { worked: true })
    } catch (error) {
      if ((error as { worked?: boolean }).worked) throw error
      return (error as Error).message
    }
  }
}

export const agentFor = async (world: World, login: string, wish: Wish = {}) => new Agent(world, (await connect(world, await Browser.as(world, login), wish)).access_token)
