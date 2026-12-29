import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { isIP } from 'node:net'
import { gzipSync } from 'node:zlib'
import type { App } from './app.ts'
import type { Actor } from './actor.ts'
import type { Need } from '../../shared/access.ts'
import { isBrand, type BrandId } from '../../shared/brands.ts'
import { Problem, check, fail } from './errors.ts'
import { requireBrand } from './actor.ts'
import { digestOf } from './ids.ts'
import { browserActor } from './sessions.ts'
import { once } from './once.ts'
import type { Ctx } from './ctx.ts'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** What a route hands back. Plain objects become JSON. */
export class Reply {
  status: number
  headers: Record<string, string | string[]>
  body: string | Buffer | null
  file?: string
  constructor(body: string | Buffer | null, headers: Record<string, string | string[]> = {}, status = 200) {
    this.body = body
    this.headers = headers
    this.status = status
  }
}

export type Call = {
  app: App
  req: IncomingMessage
  method: Method
  url: URL
  params: Record<string, string>
  query: URLSearchParams
  ip: string
  /** Set for every route except public ones. */
  actor: Actor
  /** Ready to hand to a service function. The brand is already checked. */
  ctx: Ctx
  body<T = any>(limit?: number): Promise<T>
  bytes(limit: number): Promise<Buffer>
}

export type Access =
  /** Anyone on the internet. The route checks its own token or signature. */
  | 'public'
  /** Any signed-in person. */
  | 'person'
  /** The owner. */
  | 'owner'
  /** Signed in, with this permission in the brand that the address names. */
  | Need

type Handler = (call: Call) => unknown
type Route = { method: Method; parts: string[]; access: Access; handler: Handler; pattern: string }

export class Router {
  routes: Route[] = []
  add(method: Method, pattern: string, access: Access, handler: Handler) {
    const brandRoute = pattern.startsWith('/api/b/:brand/') || pattern === '/api/b/:brand'
    if (['view', 'create', 'approve', 'manage', 'profit'].includes(access) !== brandRoute) {
      throw new Error(`${pattern}: brand permissions belong to /api/b/:brand/… and nowhere else`)
    }
    this.routes.push({ method, pattern, parts: pattern.split('/').slice(1), access, handler })
  }
  get(pattern: string, access: Access, handler: Handler) {
    this.add('GET', pattern, access, handler)
  }
  post(pattern: string, access: Access, handler: Handler) {
    this.add('POST', pattern, access, handler)
  }
  put(pattern: string, access: Access, handler: Handler) {
    this.add('PUT', pattern, access, handler)
  }
  patch(pattern: string, access: Access, handler: Handler) {
    this.add('PATCH', pattern, access, handler)
  }
  delete(pattern: string, access: Access, handler: Handler) {
    this.add('DELETE', pattern, access, handler)
  }
  match(method: string, path: string): { route: Route; params: Record<string, string> } | 'method' | null {
    const parts = path.split('/').slice(1)
    let other = false
    for (const route of this.routes) {
      if (route.parts.length !== parts.length) continue
      const params: Record<string, string> = {}
      const ok = route.parts.every((part, i) => {
        if (part.startsWith(':')) {
          if (!parts[i]) return false
          try {
            params[part.slice(1)] = decodeURIComponent(parts[i])
          } catch {
            return false
          }
          return true
        }
        return part === parts[i]
      })
      if (!ok) continue
      if (route.method === method) return { route, params }
      other = true
    }
    return other ? 'method' : null
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
}

export function clientIp(req: IncomingMessage): string {
  // Hostinger's proxy adds the visitor's address as the last entry. Anything before it can be made up by the visitor.
  const last = String(req.headers['x-forwarded-for'] || '').split(',').at(-1)?.trim() || ''
  return oneVisitor(isIP(last) ? last : req.socket?.remoteAddress || 'unknown')
}
/** With IPv6, every home and every phone has a whole block of addresses. All that count attempts count the block, which is its first half. */
function oneVisitor(ip: string): string {
  if (isIP(ip) !== 6 || /^::ffff:[\d.]+$/i.test(ip)) return ip
  const [left, right] = ip.split('::').map((half) => (half ? half.split(':') : []))
  const parts = right ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left
  return parts.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '').toLowerCase()).join(':')
}

