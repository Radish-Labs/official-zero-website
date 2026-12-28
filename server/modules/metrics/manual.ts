import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { isAgent } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { METRICS, isMetric, type MetricKey } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, LIVE_KEYS, POST_KEYS } from '../../../shared/analytics.ts'
import { dayOf, isDay, type Day } from '../../../shared/time.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { saveCoverage, savePoints, type Point } from './facade.ts'

export type ManualInput = {
  /** One of these three says what the numbers are about. */
  accountId?: string
  postId?: string
  streamId?: string
  day?: Day
  /** By metric key. Money in whole rupiah, times in milliseconds, shares as a fraction: 0.45 is 45%. */
  values: Record<string, number>
  /** Only for reach of an account: how many days the network counted together. */
  reachDays?: number
}

/** Numbers that somebody read from a screen. They replace an earlier number of the same day and are marked with who gave them. */
export function addNumbers(ctx: Ctx, input: ManualInput): { saved: number; replaced: number; about: string } {
  guard(ctx, 'create', 'metrics.write')
  const today = dayOf(ctx.now)
  const day = input.day ?? today
  check(isDay(day), 'Choose a date.')
  check(day <= today, 'This day is in the future.')
  check([input.accountId, input.postId, input.streamId].filter(Boolean).length === 1, 'Say what the numbers belong to: one account, one post or one live.')
  let subject: Point['subject'] = 'account'
  let about = ''
  let id = ''
  let accountId = ''
  if (input.postId) {
    const post = ctx.db.get<{ id: string; title: string; account_id: string; live_at: number }>("SELECT id, title, account_id, live_at FROM posts WHERE id=? AND brand_id=? AND deleted_at IS NULL AND delivery='live'", input.postId, ctx.brand) ?? fail(404, 'Only a post that is live has results.', {}, 'missing')
    check(day >= dayOf(post.live_at), 'This post was not live yet on that day.')
    ;[subject, id, accountId, about] = ['post', post.id, post.account_id, post.title]
  } else if (input.streamId) {
    const live = ctx.db.get<{ id: string; title: string; account_id: string }>('SELECT id, title, account_id FROM streams WHERE id=? AND brand_id=?', input.streamId, ctx.brand) ?? fail(404, '{what} is not here any more.', { what: 'This live' }, 'missing')
    ;[subject, id, accountId, about] = ['stream', live.id, live.account_id, live.title]
  } else {
    const account = ctx.db.get<{ id: string; platform: string; handle: string }>('SELECT id, platform, handle FROM accounts WHERE id=? AND brand_id=?', input.accountId!, ctx.brand) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing')
    ;[id, accountId, about] = [account.id, account.id, `${PLATFORMS[account.platform as Platform]?.name ?? account.platform} ${account.handle}`]
  }
  const allowed: string[] = subject === 'post' ? POST_KEYS : subject === 'stream' ? LIVE_KEYS : ACCOUNT_KEYS
  const entries = Object.entries(input.values)
  check(entries.length > 0, 'There is no number to save.')
  check(!input.reachDays || [1, 7, 28].includes(input.reachDays), 'Reach can be for 1, 7 or 28 days.')
  const points = entries.map(([metric, value]): Point => {
    check(isMetric(metric) && allowed.includes(metric), '{name} cannot be typed here.', 400, { name: isMetric(metric) ? METRICS[metric].label : metric })
    check(Number.isFinite(value) && Math.abs(value) < 1e13, 'This is not a number.')
    check(value >= 0 || metric === 'growth', 'A number below zero cannot be right.')
    check(METRICS[metric as MetricKey].unit !== 'percent' || value <= 5, 'Write a share as a fraction: 0.45 is 45%.')
    const level = subject !== 'account' || METRICS[metric as MetricKey].sum === 'last'
    return { subject, subjectId: id, accountId, metric: metric === 'reach' && subject === 'account' && input.reachDays && input.reachDays > 1 ? `reach:${input.reachDays}` : metric, kind: level ? 'total' : 'day', day, value }
  })
  const replaced = points.filter((p) => ctx.db.get('SELECT 1 FROM metric_points WHERE subject=? AND subject_id=? AND metric=? AND kind=? AND day=?', p.subject, p.subjectId, p.metric, p.kind, p.day)).length
  const source = isAgent(ctx.actor) ? 'assistant' : 'person'
  ctx.db.tx(() => {
    savePoints(ctx, source, points)
    if (subject === 'account') saveCoverage(ctx, accountId, source, [{ day, part: day === today }])
    audit(ctx, 'metrics.typed', { type: subject, id, name: about }, `${day}: ${points.map((p) => `${p.metric} ${p.value}`).join(', ')}`.slice(0, 400))
    touch(ctx, 'metrics')
  })
  return { saved: points.length, replaced, about }
}
