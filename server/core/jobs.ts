import type { App } from './app.ts'
import { json } from './db.ts'

/**
 * Background work. Hostinger stops an idle Node process, so nothing may depend on a timer alone: each job lives in the database
 * with the time at which it is due. Requests, the timer of a running process and the host's cron job (POST /api/tick) all wake it.
 */
export type Job = { key: string; kind: string; payload: any; tries: number; now: number }
/** Return a time to run again, or nothing when the job is finished. */
export type JobHandler = (app: App, job: Job) => Promise<number | void> | number | void

const LEASE = 5 * 60_000
const LONGEST_WAIT = 60_000

export class Jobs {
  app: App
  handlers = new Map<string, JobHandler>()
  recurring: { key: string; kind: string; every: number }[] = []
  running: Promise<void> | null = null
  timer: NodeJS.Timeout | null = null
  timerAt = 0
  started = false
  constructor(app: App) {
    this.app = app
  }

  on(kind: string, handler: JobHandler) {
    this.handlers.set(kind, handler)
  }

  /** Work that comes back on its own, such as reading new orders every 15 minutes. */
  every(ms: number, kind: string, handler: JobHandler) {
    this.on(kind, handler)
    this.recurring.push({ key: kind, kind, every: ms })
  }

  /** One row per key. Asking again only moves the time forward, so ten edits still give one job. */
  add(kind: string, key: string, runAt: number, payload: unknown = {}) {
    this.app.db.run(
      `INSERT INTO jobs (key, kind, payload, run_at, tries, lease_until, error) VALUES (?, ?, ?, ?, 0, 0, NULL)
       ON CONFLICT (key) DO UPDATE SET run_at = min(jobs.run_at, excluded.run_at), payload = excluded.payload, tries = 0`,
      key,
      kind,
      JSON.stringify(payload),
      runAt,
    )
    if (this.started) this.schedule()
  }

  remove(key: string) {
    this.app.db.run('DELETE FROM jobs WHERE key=?', key)
  }

  /** Called after requests to the live address. A build preview never gets here, so it never publishes anything. */
  wake() {
    if (this.app.config.mode === 'test') return
    if (!this.started) {
      this.started = true
      const now = this.app.now()
      for (const r of this.recurring) {
        this.app.db.run(
          "INSERT INTO jobs (key, kind, payload, run_at, tries, lease_until) VALUES (?, ?, '{}', ?, 0, 0) ON CONFLICT (key) DO UPDATE SET run_at = min(jobs.run_at, excluded.run_at)",
          r.key,
          r.kind,
          now + r.every,
        )
      }
    }
    this.schedule()
  }

  schedule() {
    if (this.running) return
    const next = this.app.db.get<{ at: number | null }>('SELECT min(max(run_at, lease_until)) AS at FROM jobs')?.at
    if (next == null) return
    const now = this.app.now()
    const wait = Math.min(LONGEST_WAIT, Math.max(0, next - now))
    if (this.timer) {
      // Work that is due sooner does not wait for a timer that was set for something later.
      if (now + wait >= this.timerAt) return
      clearTimeout(this.timer)
    }
    this.timerAt = now + wait
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run()
    }, wait)
    this.timer.unref?.()
  }

  /** Runs everything that is due. Two callers share one run. */
  run(): Promise<void> {
    this.running ??= this.drain().finally(() => {
      this.running = null
      // Also after a run that a click started: whatever it left for later needs a timer.
      if (this.started) this.schedule()
    })
    return this.running
  }

  private async drain() {
    const { db } = this.app
    for (let i = 0; i < 200; i++) {
      const now = this.app.now()
      const row = db.tx(() => {
        const due = db.get('SELECT key, kind, payload, tries FROM jobs WHERE run_at <= ? AND lease_until <= ? ORDER BY run_at LIMIT 1', now, now)
        // Moving run_at tells us later whether somebody asked for this job again while it was running.
        if (due) db.run('UPDATE jobs SET lease_until=?, run_at=?, tries=tries+1 WHERE key=?', now + LEASE, now + 10 * 365 * 86_400_000, due.key)
        return due
      })
      if (!row) return
      const handler = this.handlers.get(row.kind)
      const every = this.recurring.find((r) => r.key === row.key)?.every
      let again: number | void = undefined
      let error: string | null = null
      try {
        if (handler) again = await handler(this.app, { key: row.key, kind: row.kind, payload: json(row.payload, {}), tries: row.tries, now })
        else error = 'Nothing handles this job'
      } catch (e) {
        error = e instanceof Error ? e.message : String(e)
        this.app.log('error', `job ${row.key}`, e)
        again = now + Math.min(30, 2 ** Math.min(row.tries, 5)) * 60_000
      }
      if (again === undefined && every) again = this.app.now() + every
      if (again === undefined) {
        // Keep the row when it was asked for again in the meantime.
        const gone = db.run('DELETE FROM jobs WHERE key=? AND run_at > ?', row.key, now + 5 * 365 * 86_400_000)
        if (!gone) db.run('UPDATE jobs SET lease_until=0 WHERE key=?', row.key)
      } else {
        db.run('UPDATE jobs SET run_at=min(run_at, ?), lease_until=0, error=?, tries=CASE WHEN ? IS NULL THEN 0 ELSE tries END WHERE key=?', again, error, error, row.key)
      }
    }
  }
}
