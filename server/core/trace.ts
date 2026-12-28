import { AsyncLocalStorage } from 'node:async_hooks'
import type { Db } from './db.ts'

/**
 * What one change wrote into the activity log: the things that it made, or else the ones that it changed. A further try for the same
 * change gets the first answer, for people in once.ts and for apps in modules/agents/mcp.ts. That is right only while the first answer is
 * still true: a draft that somebody deleted can be written again, and an order can go back to the campaign that it was given to before.
 */
export type Trace = { made: string[]; changed: string[]; last: number }
const running = new AsyncLocalStorage<Trace & { open: boolean }>()

/** With these a thing begins, and with those it is gone. What is sent for review at once says `new` instead. */
const BEGINS = new Set(['post.created', 'page.created', 'campaign.created', 'live.planned', 'account.added', 'connection.added', 'metric.added', 'team.added', 'asset.added'])
const ENDS = new Set(['post.deleted', 'page.archived', 'campaign.archived', 'link.deleted', 'live.cancelled', 'account.removed', 'connection.removed', 'metric.archived', 'team.removed', 'asset.archived'])

export async function traced<T>(work: () => Promise<T>): Promise<{ out: T; trace: Trace }> {
  const trace = { made: [], changed: [], last: 0, open: true }
  try {
    const out = await running.run(trace, work)
    return { out, trace: { made: trace.made, changed: trace.changed, last: trace.last } }
  } finally {
    // A job that this work woke up goes on by itself.
    trace.open = false
  }
}

/** Every new entry of the activity log comes by here. */
export function noted(db: Db, action: string, id: string, detail?: { new?: boolean; links?: { id: string }[] }) {
  const trace = running.getStore()
  if (!trace?.open) return
  trace.last = db.get<{ id: number }>('SELECT last_insert_rowid() AS id')!.id
  // What happens to something new while it is being made belongs to it, such as the links of a new campaign.
  if (trace.made.includes(id)) return
  // Links that come later stand in the log under their campaign, where a lot more happens.
  if (action === 'link.created') trace.made.push(...(detail?.links ?? []).map((link) => link.id))
  else (BEGINS.has(action) || detail?.new ? trace.made : trace.changed).push(id)
}

/**
 * Whether things still are as the first answer says. `partly` is for several new things of which some are gone. `who` is the person who
 * sends the same again: once they changed what they made, they know that it is there, so now they want another one.
 */
export function holds(db: Db, { made, changed, last }: Trace, who?: string): 'yes' | 'no' | 'partly' {
  if (made.length) {
    if (who && db.get(`SELECT 1 FROM audit_log WHERE id>? AND actor_type='user' AND actor_id=? AND target_id IN (${made.map(() => '?').join(',')}) LIMIT 1`, last, who, ...made)) return 'no'
    const gone = made.filter((id) => ENDS.has(db.get<{ action: string }>('SELECT action FROM audit_log WHERE id>? AND target_id=? ORDER BY id DESC LIMIT 1', last, id)?.action ?? ''))
    return !gone.length ? 'yes' : gone.length === made.length ? 'no' : 'partly'
  }
  // What the clock and the platforms report on their own takes nothing back.
  const newer = changed.length && db.get(`SELECT 1 FROM audit_log WHERE id>? AND actor_type<>'system' AND target_id IN (${changed.map(() => '?').join(',')}) LIMIT 1`, last, ...changed)
  return newer ? 'no' : 'yes'
}
