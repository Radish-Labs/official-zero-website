import type { Db } from './db.ts'
import { Problem } from './errors.ts'
import { sha256 } from './ids.ts'

/** Counts attempts in a sliding block of time. Only digests are stored. */
export function limit(db: Db, now: number, name: string, key: string, max: number, windowMs: number) {
  const id = sha256(name + ':' + key)
  const row = db.get<{ count: number; until: number }>('SELECT count, until FROM limits WHERE id=?', id)
  if (!row || row.until <= now) {
    db.run('INSERT INTO limits (id, count, until) VALUES (?, 1, ?) ON CONFLICT (id) DO UPDATE SET count=1, until=excluded.until', id, now + windowMs)
    if (Math.random() < 0.02) db.run('DELETE FROM limits WHERE until < ?', now)
    return
  }
  if (row.count >= max) {
    throw new Problem(429, 'Too many attempts. Wait {minutes} minutes and try again.', { minutes: Math.max(1, Math.ceil((row.until - now) / 60_000)) }, 'too-many')
  }
  db.run('UPDATE limits SET count = count + 1 WHERE id=?', id)
}

export const clearLimit = (db: Db, name: string, key: string) => db.run('DELETE FROM limits WHERE id=?', sha256(name + ':' + key))
