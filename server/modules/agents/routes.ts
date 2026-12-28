import { join } from 'node:path'
import type { App } from '../../core/app.ts'
import { Reply, fileReply, type Call } from '../../core/http.ts'
import { limit } from '../../core/limits.ts'
import { accept } from '../../core/tools.ts'
import { Problem } from '../../core/errors.ts'
import { s } from '../../../shared/schema.ts'
import { MINUTE } from '../../../shared/time.ts'
import { activity } from './activity.ts'
import { register, REGISTRATIONS } from './clients.ts'
import { OAuthError } from './errors.ts'
import { endConnection, endGrants, getConnection, listCalls, listConnections, liveAgent, reduceConnection, resourceOf } from './grants.ts'
import { handle, originAllowed, unauthorized } from './mcp.ts'
import { allow, askInfo, AskError, deny, readAsk, resourceMetadata, revoke, serverMetadata, token } from './oauth.ts'
import { refusedPage } from './refused.ts'
import { getVoice, LONGEST_VOICE, setVoice } from './voice.ts'

const PUBLIC = { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' }
const PRIVATE = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache' }

export function agentRoutes(app: App) {
  const r = app.router

  /* ---- How an app finds its way in ---- */

  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    r.get(path, 'public', () => new Reply(JSON.stringify(resourceMetadata(app)), PUBLIC))
  }
  for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp']) {
    r.get(path, 'public', () => new Reply(JSON.stringify(serverMetadata(app)), PUBLIC))
  }

  r.post('/oauth/register', 'public', (call) =>
    oauth(async () => {
      limit(app.db, app.now(), 'agent-register', call.ip, REGISTRATIONS.one, REGISTRATIONS.window)
      limit(app.db, app.now(), 'agent-register-all', '', REGISTRATIONS.all, REGISTRATIONS.window)
      return new Reply(JSON.stringify(register(app, await jsonOf(call))), PRIVATE, 201)
    }),
  )

  // The page of the dashboard, once the request makes sense. An app with a wrong address never gets a redirect.
  r.get('/oauth/authorize', 'public', async (call) => {
    limit(app.db, app.now(), 'agent-ask', call.ip, 120, 15 * MINUTE)
    try {
      await readAsk(app, call.query)
    } catch (error) {
      if (!(error instanceof AskError)) throw error
      if (error.back) return new Reply(null, { Location: error.back, 'Cache-Control': 'no-store' }, 302)
      return refusedPage(app, call.req, error.code)
    }
    return fileReply(join(app.config.webDir, 'index.html'), { ...pageHeaders(), 'Content-Type': 'text/html; charset=utf-8' })
  })

  r.post('/oauth/token', 'public', (call) =>
    oauth(async () => {
      limit(app.db, app.now(), 'agent-token', call.ip, 600, 15 * MINUTE)
      return new Reply(JSON.stringify(token(app, await formOf(call))), PRIVATE)
    }),
  )
  r.post('/oauth/revoke', 'public', (call) =>
    oauth(async () => {
      revoke(app, await formOf(call))
      return new Reply('{}', PRIVATE)
    }),
  )

  /* ---- The connection itself ---- */

  const mcp = async (call: Call) => {
    // The key comes first, also for a plain GET: that is how some apps look for the sign-in.
    const given = String(call.req.headers.authorization ?? '').match(/^Bearer\s+(\S{1,200})$/i)?.[1]
    const live = given ? liveAgent(app, given) : null
    if (!live) return unauthorized(app, !!given)
    const origin = call.req.headers.origin
    if (!originAllowed(app, origin)) {
      app.log('error', `an app came from ${String(origin).slice(0, 100)}, which is not allowed`)
      return new Reply(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This origin is not allowed.' } }), PRIVATE, 403)
    }
    if (call.method !== 'POST') return new Reply(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed' } }), { ...PRIVATE, Allow: 'POST' }, 405)
    let body: unknown
    try {
      body = JSON.parse((await call.bytes(1_000_000)).toString('utf8'))
    } catch (error) {
      const large = error instanceof Problem
      return new Reply(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: large ? -32600 : -32700, message: large ? 'This message is larger than 1 MB. Send files with assets_upload_link.' : 'This is not JSON.' } }), PRIVATE, large ? 413 : 400)
    }
    return handle(app, live, call.req.headers, body)
  }
  r.post('/mcp', 'public', mcp)
  r.get('/mcp', 'public', mcp)
  r.delete('/mcp', 'public', mcp)

  /* ---- For the person ---- */

  r.get('/api/agents/ask', 'person', ({ actor, query }) => askInfo(app, actor, query))
  const query = s.text(6000)
  r.post('/api/agents/allow', 'person', async (call) => {
    const input = accept(s.object({ query, brands: s.list(s.text(20), 3), scopes: s.list(s.text(30), 20), days: s.int(1, 366), replace: s.bool() }, ['query', 'brands', 'scopes', 'days']), await call.body(20_000))
    return allow(app, call.actor, new URLSearchParams(input.query), input)
  })
  r.post('/api/agents/deny', 'person', async (call) => deny(app, call.actor, new URLSearchParams(accept(s.object({ query }, ['query']), await call.body(20_000)).query)))

  r.get('/api/agents', 'person', ({ actor }) => ({ address: resourceOf(app), connections: listConnections(app, actor) }))
  // All of one's own at once, for somebody who chose a new password because the old one got around.
  r.delete('/api/agents', 'person', ({ actor }) => endGrants(app, actor.id, actor))
  r.get('/api/agents/:id', 'person', ({ actor, params }) => getConnection(app, actor, params.id))
  r.get('/api/agents/:id/calls', 'person', ({ actor, params, query: q }) => listCalls(app, actor, params.id, Number(q.get('before')) || undefined))
  r.patch('/api/agents/:id', 'person', async (call) =>
    reduceConnection(app, call.actor, call.params.id, accept(s.object({ brands: s.list(s.text(20), 3), scopes: s.list(s.text(30), 20) }), await call.body(4000))),
  )
  r.delete('/api/agents/:id', 'person', ({ actor, params }) => endConnection(app, actor, params.id))

  r.get('/api/b/:brand/voice', 'view', ({ ctx }) => getVoice(ctx))
  r.put('/api/b/:brand/voice', 'manage', async (call) => setVoice(call.ctx, accept(s.object({ text: s.text(LONGEST_VOICE + 200) }, ['text']), await call.body(30_000))))
  r.get('/api/b/:brand/activity', 'view', ({ ctx, query: q }) =>
    activity(ctx, { who: q.get('who') ?? undefined, person: q.get('person') ?? undefined, kind: q.get('kind') ?? undefined, before: q.get('before') ?? undefined }),
  )
}

