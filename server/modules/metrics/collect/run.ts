import type { App } from '../../../core/app.ts'
import { guard, touch, type Ctx } from '../../../core/ctx.ts'
import { fail } from '../../../core/errors.ts'
import { json, type Row } from '../../../core/db.ts'
import { limit } from '../../../core/limits.ts'
import type { BrandId } from '../../../../shared/brands.ts'
import { PLATFORMS, type Platform } from '../../../../shared/platforms.ts'
import { DAY, HOUR, MINUTE, addDays, dayOf, type Day } from '../../../../shared/time.ts'
import { saveCoverage, savePoints } from '../facade.ts'
import { Trouble, due, type Collector, type Found, type LivePost, type Reason, type Visit } from './net.ts'
import { tokenOf } from './keys.ts'
import { facebook, instagram } from './meta.ts'
import { youtube } from './youtube.ts'
import { tiktokAccounts } from './tiktok.ts'
import { buffer } from './buffer.ts'

/** The network itself comes first. Buffer is the way for everything that has no connection of its own. */
export const COLLECTORS: Collector[] = [instagram, facebook, youtube, tiktokAccounts, buffer]
export const EVERY = 6 * HOUR
const LONGEST = 3 * MINUTE

export const WORDS: Record<Reason, string> = {
  key: '{platform} ended the connection. Connect the account again.',
  rights: 'This connection may not read numbers. Connect the account again and allow insights.',
  busy: '{platform} asked us to wait. The next try is automatic.',
  silent: '{platform} did not answer. The next try is automatic.',
  gone: '{platform} does not find this account. Check the connection.',
  refused: '{platform} did not understand the question. The last numbers stay.',
}

export type Route = { collector: Collector; connection: Row; channel: string }
/** The ways to the numbers of an account, best one first. Empty until somebody connected it. */
export function routesOf(app: Pick<App, 'db'>, account: Row): Route[] {
  const out: Route[] = []
  for (const collector of COLLECTORS) {
    if (!collector.platforms.includes(account.platform)) continue
    const rows = app.db.all<Row>(
      `SELECT * FROM connections WHERE provider=? AND removed_at IS NULL AND secret IS NOT NULL AND state NOT IN ('new','off') AND brand_id IN ('', ?)
       AND (id=? OR json_extract(info, '$.accountId')=?) ORDER BY id=? DESC, created_at DESC`,
      collector.provider, account.brand_id, account.connection_id, account.id, account.connection_id,
    )
    for (const connection of rows) {
      const channel = (connection.id === account.connection_id ? account.external_id : null) ?? json<{ channel?: string }>(connection.info, {}).channel
      if (channel) {
        out.push({ collector, connection, channel })
        break
      }
    }
  }
  return out
}

type Mark = { since?: Day }
const markName = (accountId: string, collector: Collector) => `metrics:${accountId}:${collector.id}`
const readMark = (app: App, brand: string, name: string) => json<Mark>(app.db.get<{ value: string }>('SELECT value FROM settings WHERE brand_id=? AND name=?', brand, name)?.value, {})
const keepMark = (app: App, brand: string, name: string, mark: Mark) =>
  app.db.run('INSERT INTO settings (brand_id, name, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', brand, name, JSON.stringify(mark), app.now())

function livePosts(app: App, account: Row, source: string): LivePost[] {
  return app.db
    .all<Row>(
      `SELECT p.id, p.title, p.caption, p.format, p.live_at, p.live_url, p.external_id,
         (SELECT max(m.read_at) FROM metric_points m WHERE m.subject='post' AND m.subject_id=p.id AND m.source=?) AS read_at
       FROM posts p WHERE p.account_id=? AND p.brand_id=? AND p.delivery='live' AND p.deleted_at IS NULL AND p.live_at>=? ORDER BY p.live_at DESC LIMIT 400`,
      source, account.id, account.brand_id, app.now() - 90 * DAY,
    )
    .map((p) => ({ id: p.id, url: p.live_url ?? '', externalId: p.external_id ?? '', format: p.format, bornAt: p.live_at, title: p.title, caption: p.caption, readAt: p.read_at }))
}

