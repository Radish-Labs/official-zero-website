// A network inside the page. Servers listen on a port as usual, and only code in this page can reach them. Nothing ever leaves the page.
import { Readable, Writable } from './stream.mjs'

const servers = new Map()

class Incoming extends Readable {
  constructor({ method, url, headers, body }, hangUp) {
    super()
    this.method = method
    this.url = url
    this.headers = headers
    this.httpVersion = '1.1'
    this.socket = { remoteAddress: '127.0.0.1', destroy: hangUp }
    this.body = body
  }
  _read() {
    if (this.body?.length) this.push(Buffer.from(this.body))
    this.push(null)
  }
}

class Outgoing extends Writable {
  constructor(answer, hangUp) {
    super()
    this.statusCode = 200
    this.headersSent = false
    this.fields = new Map()
    this.parts = []
    this.answer = answer
    this.hangUp = hangUp
  }
  setHeader(name, value) {
    this.fields.set(name.toLowerCase(), value)
    return this
  }
  getHeader(name) {
    return this.fields.get(name.toLowerCase())
  }
  hasHeader(name) {
    return this.fields.has(name.toLowerCase())
  }
  removeHeader(name) {
    this.fields.delete(name.toLowerCase())
  }
  writeHead(status, words, headers = words) {
    this.statusCode = status
    if (headers && typeof headers === 'object') for (const [name, value] of Object.entries(headers)) this.setHeader(name, value)
    this.headersSent = true
    return this
  }
  flushHeaders() {}
  _write(part, encoding, done) {
    this.headersSent = true
    this.parts.push(Buffer.from(part, encoding))
    done()
  }
  _final(done) {
    this.headersSent = true
    this.answer({ status: this.statusCode, headers: this.fields, body: Buffer.concat(this.parts) })
    done()
  }
  _destroy(error, done) {
    this.hangUp()
    done(error)
  }
}

export function createServer(options, handler = options) {
  let port = 0
  const server = {
    listen(wanted, ...rest) {
      port = wanted || 49_152 + servers.size
      servers.set(port, handler)
      queueMicrotask(() => rest.find((one) => typeof one === 'function')?.())
      return server
    },
    address: () => ({ port, address: '127.0.0.1', family: 'IPv4' }),
    close(done) {
      servers.delete(port)
      queueMicrotask(() => done?.())
      return server
    },
    closeAllConnections() {},
    on: () => server,
    once: () => server,
    off: () => server,
    ref: () => server,
    unref: () => server,
  }
  return server
}

/** Sends one request to a server in this page. */
export function ask(address, { method = 'GET', headers = {}, body = null } = {}) {
  const handler = servers.get(Number(address.port))
  if (!handler) return Promise.reject(new TypeError(`Nothing in this page answers at ${address.origin}`))
  return new Promise((resolve, reject) => {
    const hangUp = () => reject(new TypeError('The connection was closed'))
    const all = { host: address.host, ...headers }
    if (body?.length) all['content-length'] = String(body.length)
    const res = new Outgoing(resolve, hangUp)
    handler(new Incoming({ method, url: address.pathname + address.search, headers: all, body }, hangUp), res)
  })
}

export function request() {
  throw new Error('There is no internet inside this page')
}
export default { createServer, request, Agent: class {} }
