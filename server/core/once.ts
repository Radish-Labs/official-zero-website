import type { App } from './app.ts'
import { Problem } from './errors.ts'
import { digestOf } from './ids.ts'
import { seal, unseal } from './seal.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'

/**
 * Sent twice, done once. The answer to a change can get lost after the work is done, and then people press again. The page sends the same
 * key for every further try (client/app/once.ts), so they get the first answer instead of a second post, page or invitation.
 *
 * The key is written down before the work begins. That way it also counts for a second try that reaches another process, or this one after
 * a restart. A refusal is not kept: what was missing may be there the next time.
 */
type Change = { who: string; method: string; address: string; key: string }
const running = new WeakMap<App, Map<string, Promise<string>>>()
/** Longer than the host lets a request run. */
const LONGEST = 2 * MINUTE

export function once(app: App, change: Change, work: () => Promise<string>): Promise<string> {
  const now = running.get(app) ?? new Map<string, Promise<string>>()
  running.set(app, now)
  const id = digestOf(change)
  let first = now.get(id)
  if (!first) now.set(id, (first = attempt(app, change, work).finally(() => now.delete(id))))
  return first
}

async function attempt(app: App, { who, method, address, key: given }: Change, work: () => Promise<string>): Promise<string> {
  const { db, config } = app
  const place = digestOf([who, method, address])
  const key = digestOf(given)
  const purpose = `answer:${place}:${key}`
  if (!db.run('INSERT OR IGNORE INTO answers (place, key, at) VALUES (?, ?, ?)', place, key, app.now())) {
    const before = db.get<{ at: number; answer: string | null }>('SELECT at, answer FROM answers WHERE place=? AND key=?', place, key)
    if (before?.answer) return unseal(config.key, before.answer, purpose)
    if (!before || before.at > app.now() - LONGEST) throw new Problem(409, 'This is still being saved. Wait a moment, then try again.', {}, 'running')
    // The process ended in the middle of it, so nobody knows how far it came. The page takes a new key for the next try.
    throw new Problem(409, 'This was sent before, but the answer got lost. Look whether it is there. If not, send it again.', {}, 'unsure')
  }
  const forget = () => db.run('DELETE FROM answers WHERE place=? AND key=?', place, key)
  let answer: string
  try {
    answer = await work()
  } catch (error) {
    forget()
    throw error
  }
  if (!answer) forget()
  else db.run('UPDATE answers SET answer=? WHERE place=? AND key=?', seal(config.key, answer, purpose), place, key)
  // A page that somebody writes is saved every few seconds. After the next change of the same thing nobody asks for the answer before it.
  if (method === 'PATCH') db.run('DELETE FROM answers WHERE place=? AND key<>?', place, key)
  return answer
}

/** The page uses a key for a day. The hour more is for clocks that do not agree. */
export const forgetAnswers = (app: App) => app.db.run('DELETE FROM answers WHERE at < ?', app.now() - DAY - HOUR)