/** Visits to the past are left out when somebody asks how an account is doing. */
export const NEWEST = "json_extract(counts, '$.past') IS NULL"

/** One visit: asks, keeps what came, and writes down how it went. Nothing is ever added to an older reading; it is replaced. */
async function visit(app: App, account: Row, route: Route, from: Day, to: Day, posts: LivePost[], past = false): Promise<{ ok: boolean; trouble?: Trouble; found?: Found }> {
  const { collector, connection } = route
  const brand = account.brand_id as BrandId
  const started = app.now()
  app.db.run("INSERT INTO sync_runs (source, scope, brand_id, started_at, state, counts) VALUES (?, ?, ?, ?, 'running', ?)", collector.source, account.id, brand, started, JSON.stringify(past ? { past } : {}))
  const run = app.db.get<{ id: number }>('SELECT max(id) AS id FROM sync_runs WHERE scope=? AND source=?', account.id, collector.source)!.id
  const end = (state: 'ok' | 'part' | 'failed', note: string, counts: object) => app.db.run('UPDATE sync_runs SET ended_at=?, state=?, note=?, counts=? WHERE id=?', app.now(), state, note, JSON.stringify({ ...counts, ...(past ? { past } : {}) }), run)
  try {
    const token = await tokenOf(app, connection)
    const job: Visit = { app, brand, now: started, account: { id: account.id, platform: account.platform, handle: account.handle }, channel: route.channel, info: json(connection.info, {}), token, from, to, posts, until: started + LONGEST }
    const found = await collector.read(job)
    app.db.tx(() => {
      const ctx = { db: app.db, brand, now: app.now() }
      savePoints(ctx, collector.source, found.points)
      saveCoverage(ctx, account.id, collector.source, found.days)
      end(found.notes.length || found.posts.read < found.posts.due ? 'part' : 'ok', found.notes[0] ?? '', { values: found.points.length, days: found.days.length, posts: found.posts.read, due: found.posts.due, from, to })
      // Also without new numbers: whoever looks at the list of accounts waits for the end of the visit.
      touch(ctx, 'metrics')
    })
    return { ok: true, found }
  } catch (error) {
    const trouble = error instanceof Trouble ? error : new Trouble('silent', error instanceof Error ? error.message : '')
    if (!(error instanceof Trouble)) app.log('error', `metrics ${collector.id} ${account.id}`, error)
    app.db.tx(() => {
      end('failed', WORDS[trouble.why], { why: trouble.why, said: trouble.message.slice(0, 200) })
      touch({ db: app.db, brand }, 'metrics')
    })
    return { ok: false, trouble }
  }
}

/** Reads the newest days again, and with every visit one more stretch of the past until the network remembers nothing older. */
export async function readAccount(app: App, accountId: string): Promise<number | void> {
  const account = app.db.get<Row>('SELECT * FROM accounts WHERE id=? AND archived_at IS NULL', accountId)
  if (!account) return
  let again: number | undefined
  for (const route of routesOf(app, account)) {
    const { collector } = route
    const today = dayOf(app.now())
    const name = markName(account.id, collector)
    const mark = readMark(app, account.brand_id, name)
    const last = app.db.get<{ day: Day | null }>('SELECT max(day) AS day FROM metric_coverage WHERE account_id=? AND source=?', account.id, collector.source)?.day
    const oldest = addDays(today, -collector.history)
    const usual = addDays(today, -collector.again)
    const wish = !last ? addDays(today, 1 - collector.stretch) : last < usual ? last : usual
    const from = [wish, oldest, addDays(today, 1 - collector.stretch)].sort().at(-1)!
    const posts = livePosts(app, account, collector.source).filter((p) => !collector.each || due(p, app.now()))
    const { ok, trouble } = await visit(app, account, route, from, today, posts)
    if (!ok) {
      if (trouble!.why === 'busy') return app.now() + (trouble!.wait ?? 15 * MINUTE)
      // The network itself said no. Buffer may still know something about the posts.
      if (trouble!.why === 'silent') again = app.now() + 30 * MINUTE
      continue
    }
    if (!collector.accounts) return
    const since = mark.since && mark.since < from ? mark.since : from
    keepMark(app, account.brand_id, name, { since })
    if (since > oldest) {
      const start = [oldest, addDays(since, -collector.stretch)].sort().at(-1)!
      const older = await visit(app, account, route, start, addDays(since, -1), [], true)
      if (older.ok) keepMark(app, account.brand_id, name, { since: start })
      if (start > oldest || !older.ok) return app.now() + (older.trouble?.wait ?? 10 * MINUTE)
    }
    return
  }
  return again
}

