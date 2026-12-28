import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from '../../core/app.ts'
import { DAY, HOUR, at, dayOf } from '../../../shared/time.ts'

/**
 * A copy of the database for every day, beside the original. The host's own backup covers disk failures; this one covers mistakes,
 * because it can be put back within a minute. Photos and videos are not copied: they are never changed, only added.
 */
const DAILY = 14
const MONTHLY = 6
const folderOf = (app: App) => join(app.config.home, 'backups')
const FILE = /^marketing-(\d{4}-\d{2}-\d{2})\.sqlite$/

export function backup(app: App): string {
  const folder = folderOf(app)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const day = dayOf(app.now())
  const target = join(folder, `marketing-${day}.sqlite`)
  const draft = `${target}.new`
  rmSync(draft, { force: true })
  // A clean copy also while people are working. The file name comes from us, so quoting it is enough.
  app.db.run(`VACUUM INTO '${draft.replace(/'/g, "''")}'`)
  const copy = new DatabaseSync(draft, { readOnly: true })
  try {
    const answer = Object.values(copy.prepare('PRAGMA quick_check').get() ?? {})[0]
    if (answer !== 'ok') throw new Error(`The backup is damaged: ${answer}`)
  } finally {
    copy.close()
  }
  renameSync(draft, target)
  prune(folder)
  return target
}

/** Keeps the last two weeks, and the first copy of each of the last six months. */
function prune(folder: string) {
  const days = readdirSync(folder).map((name) => name.match(FILE)?.[1]).filter((d): d is string => !!d).sort().reverse()
  const months = new Map<string, string>()
  for (const day of days) months.set(day.slice(0, 7), day)
  const keep = new Set([...days.slice(0, DAILY), ...[...months.values()].slice(0, MONTHLY)])
  for (const day of days) if (!keep.has(day)) rmSync(join(folder, `marketing-${day}.sqlite`), { force: true })
}

const latest = (app: App): string | null => {
  const folder = folderOf(app)
  if (!existsSync(folder)) return null
  return readdirSync(folder).map((name) => name.match(FILE)?.[1]).filter((d): d is string => !!d).sort().at(-1) ?? null
}

export function install(app: App) {
  app.jobs.every(6 * HOUR, 'upkeep.backup', () => {
    const today = join(folderOf(app), `marketing-${dayOf(app.now())}.sqlite`)
    if (!existsSync(today) || !statSync(today).size) backup(app)
  })
  app.attention.push((ctx) => {
    if (app.config.mode !== 'live') return []
    const day = latest(app)
    if (day && at(day) > ctx.now - 3 * DAY) return []
    // A new installation gets a day before this counts.
    const first = ctx.db.get<{ at: number }>('SELECT min(created_at) AS at FROM users')?.at ?? ctx.now
    if (first > ctx.now - DAY) return []
    return [{ key: 'upkeep.backup', level: 'red', title: 'The daily backup is not running', note: 'Check the cron job of the host and the free space.', to: '/connections', need: 'manage' }]
  })
}