/**
 * The question opens in a window of Claude or ChatGPT. That window has to stay connected to the page that opened it, or the app thinks that
 * the person closed it; everything else stays as strict as on the other pages. Nobody can show this page inside theirs.
 */
const pageHeaders = () => ({
  'Cache-Control': 'no-store',
  'Cross-Origin-Opener-Policy': 'unsafe-none',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    // Allow and Don't allow are requests of our own page. No form may ever leave from here.
    "form-action 'self'",
  ].join('; '),
})

/** Refusals in the shape that OAuth prescribes. */
async function oauth(work: () => Promise<Reply>): Promise<Reply> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof OAuthError) return new Reply(JSON.stringify({ error: error.code, error_description: error.message }), PRIVATE, error.code === 'invalid_client' ? 401 : error.code === 'temporarily_unavailable' ? 503 : 400)
    if (error instanceof Problem) return new Reply(JSON.stringify({ error: error.status === 429 ? 'slow_down' : 'invalid_request', error_description: error.text }), { ...PRIVATE, ...(error.status === 429 ? { 'Retry-After': '900' } : {}) }, error.status)
    throw error
  }
}

async function formOf(call: Call): Promise<URLSearchParams> {
  if (!String(call.req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) throw new OAuthError('invalid_request', 'Send this as application/x-www-form-urlencoded.')
  return new URLSearchParams((await call.bytes(16_000)).toString('utf8'))
}
async function jsonOf(call: Call): Promise<unknown> {
  try {
    return JSON.parse((await call.bytes(16_000)).toString('utf8'))
  } catch {
    throw new OAuthError('invalid_client_metadata', 'Send this as JSON.')
  }
}
