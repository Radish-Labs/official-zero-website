import type { Ctx } from '../../core/ctx.ts'
import { touch } from '../../core/ctx.ts'
import { stampOf } from '../../core/actor.ts'
import { json, type Row } from '../../core/db.ts'
import { savePoints } from '../metrics/facade.ts'
import { RESULT_KEYS, type LiveResults, type ResultKey } from '../../../shared/live.ts'
import { dayOf } from '../../../shared/time.ts'

export const SOURCE: Record<string, string> = { youtube: 'youtube', facebook: 'meta' }

/**
 * Keeps what somebody or a platform reported, each with its source. A number that a person typed stays until that person clears it,
 * also when the platform sends another one later. null clears a number. What nobody reported is not there; it is never zero.
 */
export function storeResults(ctx: Ctx, live: Row, source: string, values: Partial<Record<ResultKey, number | null>>, overwrite = false) {
  const results = json<LiveResults>(live.results, {})
  const day = dayOf(live.started_at ?? live.starts_at)
  let changed = false
  for (const key of RESULT_KEYS) {
    const value = values[key]
    if (value === undefined) continue
    const before = results[key]
    if (value === null) {
      if (!before) continue
      delete results[key]
      ctx.db.run("DELETE FROM metric_points WHERE brand_id=? AND subject='stream' AND subject_id=? AND metric=?", ctx.brand, live.id, key)
      changed = true
      continue
    }
    if (before?.value === value && (before.source === source || overwrite)) continue
    if (before?.source === 'person' && !overwrite) continue
    results[key] = { value: Math.round(value), source, at: ctx.now, ...(source === 'person' ? { by: stampOf(ctx.actor) } : {}) }
    changed = true
    savePoints(ctx, source, [{ subject: 'stream', subjectId: live.id, accountId: live.account_id, metric: key, kind: 'total', day, value: Math.round(value) }])
  }
  if (!changed) return
  ctx.db.run('UPDATE streams SET results=?, updated_at=? WHERE id=? AND brand_id=?', JSON.stringify(results), ctx.now, live.id, ctx.brand)
  touch(ctx, 'live', 'metrics')
}