function security(app: App, res: ServerResponse, path: string) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  if (app.config.mode === 'live') res.setHeader('Strict-Transport-Security', 'max-age=31536000')
  if (!path.startsWith('/api/pages/frame/')) res.setHeader('X-Frame-Options', 'DENY')
}

function pagePolicy(app: App) {
  const sites = [...new Set(Object.values(app.config.sites))].join(' ')
  return [
    "default-src 'self'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "connect-src 'self'",
    `frame-src 'self' blob: ${sites}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'self'",
  ].join('; ')
}

async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer> {
  const stated = Number(req.headers['content-length'] || 0)
  if (stated > limit) fail(413, 'That is too large to send in one go.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > limit) fail(413, 'That is too large to send in one go.')
    chunks.push(part as Buffer)
  }
  return Buffer.concat(chunks)
}

/** Browser changes must come from our own page. The cookie is SameSite=Lax; this closes the rest. */
export function sameOrigin(app: App, req: IncomingMessage) {
  const origin = req.headers.origin
  const site = req.headers['sec-fetch-site']
  const { mode } = app.config
  // The demo holds nothing real, so a phone in the same Wi-Fi may use it at the address of the computer.
  const ours = origin === app.config.origin || (mode !== 'live' && isLocal(origin)) || (mode === 'demo' && origin === `http://${req.headers.host}`)
  const ok = origin ? ours : site === 'same-origin'
  check(ok && req.headers['x-zfm'] === '1', 'This request did not come from the dashboard. Reload the page and try again.', 403)
}
const isLocal = (origin = '') => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)

export async function serve(app: App, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const started = Date.now()
  let url: URL
  try {
    url = new URL(req.url || '/', app.config.origin)
  } catch {
    res.writeHead(400).end()
    return
  }
  const path = url.pathname
  // For the log. Some addresses are a secret themselves, such as an invitation or an upload link, so only their shape is written down.
  let shape = '/' + path.split('/')[1]
  security(app, res, path)
  try {
    if (path === '/health') return send(req, res, new Reply(JSON.stringify({ ok: true, build: app.config.build }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }))
    const host = String(req.headers.host || '').toLowerCase()
    if (app.config.mode === 'live' && host !== new URL(app.config.origin).host) {
      // A build preview or a second domain must never act on the live database.
      return send(req, res, new Reply('This address does not serve the marketing dashboard.', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 421))
    }
    const found = app.router.match(req.method || 'GET', path)
    if (found && found !== 'method') {
      shape = found.route.pattern
      const out = await run(app, req, url, found.route, found.params)
      send(req, res, out)
      app.woke()
      return
    }
    if (found === 'method') return send(req, res, problemReply(new Problem(405, 'That is not possible here.')))
    if (path.startsWith('/api/') || path.startsWith('/oauth/') || path.startsWith('/.well-known/') || path === '/mcp') {
      return send(req, res, problemReply(new Problem(404, 'There is nothing at this address.')))
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, problemReply(new Problem(405, 'That is not possible here.')))
    staticFile(app, req, res, path)
    app.woke()
  } catch (error) {
    const problem = error instanceof Problem ? error : null
    if (!problem) app.log('error', `${req.method} ${shape}`, error)
    if (!res.headersSent) send(req, res, problemReply(problem ?? new Problem(500, 'Something went wrong on our side. Try again in a moment.')))
    else res.end()
  } finally {
    const took = Date.now() - started
    if (took > 3000) app.log('info', `slow ${req.method} ${shape} ${took}ms`)
  }
}

/** What somebody may see here. */
const rightsOf = (actor: Actor, brand?: string) => digestOf(actor.type === 'system' ? [] : [actor.type === 'user' && actor.owner, isBrand(brand) ? (actor.memberships[brand] ?? null) : actor.memberships])

