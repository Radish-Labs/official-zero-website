import { createServer } from 'node:http'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { serve } from '../server/core/http.ts'
import { openSeed, PASSWORD, PEOPLE } from './seed/kit.ts'
import { seedAll } from './seed/index.ts'

/**
 * The whole dashboard on this computer, with invented data and without the internet. `npm run demo` starts with a fresh copy every
 * time; `npm run demo -- --keep` continues with what is there. The fakes in dev/fakes play Buffer, Executive, YouTube and Facebook.
 */
const port = Number(process.env.PORT || 4300)
const home = resolve(process.env.APP_HOME || '.demo')
const keep = process.argv.includes('--keep') && existsSync(join(home, 'marketing.sqlite'))
if (!keep) rmSync(home, { recursive: true, force: true })

const env: NodeJS.ProcessEnv = { ...process.env, APP_MODE: 'demo', APP_HOME: home, APP_ORIGIN: process.env.APP_ORIGIN || `http://localhost:${port}`, PORT: String(port), APP_WEB: process.env.APP_WEB || resolve('dist/web') }

// A fake is dev/fakes/<name>.ts with `export function start(port, { home }): Promise<{ url, close }>`. It becomes ENDPOINT_<NAME>.
// `export const env` holds the invented keys that it knows.
const fakes = existsSync('dev/fakes') ? readdirSync('dev/fakes').filter((f) => f.endsWith('.ts')).sort() : []
for (const [i, file] of fakes.entries()) {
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
})
