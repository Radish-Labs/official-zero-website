import type { IncomingMessage, ServerResponse } from 'node:http'
import type { BrandId } from '../../shared/brands.ts'
import { loadConfig, type Config } from './config.ts'
import { openDb, putBack, type Db } from './db.ts'
import { Router, serve } from './http.ts'
import { Jobs } from './jobs.ts'
import type { Actor } from './actor.ts'
import type { Ctx } from './ctx.ts'
import { Tools } from './tools.ts'
import type { Attention } from '../../shared/types.ts'
import { install } from '../modules/index.ts'
import { Staff } from '../modules/staff/service.ts'

export type App = {
  config: Config
  db: Db
  router: Router
  jobs: Jobs
  /** Everything that Claude and ChatGPT can do. Modules register their own tools. */
  tools: Tools
  /** The accounts in Executive, which open this dashboard too. */
  staff: Staff
  /** What needs a person right now. Each module adds its own check; the overview and the assistant's briefing call them all. */
  attention: ((ctx: Ctx) => Attention[])[]
  now(): number
  ctx(actor: Actor, brand?: BrandId): Ctx
  /** Runs after each request to the live address. */
  woke(): void
  log(level: 'info' | 'error', message: string, error?: unknown): void
}

export function createApp(config: Config, now: () => number = Date.now): App {
  const log: App['log'] = (level, message, error) => {
    if (config.mode === 'test' && level === 'info') return
    const text = error instanceof Error ? `${error.name}: ${error.message}` : error ? String(error) : ''
    const line = `${new Date().toISOString()} ${message}${text ? ' – ' + text : ''}`
    if (level === 'error') {
      console.error(line)
      if (config.mode !== 'live' && error instanceof Error && error.stack) console.error(error.stack)
    } else console.log(line)
  }
  putBack(config.dbFile, now(), log)
  const app: App = {
    config,
    db: openDb(config.dbFile),
    router: new Router(),
    jobs: null as unknown as Jobs,
    tools: null as unknown as Tools,
    staff: null as unknown as Staff,
    attention: [],
    now,
    ctx: (actor, brand) => ({ app, db: app.db, actor, brand: brand as BrandId, now: now() }),
    // The answer to a person is worth more than the background work, which gets its next chance with the next request.
    woke: () => {
      try {
        app.jobs.wake()
      } catch (error) {
        app.log('error', 'The background work could not start', error)
      }
    },
    log,
  }
  app.jobs = new Jobs(app)
  app.tools = new Tools(app)
  app.staff = new Staff(app)
  install(app)
  return app
}

export async function start(env: NodeJS.ProcessEnv = process.env) {
  process.umask(0o077)
  const app = createApp(loadConfig(env))
  return {
    handle: (req: IncomingMessage, res: ServerResponse) => serve(app, req, res),
    /** Before the process ends. */
    stop: () => app.jobs.stop(),
  }
}
