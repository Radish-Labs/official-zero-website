import type { App } from '../../core/app.ts'
import { json } from '../../core/db.ts'
import { sha256 } from '../../core/ids.ts'
import { limit } from '../../core/limits.ts'
import { DAY, HOUR } from '../../../shared/time.ts'
import { OAuthError } from './errors.ts'

/**
 * Which apps may connect. Not the name decides, because anybody can call an app “Claude”, but the address that the key goes back to:
 * Claude, ChatGPT, or a program on the person's own computer. Nothing else is accepted.
 */
export type Via = 'claude.ai' | 'chatgpt.com' | 'local'
export type Client = { id: string; name: string; redirects: string[] }

const HOSTED: { via: Via; match: RegExp }[] = [
  { via: 'claude.ai', match: /^https:\/\/claude\.(?:ai|com)\/api\/mcp\/auth_callback$/ },
  { via: 'chatgpt.com', match: /^https:\/\/chatgpt\.com\/connector_platform_oauth_redirect$/ },
  { via: 'chatgpt.com', match: /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,200}$/ },
]
/** Claude Code, Codex and the MCP Inspector listen on this computer, on a port that they pick each time. */
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(?::([1-9]\d{0,4}))?((?:\/oauth)?\/callback(?:\/[A-Za-z0-9_-]{1,200})?)$/

export function viaOf(redirect: string): Via | null {
  if (LOCAL.test(redirect) && Number(redirect.match(LOCAL)![2] ?? 80) <= 65535) return 'local'
  return HOSTED.find((h) => h.match.test(redirect))?.via ?? null
}

/** The whole address has to be the same. Only the port of a program on this computer may differ. */
export function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true
  const a = registered.match(LOCAL)
  const b = asked.match(LOCAL)
  return !!a && !!b && a[1] === b[1] && a[3] === b[3]
}

/** What people see. The well-known homes have their own names; a local program may say what it is called. */
export function appName(via: Via, said: string): string {
  const name = cleanName(said)
  if (via === 'claude.ai') return 'Claude'
  if (via === 'chatgpt.com') return 'ChatGPT'
  return name || 'App on this computer'
}
const cleanName = (value: unknown) =>
  (typeof value === 'string' ? value : '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} .,'()+&-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)

/* ---- Apps that describe themselves at an address of their own (Client ID Metadata Documents) ---- */

const HOMES = ['claude.ai', 'claude.com', 'chatgpt.com', 'openai.com']
const LARGEST = 64 * 1024

export async function findClient(app: App, id: string): Promise<Client> {
  if (/^https:\/\//.test(id)) return described(app, id)
  const row = app.db.get('SELECT * FROM oauth_clients WHERE id=?', id)
  if (!row) throw new OAuthError('invalid_client', 'This app is not registered here. Remove the connection in the app and add it again.')
  return { id: row.id, name: row.name, redirects: json(row.redirects, []) }
}

async function described(app: App, id: string): Promise<Client> {
  const refuse = (why: string) => new OAuthError('invalid_client', why)
  let url: URL
  try {
    url = new URL(id)
  } catch {
    throw refuse('This app has no valid address.')
  }
  // Only the makers of Claude and ChatGPT, so this can never be used to make the server open some other address.
  const known = HOMES.includes(url.hostname) && !url.port && !url.username && !url.password && !url.hash && url.pathname.length > 1 && url.href === id && id.length <= 500
  if (!known) throw refuse('Only Claude and ChatGPT can connect.')
  const row = app.db.get('SELECT * FROM oauth_clients WHERE id=?', id)
  const now = app.now()
  if (row && json<{ until?: number }>(row.info, {}).until! > now) return { id, name: row.name, redirects: json(row.redirects, []) }
  try {
    const { document, seconds } = await read(app, url)
    if (document.client_id !== id) throw refuse('The description of this app does not match its address.')
    const redirects = cleanRedirects(document.redirect_uris)
    if (!redirects.length) throw refuse('This app has no return address that is allowed here.')
    const client = { id, name: cleanName(document.client_name) || 'App', redirects }
    const until = now + Math.min(DAY, Math.max(5 * 60_000, seconds * 1000))
    app.db.run(
      `INSERT INTO oauth_clients (id, name, redirects, info, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name=excluded.name, redirects=excluded.redirects, info=excluded.info`,
      id,
      client.name,
      JSON.stringify(redirects),
      JSON.stringify({ kind: 'described', until }),
      now,
    )
    return client
  } catch (error) {
    if (error instanceof OAuthError) throw error
    app.log('error', `client description ${url.host}`, error)
    // A short outage at the other side must not stop somebody who connected before.
    if (row) return { id, name: row.name, redirects: json(row.redirects, []) }
    throw new OAuthError('temporarily_unavailable', 'The app could not be checked right now. Try again in a minute.')
  }
}

async function read(app: App, url: URL): Promise<{ document: Record<string, unknown>; seconds: number }> {
  // In tests and in the demo, dev/fakes/apps.ts plays both makers.
  const fake = app.config.endpoints.apps
  if (!fake && (app.config.mode === 'test' || app.config.mode === 'demo')) throw new Error('is outside, and this copy stays offline')
  const response = await fetch(fake ? `${fake}/${url.host}${url.pathname}${url.search}` : url.href, {
    headers: { Accept: 'application/json', 'User-Agent': 'marketing-dashboard' },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  if (response.status === 404 || response.status === 410) throw new OAuthError('invalid_client', 'There is no app at this address.')
  if (!response.ok || !response.body) throw new Error(`answered ${response.status}`)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > LARGEST) throw new OAuthError('invalid_client', 'The description of this app is too long.')
    parts.push(part)
  }
  const document = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('is not an object')
  const seconds = Number(String(response.headers.get('cache-control') ?? '').match(/max-age=(\d+)/)?.[1] ?? 3600)
  return { document, seconds }
}

const cleanRedirects = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length <= 500 && viaOf(v) !== null).slice(0, 10) : [])

