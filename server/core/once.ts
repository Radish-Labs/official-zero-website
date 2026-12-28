import type { App } from './app.ts'
import { Problem } from './errors.ts'
import { digestOf } from './ids.ts'
import { seal, unseal } from './seal.ts'
import { holds, traced, type Trace } from './trace.ts'
import { DAY, HOUR, MINUTE } from '../../shared/time.ts'

/**
 * Sent twice, done once. The answer to a change can get lost after the work is done, and then people press again. The page sends the same
 * key for every further try (client/app/once.ts), so they get the first answer instead of a second post, page or invitation.
 *
 * The key is written down before the work begins. That way it also counts for a second try that reaches another process, or this one after
 * a restart. A refusal is not kept: what was missing may be there the next time. The first answer is not given out any more when somebody
 * deleted what it made, when the same person changed it since, or when somebody changed what it set. Then the work is done again.
 */
type Change = {
  who: string
  /** What this person may see. It decides what an answer holds, such as product costs. */
  rights: string
  method: string
  address: string
  key: string
}
type Kept = { body: string; rights: string; trace: Trace }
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

async function attempt(app: App, { who, rights, method, address, key: given }: Change, work: () => Promise<string>): Promise<string> {
  const { db, config } = app
  const place = digestOf([who, method, address])
  const key = digestOf(given)
  const purpose = `answer:${place}:${key}`
  if (!db.run('INSERT OR IGNORE INTO answers (place, key, at) VALUES (?, ?, ?)', place, key, app.now())) {
    const before = db.get<{ at: number; answer: string | null }>('SELECT at, answer FROM answers WHERE place=? AND key=?', place, key)
    const kept = before?.answer ? (JSON.parse(unseal(config.key, before.answer, purpose)) as Kept) : null
    const state = kept && holds(db, kept.trace, who)
    if (kept && state === 'yes' && kept.rights === rights) return kept.body
    // The process ended in the middle of it, so nobody knows how far it came. Or a part of it is gone, or this person now sees other things.
    // The page takes a new key for the next try.
    if (kept ? state !== 'no' : before && before.at <= app.now() - LONGEST)
      throw new Problem(409, 'This was sent before, but the answer got lost. Look whether it is there. If not, send it again.', {}, 'unsure')
    // Of two processes that see that nothing is left of the first try, only one does the work again.
    if (!kept || !db.run('UPDATE answers SET answer=NULL, at=? WHERE place=? AND key=? AND answer=?', app.now(), place, key, before!.answer!))
      throw new Problem(409, 'This is still being saved. Wait a moment, then try again.', {}, 'running')
  }
  const forget = () => db.run('DELETE FROM answers WHERE place=? AND key=?', place, key)
  let done: { out: string; trace: Trace }
  try {
    done = await traced(work)
  } catch (error) {
    forget()
    throw error
  }
  const { out: body, trace } = done
  if (!body) forget()
  else db.run('UPDATE answers SET answer=? WHERE place=? AND key=?', seal(config.key, JSON.stringify({ body, rights, trace } satisfies Kept), purpose), place, key)
  // A page that somebody writes is saved every few seconds. After the next change of the same thing nobody asks for the answer before it.
  if (method === 'PATCH') db.run('DELETE FROM answers WHERE place=? AND key<>?', place, key)
  return body
}

/** The page uses a key for a day. The hour more is for clocks that do not agree. */
export const forgetAnswers = (app: App) => app.db.run('DELETE FROM answers WHERE at < ?', app.now() - DAY - HOUR)
