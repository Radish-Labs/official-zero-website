import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { clockOf, dayOf } from '../../shared/time.ts'
import { migrations } from '../schema/index.ts'

export type Row = Record<string, any>

export type Db = {
  get<T = Row>(sql: string, ...values: SQLInputValue[]): T | undefined
  all<T = Row>(sql: string, ...values: SQLInputValue[]): T[]
  run(sql: string, ...values: SQLInputValue[]): number
  /** All or nothing. Nested calls join the transaction that is already open. */
  tx<T>(work: () => T): T
  exec(sql: string): void
  close(): void
  readonly raw: DatabaseSync
}

export function openDb(file: string, steps = migrations): Db {
  const raw = new DatabaseSync(file)
  // FULL keeps a committed approval through a power cut. The timeout covers the moment in which the host runs the old and the new build together.
  raw.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY;')
  const cache = new Map<string, StatementSync>()
  const prepare = (sql: string) => {
    let statement = cache.get(sql)
    if (!statement) {
      statement = raw.prepare(sql)
      if (cache.size > 600) cache.clear()
      cache.set(sql, statement)
    }
    return statement
  }
  let depth = 0
  const db: Db = {
    raw,
    get: (sql, ...values) => prepare(sql).get(...values) as any,
    all: (sql, ...values) => prepare(sql).all(...values) as any,
    run: (sql, ...values) => Number(prepare(sql).run(...values).changes),
    exec: (sql) => raw.exec(sql),
    close: () => raw.close(),
    tx(work) {
      if (depth) return work()
      raw.exec('BEGIN IMMEDIATE')
      depth = 1
      try {
        const out = work()
        if (out instanceof Promise) throw new Error('A transaction cannot wait for a promise')
        raw.exec('COMMIT')
        return out
      } catch (error) {
        try {
          raw.exec('ROLLBACK')
        } catch {}
        throw error
      } finally {
        depth = 0
      }
    },
  }
  migrate(db, file, steps)
  return db
}

/** Migrations only ever add. Each runs once, in one transaction, and the list is never reordered. */
function migrate(db: Db, file: string, steps: typeof migrations) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_steps (name TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT')
  const done = new Set(db.all<{ name: string }>('SELECT name FROM schema_steps').map((r) => r.name))
  const open = steps.filter((step) => !done.has(step.name))
  // A new version changes a database that people work with. It first keeps the database as it was, beside the daily copies.
  if (open.length && done.size) copyTo(db, join(dirname(file), 'backups', `before-${open[0].name}.sqlite`))
  for (const step of open) {
    db.tx(() => {
      // Another process may have finished this step while we waited for the lock.
      if (db.get('SELECT 1 FROM schema_steps WHERE name=?', step.name)) return
      db.exec(step.sql)
      db.run('INSERT INTO schema_steps (name, at) VALUES (?, ?)', step.name, Date.now())
    })
  }
}

/** A clean copy also while people are working. It gets its name only when it is whole and can be read. */
export function copyTo(db: Db, target: string) {
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const draft = `${target}.${process.pid}.new`
  rmSync(draft, { force: true })
  try {
    // The name comes from us, so quoting it is enough.
    db.exec(`VACUUM INTO '${draft.replace(/'/g, "''")}'`)
    checkCopy(draft)
    renameSync(draft, target)
  } finally {
    // Half a copy on a full disk only takes the room that the next one needs.
    rmSync(draft, { force: true })
  }
}

/** Throws when this is not a whole database of ours. */
function checkCopy(file: string) {
  const copy = new DatabaseSync(file, { readOnly: true })
  try {
    const answer = Object.values(copy.prepare('PRAGMA quick_check').get() ?? {})[0]
    if (answer !== 'ok') throw new Error(`it is damaged (${answer})`)
    if (!copy.prepare("SELECT 1 FROM sqlite_master WHERE name='schema_steps'").get()) throw new Error('it is not a database of this dashboard')
  } finally {
    copy.close()
  }
}

/**
 * Somebody put a copy into the data folder and called it `restore.sqlite`. It takes the place of the database when the app starts, so
 * nobody has to find a moment in which nothing runs. The database that was there is kept beside the copies: a mistake can be undone in
 * the same way.
 */
export function putBack(file: string, now: number, say: (level: 'info' | 'error', message: string, error?: unknown) => void) {
  const folder = dirname(file)
  const wish = join(folder, 'restore.sqlite')
  // The second name says that the copy was checked. A start that breaks off in the middle is finished by the next one.
  const taken = `${wish}.taken`
  const move = (from: string, to: string) => {
    if (!existsSync(from)) return false
    renameSync(from, to)
    return true
  }
  if (existsSync(wish)) {
    try {
      checkCopy(wish)
      move(wish, taken)
    } catch (error) {
      move(wish, join(folder, 'restore-refused.sqlite'))
      say('error', 'restore.sqlite was not put back, and everything stays as it was', error)
    }
  }
  if (!existsSync(taken)) return
  const kept = join(folder, 'backups', `replaced-${dayOf(now)}-${clockOf(now).replace(':', '')}-${Math.floor(now / 1000) % 60}.sqlite`)
  mkdirSync(dirname(kept), { recursive: true, mode: 0o700 })
  // What a process that was cut off left beside the old file belongs to the old file. It would destroy the new one.
  for (const end of ['-journal', '-wal', '-shm', '']) move(file + end, kept + end)
  move(taken, file)
  // What happened after the copy was made is forgotten here, but not in the world. Whoever sends something asks there first.
  const back = new DatabaseSync(file)
  try {
    back
      .prepare("INSERT INTO settings (brand_id, name, value, updated_at) SELECT '', 'put-back', json_object('from', coalesce(max(at), 0)), ? FROM audit_log WHERE true ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
      .run(now)
  } finally {
    back.close()
  }
  say('info', `The database was put back from restore.sqlite. The one before is ${kept}`)
}

export const json = <T>(text: string | null | undefined, fallback: T): T => {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}
