import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AddressInfo } from 'node:net'

/** What the stand-ins in dev/fakes share. They play an outside service on this computer, for the demo and the tests. */
export type FakeCall = { method: string; path: string; query: URLSearchParams; headers: IncomingMessage['headers']; body: Buffer; form: URLSearchParams; json: any }
export type Answer = { status?: number; json?: unknown; html?: string; to?: string; empty?: boolean }

/** How the next matching request goes wrong: `lost` does the work and then hangs up, `down` hangs up right away. */
export type Trouble = { on: string; how: 'lost' | 'down' | { status: number; json: unknown; after?: boolean } }

export async function standIn(port: number, handle: (call: FakeCall) => Answer | Promise<Answer>, troubles: Trouble[]) {
  const asked: string[] = []
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url || '/', 'http://fake')
      const chunks: Buffer[] = []
      for await (const part of req) chunks.push(part as Buffer)
      const body = Buffer.concat(chunks)
      const type = String(req.headers['content-type'] || '')
      let json: any = null
      if (type.startsWith('application/json') && body.length) json = JSON.parse(body.toString('utf8'))
      const call: FakeCall = { method: req.method || 'GET', path: url.pathname, query: url.searchParams, headers: req.headers, body, form: new URLSearchParams(type.startsWith('application/x-www-form-urlencoded') ? body.toString('utf8') : ''), json }
      const name = `${call.method} ${call.path}`
      asked.push(name)
      const at = troubles.findIndex((one) => name.startsWith(one.on))
      const trouble = at >= 0 ? troubles.splice(at, 1)[0].how : null
      if (trouble === 'down') return void req.socket.destroy()
      if (trouble && trouble !== 'lost' && !trouble.after) return reply(res, trouble)
      const answer = await handle(call)
      if (trouble === 'lost') return void req.socket.destroy()
      reply(res, trouble || answer)
    } catch (error) {
      console.error('stand-in', error)
      reply(res, { status: 500, json: { error: { code: 500, message: 'The stand-in broke' } } })
    }
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    /** Method and path of every request so far. */
    asked,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  }
}

function reply(res: ServerResponse, answer: Answer) {
  if (answer.to) return void res.writeHead(302, { Location: answer.to }).end()
  if (answer.empty) return void res.writeHead(answer.status ?? 204).end()
  if (answer.html !== undefined) return void res.writeHead(answer.status ?? 200, { 'Content-Type': 'text/html; charset=utf-8' }).end(answer.html)
  res.writeHead(answer.status ?? 200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(answer.json ?? {}))
}

const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const html = { safe }
/** A plain page that never pretends to be the real service. */
export const page = (title: string, content: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#141414;color:#ededed;margin:0;display:grid;place-items:center;min-height:100vh}main{width:min(440px,calc(100vw - 48px));padding:32px 0}h1{font-size:20px;margin:0 0 4px}p{color:#a3a3a3;margin:0 0 20px}a.b,button{display:block;box-sizing:border-box;width:100%;padding:12px 16px;margin:0 0 8px;border:1px solid #333;border-radius:12px;background:#1a1a1a;color:inherit;font:inherit;text-align:left;text-decoration:none;cursor:pointer}a.b:hover,button:hover{border-color:#777}small{display:block;color:#8f8f8f}label{display:block;margin:0 0 12px;color:#a3a3a3}input,select{display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:11px 12px;border:1px solid #333;border-radius:12px;background:#0b0b0b;color:#ededed;font:inherit}</style>
<main>${content}</main></html>`

/** The stand-in for OBS: whoever has the right address and key can send a picture. */
export const obsPage = (said = '', server = '', key = '') =>
  page(
    'Stand-in for OBS',
    `<h1>Stand-in for OBS</h1><p>${said ? safe(said) : 'This page plays the streaming software in the demo. Nothing is broadcast.'}</p>
<form method="post" action="/obs"><label>Server<input name="server" autocomplete="off" value="${safe(server)}"></label><label>Stream key<input name="key" autocomplete="off" value="${safe(key)}"></label>
<label>Picture<select name="picture"><option value="good">Good</option><option value="low">Bitrate too low</option></select></label>
<button name="on" value="1">Start streaming</button><button name="on" value="0">Stop streaming</button></form>`,
  )

/** Keeps the state of a stand-in beside the demo data, so `npm run demo -- --keep` still knows its lives. */
export function keepIn<T extends object>(file: string | undefined, state: T): { save: () => void } {
  if (!file) return { save: () => {} }
  if (existsSync(file)) Object.assign(state, JSON.parse(readFileSync(file, 'utf8')))
  return {
    save() {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(state))
    },
  }
}
