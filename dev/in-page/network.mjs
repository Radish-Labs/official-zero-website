// fetch() for everything in this page: the dashboard's own requests, and those of its server to the stand-ins.
import { ask } from './node/http.mjs'

export const HOME = 'http://localhost:4300'
const outside = globalThis.fetch.bind(globalThis)
const jar = new Map()
export const forgetCookies = () => jar.clear()

const EMPTY = [101, 204, 205, 304]
async function bytesOf(body) {
  if (body == null) return { bytes: null, type: '' }
  if (typeof body === 'string') return { bytes: Buffer.from(body), type: 'text/plain;charset=UTF-8' }
  if (body instanceof Uint8Array) return { bytes: body, type: '' }
  const made = new Response(body)
  return { bytes: Buffer.from(await made.arrayBuffer()), type: made.headers.get('content-type') ?? '' }
}
const stopped = (signal) => signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')

/** `own` marks a request of the page itself: it carries the cookies and says where it comes from. */
export async function send(target, init = {}, own = false) {
  const address = new URL(target, HOME)
  if (init.signal?.aborted) throw stopped(init.signal)
  const { bytes, type } = await bytesOf(init.body)
  const headers = Object.fromEntries(new Headers(init.headers))
  if (type) headers['content-type'] ??= type
  headers['user-agent'] ??= navigator.userAgent
  if (own) {
    headers.origin = HOME
    headers['sec-fetch-site'] = 'same-origin'
    if (jar.size) headers.cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
  }
  const answer = await Promise.race([
    ask(address, { method: (init.method ?? 'GET').toUpperCase(), headers, body: bytes }),
    new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(stopped(init.signal)), { once: true })),
  ])
  for (const cookie of [answer.headers.get('set-cookie') ?? []].flat()) {
    const [pair, ...rest] = cookie.split(';')
    const [name, value] = [pair.slice(0, pair.indexOf('=')).trim(), pair.slice(pair.indexOf('=') + 1).trim()]
    if (!own) continue
    if (!value || rest.some((r) => /^\s*max-age=0$/i.test(r))) jar.delete(name)
    else jar.set(name, value)
  }
  const to = answer.headers.get('location')
  if (to && answer.status >= 300 && answer.status < 400) {
    if (init.redirect === 'error') throw new TypeError('The address moved')
    if (init.redirect !== 'manual') return send(new URL(to, address), { ...init, method: 'GET', body: undefined }, own)
  }
  const list = [...answer.headers].filter(([name]) => !['set-cookie', 'content-length'].includes(name)).map(([name, value]) => [name, String(value)])
  const response = new Response(EMPTY.includes(answer.status) ? null : answer.body, { status: answer.status, headers: list })
  Object.defineProperty(response, 'url', { value: address.href })
  return response
}

function fromText(address) {
  const [head, data] = [address.slice(5, address.indexOf(',')), address.slice(address.indexOf(',') + 1)]
  const body = head.endsWith(';base64') ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data))
  return new Response(body, { headers: { 'Content-Type': head.replace(/;base64$/, '') || 'text/plain' } })
}

globalThis.fetch = (input, init = {}) => {
  const target = String(input instanceof Request ? input.url : input)
  if (target.startsWith('data:')) return Promise.resolve(fromText(target))
  if (target.startsWith('blob:')) return outside(input, init)
  if (target.startsWith('/')) return send(target, init, true)
  // The server and the stand-ins talk to each other here. Everything else would be the internet, and this page never uses it.
  if (/^http:\/\/(localhost|127\.0\.0\.1):\d+/.test(target)) return send(target, init)
  return Promise.reject(new TypeError('There is no internet inside this page'))
}
