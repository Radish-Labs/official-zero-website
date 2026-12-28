import { audit, guard, type Ctx } from '../../core/ctx.ts'
import { isAgent } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { METRICS, isMetric, type MetricKey } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, POST_KEYS } from '../../../shared/analytics.ts'
import { dayOf, isDay, type Day } from '../../../shared/time.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { storedNumbers, type Point } from './facade.ts'
import { addsUpPosts } from './grid.ts'
import { bringIn } from './import.ts'

export type ManualInput = {
  /** One of these two says what the numbers are about. The results of a live are written down at the live itself. */
  accountId?: string
  postId?: string
  day?: Day
  /** By metric key. Money in whole rupiah, times in milliseconds, shares as a fraction: 0.45 is 45%. */
  values: Record<string, number>
  /** Only for reach of an account: how many days the network counted together. */
  reachDays?: number
}
export type ManualResult = { run: number; saved: number; replaced: number; kept: MetricKey[]; platform: string; about: string }

/**
 * Numbers that somebody read from a screen. They fill what no network reported, are marked with who gave them and can be taken back.
 * What the network itself reported stays, and an app also leaves alone what a person or a file gave; `kept` names those.
 */
export function addNumbers(ctx: Ctx, input: ManualInput): ManualResult {
  guard(ctx, 'create', 'metrics.write')
  const today = dayOf(ctx.now)
  const day = input.day ?? today
  check(isDay(day), 'Choose a date.')
  check(day <= today, 'This day is in the future.')
  check([input.accountId, input.postId].filter(Boolean).length === 1, 'Say what the numbers belong to: one account or one post.')
  const post = input.postId
    ? (ctx.db.get<{ id: string; title: string; account_id: string; live_at: number }>("SELECT id, title, account_id, live_at FROM posts WHERE id=? AND brand_id=? AND deleted_at IS NULL AND delivery='live'", input.postId, ctx.brand) ?? fail(404, 'Only a post that is live has results.', {}, 'missing'))
    : null
  if (post) check(day >= dayOf(post.live_at), 'This post was not live yet on that day.')
  const account = ctx.db.get<{ id: string; platform: string; handle: string }>('SELECT id, platform, handle FROM accounts WHERE id=? AND brand_id=?', post?.account_id ?? input.accountId!, ctx.brand) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing')
  const platform = PLATFORMS[account.platform as Platform]?.name ?? account.platform
  const about = post?.title ?? `${platform} ${account.handle}`
  const allowed: string[] = post ? POST_KEYS : ACCOUNT_KEYS
  const entries = Object.entries(input.values)
  check(entries.length > 0, 'There is no number to save.')
  check(!input.reachDays || [1, 7, 28].includes(input.reachDays), 'Reach can be for 1, 7 or 28 days.')
  const given = entries.map(([metric, value]): Point => {
    check(isMetric(metric) && allowed.includes(metric), '{name} cannot be typed here.', 400, { name: isMetric(metric) ? METRICS[metric].label : metric })
    check(Number.isFinite(value) && Math.abs(value) < 1e13, 'This is not a number.')
    check(value >= 0 || metric === 'growth', 'A number below zero cannot be right.')
    check(METRICS[metric as MetricKey].unit !== 'percent' || value <= 5, 'Write a share as a fraction: 0.45 is 45%.')
    const level = !!post || METRICS[metric as MetricKey].sum === 'last'
    return { subject: post ? 'post' : 'account', subjectId: post?.id ?? account.id, accountId: account.id, metric: metric === 'reach' && !post && input.reachDays && input.reachDays > 1 ? `reach:${input.reachDays}` : metric, kind: level ? 'total' : 'day', day, value }
  })
  const stored = storedNumbers(ctx)
  const reported = given.filter((p) => stored.isReported(p) || (!post && addsUpPosts(ctx, account.id, p.metric)))
  const points = given.filter((p) => !reported.includes(p) && !(isAgent(ctx.actor) && ['person', 'file'].includes(stored.placeOf(p)?.source)))
  if (!points.length) fail(409, reported.length ? '{platform} reported this itself, so its number stays.' : 'A person already gave this number, so an app cannot replace it.', { platform }, 'reported')
  const kept = given.filter((p) => !points.includes(p)).map((p) => p.metric.split(':')[0] as MetricKey)
  const old = points.map(stored.placeOf).filter((row) => !!row)
  const run = ctx.db.tx(() => {
    audit(ctx, 'metrics.typed', { type: post ? 'post' : 'account', id: post?.id ?? account.id, name: about }, `${day}: ${points.map((p) => `${p.metric} ${p.value}`).join(', ')}`.slice(0, 400))
    return bringIn(ctx, 'typed', { accountId: account.id, name: post?.title ?? '', about: { from: day, to: day }, points, old, days: post ? [] : [day] })
  })
  return { run, saved: points.length, replaced: old.length, kept, platform, about }
}
