import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Plays the outside world of the connection for Claude and ChatGPT: the pages where those apps describe themselves, and the places from
 * which a file can come. The address of the real thing is the first part of the path: /claude.ai/oauth/…
 */
const DESCRIPTIONS: Record<string, { client_name: string; redirect_uris: string[] }> = {
  'claude.ai/oauth/mcp-oauth-client-metadata': { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'] },
  'claude.ai/oauth/claude-code-client-metadata': { client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'] },
  'chatgpt.com/oauth/client.json': { client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector/oauth/demo', 'https://chatgpt.com/connector_platform_oauth_redirect'] },
}
const media = (name: string) => readFileSync(fileURLToPath(new URL(`../media/${name}`, import.meta.url)))

export type FakeApps = { url: string; seen: string[]; close(): Promise<void>; down: boolean }

export async function start(port: number): Promise<FakeApps> {
  const fake: FakeApps = { url: '', seen: [], down: false, close: async () => {} }
  const server = createServer((req, res) => {
    const path = decodeURI(req.url ?? '').slice(1)
    fake.seen.push(path)
    if (fake.down) return void res.writeHead(503).end()
    const [address] = path.split('?')
    const about = DESCRIPTIONS[address]
    if (about) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' })
      return void res.end(JSON.stringify({ client_id: 'https://' + address, ...about, grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' }))
    }
    // Somebody who copies the description of another app.
    if (address === 'claude.ai/oauth/copied') return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }))
    if (address === 'claude.ai/oauth/greedy') return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ client_id: 'https://claude.ai/oauth/greedy', redirect_uris: ['https://example.com/callback'] }))
    if (address === 'claude.ai/oauth/huge') return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ client_id: 'https://claude.ai/oauth/huge', filler: 'x'.repeat(100_000) }))

    const [host, ...rest] = address.split('/')
    const file = rest.join('/')
    if (file === 'photo.jpg') return void res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Disposition': 'attachment; filename="Kopi pagi.jpg"' }).end(media('zero-coffee.jpg'))
    if (file === 'clip.mp4') return void res.writeHead(200, { 'Content-Type': 'video/mp4' }).end(media('zero-reel.mp4'))
    if (file === 'moved.jpg') return void res.writeHead(302, { Location: `https://${host}/photo.jpg` }).end()
    if (file === 'inside.jpg') return void res.writeHead(302, { Location: 'https://169.254.169.254/latest/meta-data/' }).end()
    if (file === 'elsewhere.jpg') return void res.writeHead(302, { Location: 'https://example.com/photo.jpg' }).end()
    if (file === 'round.jpg') return void res.writeHead(302, { Location: `https://${host}/round.jpg` }).end()
    if (file === 'page.html') return void res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Sign in</p>')
    if (file === 'text.jpg') return void res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end('<script>alert(1)</script>, and this is not a picture at all')
    if (file === 'large.mp4') return void res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(300 * 1024 * 1024) }).end('x')
    if (host === 'drive.usercontent.google.com' && file === 'download') return void res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(media('zero-fruit.jpg'))
    res.writeHead(404).end()
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  fake.close = () => new Promise((done) => (server.closeAllConnections(), server.close(() => done())))
  return fake
}
