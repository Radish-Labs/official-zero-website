import type { Ctx } from '../../core/ctx.ts'
import { touch } from '../../core/ctx.ts'
import { stampOf } from '../../core/actor.ts'
import { json, type Row } from '../../core/db.ts'
import { savePoints } from '../metrics/facade.ts'
import { RESULT_KEYS, type HowKnown, type LiveResult, type LiveResults, type ResultKey } from '../../../shared/live.ts'
import { isTyped } from '../../../shared/metrics.ts'
import { dayOf } from '../../../shared/time.ts'

export const SOURCE: Record<string, string> = { youtube: 'youtube', facebook: 'meta' }

/** Who may write over whom: a person can correct the platform, and an app only fills what neither of them gave. */
const rank = (source: string) => (source === 'person' ? 2 : source === 'assistant' ? 0 : 1)

/**
 * Keeps what somebody or a platform reported, each with its source. A number that a person typed stays until that person clears it,
 * also when the platform sends another one later. null clears a typed number. What nobody reported is not there; it is never zero.
 * Answers with the numbers that were not taken over, because somebody else has already given them.
 */
export function storeResults(ctx: Ctx, live: Row, source: string, values: Partial<Record<ResultKey, number | null>>, how: Partial<Record<ResultKey, HowKnown>> = {}): ResultKey[] {
  const results = json<LiveResults>(live.results, {})
  const day = dayOf(live.started_at ?? live.starts_at)
  const kept: ResultKey[] = []
  let changed = false
  const put = (key: ResultKey, result: LiveResult) => {
    results[key] = result
    changed = true
    savePoints(ctx, result.source, [{ subject: 'stream', subjectId: live.id, accountId: live.account_id, metric: key, kind: 'total', day, value: result.value }])
  }
  for (const key of RESULT_KEYS) {
    const value = values[key]
    if (value === undefined) continue
    const before = results[key]
    if (value === null) {
      if (!before) continue
      if (!isTyped(before.source) || rank(before.source) > rank(source)) kept.push(key)
      else if (before.said) put(key, before.said)
      else {
        delete results[key]
        ctx.db.run("DELETE FROM metric_points WHERE brand_id=? AND subject='stream' AND subject_id=? AND metric=?", ctx.brand, live.id, key)
        changed = true
      }
      continue
    }
    const next: LiveResult = { value: Math.round(value), source, at: ctx.now, ...(how[key] ? { how: how[key] } : {}) }
    if (before && rank(before.source) > rank(source)) {
      if (before.said && !isTyped(source)) (before.said = next), (changed = true)
      kept.push(key)
      continue
    }
    // The same number can still get a better source: a peak that we only saw becomes the one that the platform reports.
    if (before?.value === next.value && (source === 'person' || (before.source === source && before.how === next.how))) continue
    const said = source !== 'person' || !before ? undefined : isTyped(before.source) ? before.said : before
    put(key, { ...next, ...(isTyped(source) ? { by: stampOf(ctx.actor) } : {}), ...(said ? { said } : {}) })
  }
  if (!changed) return kept
  ctx.db.run('UPDATE streams SET results=?, updated_at=? WHERE id=? AND brand_id=?', JSON.stringify(results), ctx.now, live.id, ctx.brand)
  touch(ctx, 'live', 'metrics')
  return kept
}
