import { audit, guard, type Ctx } from '../../core/ctx.ts'
import { isAgent } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { METRICS, isMetric, type MetricKey } from '../../../shared/metrics.ts'
import { ADS, AD_KEYS, adMetric, type AdNetwork } from '../../../shared/ads.ts'
import { ACCOUNT_KEYS, POST_KEYS } from '../../../shared/analytics.ts'
import { dayOf, isDay, type Day } from '../../../shared/time.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { storedNumbers, type Point } from './facade.ts'
import { addsUpPosts } from './grid.ts'
import { bringIn, placeOfAds } from './import.ts'

export type ManualInput = {
  /** One of these three says what the numbers are about. The results of a live are written down at the live itself. */
  accountId?: string
  postId?: string
  /** By its id or its code: what the ads for this campaign brought on that day. `network` then says where they ran. */
  campaignId?: string
  network?: AdNetwork
  day?: Day
  /** By metric key. Money in whole rupiah, times in milliseconds, shares as a fraction: 0.45 is 45%. */
  values: Record<string, number>
  /** Only for reach of an account: how many days the network counted together. */
  reachDays?: number
}
export type ManualResult = { run: number; saved: number; replaced: number; kept: MetricKey[]; platform: string; about: string }

/** What the numbers are about. `scope` is the account or the ads that they are listed under, `platform` who could have reported them. */
type Target = { type: 'account' | 'post' | 'campaign'; id: string; accountId: string | null; scope: string; platform: string; name: string; about: string; allowed: MetricKey[] }

function targetOf(ctx: Ctx, input: ManualInput, day: Day): Target {
  check([input.accountId, input.postId, input.campaignId].filter(Boolean).length === 1, 'Say what the numbers belong to: one account, one post or one campaign.')
  if (input.campaignId) {
    const campaign = ctx.db.get<{ id: string; code: string; name: string }>('SELECT id, code, name FROM campaigns WHERE (id=? OR code=?) AND brand_id=?', input.campaignId, input.campaignId, ctx.brand) ?? fail(404, 'This campaign is not here any more.', {}, 'missing')
    const network = input.network ?? fail(400, 'Say where these ads ran: Meta, TikTok, Google or Shopee.')
    const { name } = ADS[network]
    return { type: 'campaign', id: campaign.id, accountId: null, scope: placeOfAds(network), platform: name, name: campaign.name, about: `${campaign.code} ${campaign.name}, ${name}`, allowed: AD_KEYS }
  }
  const post = input.postId
    ? (ctx.db.get<{ id: string; title: string; account_id: string; live_at: number }>("SELECT id, title, account_id, live_at FROM posts WHERE id=? AND brand_id=? AND deleted_at IS NULL AND delivery='live'", input.postId, ctx.brand) ?? fail(404, 'Only a post that is live has results.', {}, 'missing'))
    : null
  if (post) check(day >= dayOf(post.live_at), 'This post was not live yet on that day.')
  const account = ctx.db.get<{ id: string; platform: string; handle: string }>('SELECT id, platform, handle FROM accounts WHERE id=? AND brand_id=?', post?.account_id ?? input.accountId!, ctx.brand) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing')
  const platform = PLATFORMS[account.platform as Platform]?.name ?? account.platform
  const whose = { accountId: account.id, scope: account.id, platform }
  return post
    ? { ...whose, type: 'post', id: post.id, name: post.title, about: post.title, allowed: POST_KEYS }
    : { ...whose, type: 'account', id: account.id, name: '', about: `${platform} ${account.handle}`, allowed: ACCOUNT_KEYS }
}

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
  const { type, id, accountId, scope, platform, name, about, allowed } = targetOf(ctx, input, day)
  const entries = Object.entries(input.values)
  check(entries.length > 0, 'There is no number to save.')
  check(!input.reachDays || [1, 7, 28].includes(input.reachDays), 'Reach can be for 1, 7 or 28 days.')
  const given = entries.map(([metric, value]): Point => {
    check(isMetric(metric) && allowed.includes(metric), '{name} cannot be typed here.', 400, { name: isMetric(metric) ? METRICS[metric].label : metric })
    const key = metric as MetricKey
    check(Number.isFinite(value) && Math.abs(value) < 1e13, 'This is not a number.')
    check(value >= 0 || key === 'growth', 'A number below zero cannot be right.')
    check(METRICS[key].unit !== 'percent' || value <= 5, 'Write a share as a fraction: 0.45 is 45%.')
    const level = type === 'post' || METRICS[key].sum === 'last'
    const stored = type === 'campaign' ? adMetric(key, input.network!) : key === 'reach' && type === 'account' && input.reachDays && input.reachDays > 1 ? `reach:${input.reachDays}` : key
    return { subject: type, subjectId: id, accountId, metric: stored, kind: level ? 'total' : 'day', day, value }
  })
  const stored = storedNumbers(ctx)
  const reported = given.filter((p) => stored.isReported(p) || (type === 'account' && addsUpPosts(ctx, id, p.metric)))
  const points = given.filter((p) => !reported.includes(p) && !(isAgent(ctx.actor) && ['person', 'file'].includes(stored.placeOf(p)?.source)))
  if (!points.length) fail(409, reported.length ? '{platform} reported this itself, so its number stays.' : 'A person already gave this number, so an app cannot replace it.', { platform }, 'reported')
  const kept = given.filter((p) => !points.includes(p)).map((p) => p.metric.split(':')[0] as MetricKey)
  const old = points.map(stored.placeOf).filter((row) => !!row)
  const run = ctx.db.tx(() => {
    audit(ctx, 'metrics.typed', { type, id, name: name || about }, `${day}: ${points.map((p) => `${p.metric} ${p.value}`).join(', ')}`.slice(0, 400))
    return bringIn(ctx, 'typed', { scope, name, about: { from: day, to: day, ...(type === 'campaign' ? { campaigns: [id] } : {}) }, points, old, days: type === 'account' ? [day] : [] })
  })
  return { run, saved: points.length, replaced: old.length, kept, platform, about }
}