export function installCollectors(app: App) {
  app.jobs.on('metrics-account', (a, job) => readAccount(a, String(job.payload.accountId)))
  app.jobs.every(EVERY, 'metrics', (a) => {
    a.db.all<Row>('SELECT * FROM accounts WHERE archived_at IS NULL').filter((r) => routesOf(a, r).length).forEach((r, i) => a.jobs.add('metrics-account', `metrics:${r.id}`, a.now() + i * 5000, { accountId: r.id }))
  })
}

/** Somebody pressed "Read again". */
export function readNow(ctx: Ctx, accountId?: string): { asked: number } {
  guard(ctx, 'create', 'metrics.write')
  const accounts = ctx.db.all<Row>('SELECT * FROM accounts WHERE brand_id=? AND archived_at IS NULL', ctx.brand).filter((a) => !accountId || a.id === accountId)
  if (accountId && !accounts.length) fail(404, 'This account does not belong to this brand.', {}, 'missing')
  const ready = accounts.filter((a) => routesOf(ctx.app, a).length)
  if (!ready.length) fail(409, 'No account is connected yet, so there is nothing to read. Connect one, or import a file.', {}, 'off')
  limit(ctx.db, ctx.now, 'metrics-now', ctx.brand, 6, 10 * MINUTE)
  for (const a of ready) ctx.app.jobs.add('metrics-account', `metrics:${a.id}`, ctx.now, { accountId: a.id })
  return { asked: ready.length }
}

export type SourceView = {
  accountId: string
  platform: Platform
  handle: string
  /** Where the numbers come from: the network, Buffer, or nothing yet. */
  via: 'network' | 'buffer' | ''
  state: 'off' | 'waiting' | 'running' | 'ok' | 'part' | 'failed'
  note: string
  vars: { platform: string }
  at: number | null
  nextAt: number | null
  /** What a direct connection would add. */
  posts: boolean
  account: boolean
}
/** How the numbers of each account arrive, and how the last visit went. */
export function sources(ctx: Ctx): SourceView[] {
  guard(ctx, 'view', 'read')
  return ctx.db.all<Row>('SELECT * FROM accounts WHERE brand_id=? AND archived_at IS NULL ORDER BY sort, created_at, id', ctx.brand).map((a) => {
    const routes = routesOf(ctx.app, a)
    const best = routes[0]
    const run = best && ctx.db.get<Row>(`SELECT * FROM sync_runs WHERE scope=? AND ${NEWEST} AND source IN (` + routes.map(() => '?').join(',') + ') ORDER BY id DESC LIMIT 1', a.id, ...routes.map((r) => r.collector.source))
    const platform = PLATFORMS[a.platform as Platform]?.name ?? a.platform
    return {
      accountId: a.id,
      platform: a.platform,
      handle: a.handle,
      via: !best ? '' : best.collector.id === 'buffer' ? 'buffer' : 'network',
      state: !best ? 'off' : !run ? 'waiting' : run.state === 'running' && ctx.now - run.started_at > 10 * MINUTE ? 'failed' : run.state,
      note: run?.note ?? '',
      vars: { platform: best?.collector.id === 'buffer' ? 'Buffer' : platform },
      at: run?.ended_at ?? null,
      nextAt: ctx.db.get<{ run_at: number }>('SELECT run_at FROM jobs WHERE key=?', `metrics:${a.id}`)?.run_at ?? null,
      posts: !!best,
      account: routes.some((r) => r.collector.accounts),
    }
  })
}
