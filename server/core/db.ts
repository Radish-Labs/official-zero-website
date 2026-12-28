import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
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

export function openDb(file: string): Db {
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
  migrate(db)
  return db
}

/** Migrations only ever add. Each runs once, in one transaction, and the list is never reordered. */
function migrate(db: Db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_steps (name TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT')
  const done = new Set(db.all<{ name: string }>('SELECT name FROM schema_steps').map((r) => r.name))
  for (const step of migrations) {
    if (done.has(step.name)) continue
    db.tx(() => {
      // Another process may have finished this step while we waited for the lock.
      if (db.get('SELECT 1 FROM schema_steps WHERE name=?', step.name)) return
      db.exec(step.sql)
      db.run('INSERT INTO schema_steps (name, at) VALUES (?, ?)', step.name, Date.now())
    })
  }
}

export const json = <T>(text: string | null | undefined, fallback: T): T => {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}