/* ---- Apps that register (RFC 7591) ---- */

/** Nobody ever let this app in. */
export const UNUSED = 'used_at IS NULL AND id NOT IN (SELECT client_id FROM agent_grants)'

/**
 * Everything in the answer is what we keep, also where the app asked for something else.
 *
 * Anybody can register, so nobody may stand in the way of the others. The same app always gets the same client: Claude registers anew
 * for every connection, and there is nothing secret in it. What nobody allowed is kept for a day, and when too many of them wait, the
 * oldest make room.
 */
export function register(app: App, input: unknown, ip: string) {
  const body = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>
  const asked = Array.isArray(body.redirect_uris) ? body.redirect_uris : []
  const redirects = cleanRedirects(asked)
  if (!asked.length || redirects.length !== asked.length) throw new OAuthError('invalid_redirect_uri', 'Only Claude, ChatGPT and programs on this computer can connect.')
  const method = body.token_endpoint_auth_method
  if (method !== undefined && method !== 'none') throw new OAuthError('invalid_client_metadata', 'Use token_endpoint_auth_method "none" with PKCE.')
  const now = app.now()
  const name = appName(viaOf(redirects[0])!, String(body.client_name ?? ''))
  // A program on this computer picks another port each time, so the port does not count.
  const id = 'ap_' + sha256(JSON.stringify([name, redirects.map((r) => r.replace(LOCAL, 'http://$1$3')).sort()])).slice(0, 24)
  if (!app.db.get('SELECT 1 FROM oauth_clients WHERE id=?', id)) limit(app.db, now, 'agent-register', ip, REGISTRATIONS.one, REGISTRATIONS.window)
  app.db.tx(() => {
    app.db.run(`DELETE FROM oauth_clients WHERE ${UNUSED} AND created_at < ?`, now - DAY)
    app.db.run(`DELETE FROM oauth_clients WHERE id IN (SELECT id FROM oauth_clients WHERE ${UNUSED} ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?)`, REGISTRATIONS.waiting - 1)
    app.db.run(
      `INSERT INTO oauth_clients (id, name, redirects, info, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET created_at=excluded.created_at WHERE used_at IS NULL`,
      id, name, JSON.stringify(redirects), JSON.stringify({ kind: 'registered' }), now,
    )
  })
  return {
    client_id: id,
    client_id_issued_at: Math.floor(now / 1000),
    client_name: name,
    redirect_uris: redirects,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }
}

/** How many new apps one address may register in an hour, and how many may wait here until somebody allows them. */
export const REGISTRATIONS = { one: 40, window: HOUR, waiting: 1000 }
