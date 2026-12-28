import { createServer } from 'node:http'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { serve } from '../server/core/http.ts'
import { openSeed, PASSWORD, PEOPLE } from './seed/kit.ts'
import { seedAll } from './seed/index.ts'

/**
 * The whole dashboard on this computer, with invented data and without the internet. `npm run demo` starts with a fresh copy every
 * time; `npm run demo -- --keep` continues with what is there. The fakes in dev/fakes play Buffer, Executive, YouTube and Facebook.
 */
const port = Number(process.env.PORT || 4300)
// Each address has its own data, so a second demo does not take the data of the first.
const home = resolve(process.env.APP_HOME || (port === 4300 ? '.demo' : `.demo-${port}`))
const keep = process.argv.includes('--keep') && existsSync(join(home, 'marketing.sqlite'))
const stands = existsSync('dev/fakes') ? readdirSync('dev/fakes').filter((f) => f.endsWith('.ts')).sort() : []

// Before anything is deleted: is there room for this demo and its stand-ins?
const free = (p: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer().once('error', () => done(false))
    probe.listen(p, () => probe.close(() => done(true)))
  })
for (const p of [port, ...stands.map((_, i) => port + 11 + i)]) {
  if (await free(p)) continue
  console.error(`\n  Port ${p} is taken. Perhaps the demo already runs: http://localhost:${port}\n  For a second one: PORT=${port + 100} npm run demo\n`)
  process.exit(1)
}
if (!keep) rmSync(home, { recursive: true, force: true })

const env: NodeJS.ProcessEnv = { ...process.env, APP_MODE: 'demo', APP_HOME: home, APP_ORIGIN: process.env.APP_ORIGIN || `http://localhost:${port}`, PORT: String(port), APP_WEB: process.env.APP_WEB || resolve('dist/web') }

// A fake is dev/fakes/<name>.ts with `export function start(port, { home }): Promise<{ url, close }>`. It becomes ENDPOINT_<NAME>.
// `export const env` holds the invented keys that it knows.
for (const [i, file] of stands.entries()) {
  const fake = await import(`./fakes/${file}`)
  if (typeof fake.start !== 'function') continue
  const { url } = await fake.start(port + 11 + i, { home })
  env[`ENDPOINT_${file.replace(/\.ts$/, '').toUpperCase().replace(/-/g, '_')}`] ??= url
  for (const [name, value] of Object.entries<string>(fake.env ?? {})) env[name] ??= value
}

const kit = await openSeed(env)
if (!keep) await seedAll(kit)
kit.release()
createServer((req, res) => {
  // Only the demo has this: POST /_clock?ahead=<ms> lets time pass, for the journeys in tests/e2e.
  if (req.method === 'POST' && req.url?.startsWith('/_clock?ahead=')) {
    kit.advance(Math.max(0, Number(req.url.split('=')[1]) || 0))
    return void res.writeHead(204).end()
  }
  void serve(kit.app, req, res)
}).listen(port, () => {
  console.log(`\n  Zero Foods Marketing (demo): http://localhost:${port}\n`)
  for (const p of PEOPLE) console.log(`  ${p.login.padEnd(8)} ${p.owner ? 'owner of everything' : Object.entries(p.roles).map(([b, [role, profit]]) => `${b}: ${role}${profit ? ' + profit' : ''}`).join(', ')}`)
  console.log(`\n  Password for everybody: ${PASSWORD}\n`)
  const near = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((one) => one.family === 'IPv4' && !one.internal)
  if (near && !process.env.APP_ORIGIN) console.log(`  On a phone in the same Wi-Fi: http://${near.address}:${port}\n`)
})