async function run(app: App, req: IncomingMessage, url: URL, route: Route, params: Record<string, string>) {
  const call = {
    app,
    req,
    method: route.method,
    url,
    params,
    query: url.searchParams,
    ip: clientIp(req),
    bytes: (limit: number) => readBytes(req, limit),
    async body(limit = 1_000_000) {
      const raw = await readBytes(req, limit)
      if (!raw.length) return {}
      check(String(req.headers['content-type'] || '').startsWith('application/json'), 'Send this as JSON.', 415)
      let value: unknown
      try {
        value = JSON.parse(raw.toString('utf8'))
      } catch {}
      // Every route expects fields by name, so nothing else gets through: no list, no bare number and no null.
      if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(400, 'That could not be read. Reload the page and try again.')
      return value
    },
  } as Call
  if (route.access !== 'public') {
    if (route.method !== 'GET') sameOrigin(app, req)
    await app.staff.fresh(req)
    call.actor = browserActor(app, req)
    const brand: BrandId | undefined = isBrand(params.brand) ? params.brand : undefined
    if (route.access === 'owner') check(call.actor.type === 'user' && call.actor.owner, 'Only the owner can do this.', 403)
    else if (route.access !== 'person') requireBrand(call.actor, brand, route.access)
    call.ctx = app.ctx(call.actor, brand)
  }
  // An answer that has its own headers, such as a file, is handed on as it is and never kept.
  let own = null as Reply | null
  const work = async () => {
    const out = await route.handler(call)
    if (out instanceof Reply) own = out
    return own ? '' : JSON.stringify(out ?? { ok: true })
  }
  const key = route.access !== 'public' && route.method !== 'GET' && req.headers['x-zfm-once']
  const body = key ? await once(app, { who: call.actor.id, rights: rightsOf(call.actor, params.brand), method: route.method, address: url.pathname + url.search, key: String(key) }, work) : await work()
  return own ?? new Reply(body, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
}

export function problemReply(problem: Problem): Reply {
  return new Reply(
    JSON.stringify({ error: problem.message, vars: problem.vars, code: problem.code || undefined }),
    { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    problem.status,
  )
}

function send(req: IncomingMessage, res: ServerResponse, reply: Reply) {
  for (const [name, value] of Object.entries(reply.headers)) res.setHeader(name, value)
  res.statusCode = reply.status
  if (reply.file) return sendFile(req, res, reply.file)
  let body = reply.body
  if (body == null) {
    res.end()
    return
  }
  const type = String(res.getHeader('Content-Type') || '')
  if (body.length > 1400 && /json|text|javascript|svg/.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    body = gzipSync(body)
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Vary', 'Accept-Encoding')
  }
  res.setHeader('Content-Length', Buffer.byteLength(body))
  res.end(req.method === 'HEAD' ? undefined : body)
}

/** Files with a range, so that video scrubbing works in Safari. */
export function sendFile(req: IncomingMessage, res: ServerResponse, file: string) {
  const size = statSync(file).size
  const range = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/)
  res.setHeader('Accept-Ranges', 'bytes')
  let start = 0
  let end = size - 1
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1])
      if (range[2]) end = Math.min(end, Number(range[2]))
    } else {
      start = Math.max(0, size - Number(range[2]))
    }
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
      return
    }
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  res.setHeader('Content-Length', size ? end - start + 1 : 0)
  if (req.method === 'HEAD' || !size) {
    res.end()
    return
  }
  const stream = createReadStream(file, { start, end })
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

export function fileReply(file: string, headers: Record<string, string>): Reply {
  const reply = new Reply(null, headers)
  reply.file = file
  return reply
}

function staticFile(app: App, req: IncomingMessage, res: ServerResponse, path: string) {
  const root = app.config.webDir
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, '')
  const file = join(root, safe)
  if (path !== '/' && file.startsWith(root) && TYPES[extname(file)] && existsSync(file) && statSync(file).isFile()) {
    res.setHeader('Content-Type', TYPES[extname(file)])
    res.setHeader('Cache-Control', /-[A-Z0-9]{8}\.\w+$/.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600')
    // The build packs scripts and styles, which makes the first visit on a phone about five times lighter.
    res.setHeader('Vary', 'Accept-Encoding')
    const packed = !req.headers.range && /\bbr\b/.test(String(req.headers['accept-encoding'] || '')) && existsSync(file + '.br')
    if (packed) res.setHeader('Content-Encoding', 'br')
    return sendFile(req, res, packed ? file + '.br' : file)
  }
  if (extname(path)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Not found')
    return
  }
  // Every other address is a page of the app.
  res.setHeader('Content-Type', TYPES['.html'])
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', pagePolicy(app))
  return sendFile(req, res, join(root, 'index.html'))
}
