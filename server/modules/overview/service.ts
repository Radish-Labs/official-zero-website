import type { App } from '../../core/app.ts'
import { guard, type Ctx } from '../../core/ctx.ts'
import { can, isAgent, type Actor } from '../../core/actor.ts'
import { readPeriod } from '../../core/period.ts'
import { personRights } from '../agents/grants.ts'
import { board, counts, listPosts, toCard, CARD } from '../posts/service.ts'
import { freshness, moneyByCampaign, moneyByDay, moneyOfBrand, moneyTogether, seesProfit, type Span } from '../profit/facade.ts'
import { againstUsual, cellsOf, postResults } from '../metrics/facade.ts'
import { BRANDS, BRAND_IDS } from '../../../shared/brands.ts'
import { METRICS, METRIC_KEYS, type Values } from '../../../shared/metrics.ts'
import type { CampaignResult, MoneyDay, MoneyState, Numbers, Overview, PostResult, Together } from '../../../shared/overview.ts'
import { comparison } from '../../../shared/analytics.ts'
import type { Attention } from '../../../shared/types.ts'
import { DAY, addDays, at, dayOf, daysFrom } from '../../../shared/time.ts'

const LEVEL = { red: 0, amber: 1, info: 2 }

/**
 * An app hears what waits for the person behind it, also when only the person can do it. It stays an app, so nothing that needs a person
 * can run, and it sees no more of the profit than its connection may.
 */
function forPerson(ctx: Ctx): Ctx {
  const { actor, brand } = ctx
  const seen = isAgent(actor) && actor.memberships[brand]
  const right = seen && personRights(ctx)[brand]
  return isAgent(actor) && seen && right ? { ...ctx, actor: { ...actor, memberships: { [brand]: { role: right.role, profit: seen.profit } } } } : ctx
}

/** Everything that needs a person, worst first. A check that breaks is logged and does not take the others with it. */
export function attentionOf(asked: Ctx): Attention[] {
  const ctx = forPerson(asked)
  const found = new Map<string, Attention>()
  for (const ask of ctx.app.attention) {
    try {
      for (const item of ask(ctx)) if ((!item.need || can(ctx.actor, ctx.brand, item.need)) && !found.has(item.key)) found.set(item.key, item)
    } catch (error) {
      ctx.app.log('error', 'An overview check failed', error)
    }
  }
  return [...found.values()].sort((a, b) => LEVEL[a.level] - LEVEL[b.level] || (a.at ?? Infinity) - (b.at ?? Infinity))
}

/** Adds what may be added: people never, and a ratio is not a sum. A total with a hole in it would look like a smaller result, so there is none. */
export function addUp(parts: Values[]): Values {
  const out: Values = {}
  for (const key of METRIC_KEYS) {
    const values = parts.map((part) => part[key])
    if (METRICS[key].sum === 'add' && values.length && values.every((v): v is number => v != null)) out[key] = values.reduce((sum, v) => sum + v, 0)
  }
  return out
}
const valuesOf = (numbers: Numbers): Values => Object.fromEntries(Object.entries(numbers).map(([key, cell]) => [key, cell.value]))

/** Sales and costs of a period: how complete they are, and each day of it. */
function moneyOf(ctx: Ctx, period: Span, before: Span): { money: MoneyState; days: MoneyDay[] } {
  const { complete, until, notes } = moneyOfBrand(ctx, period, before)
  const known = new Map(moneyByDay(ctx, period).map((d) => [d.day, d.values]))
  return { money: { complete, until, notes }, days: daysFrom(period.from, period.to).map((day) => ({ day, values: known.get(day) ?? {} })) }
}

const reviewOf = (ctx: Ctx) => ({ count: counts(ctx).review, first: listPosts(ctx, { board: 'review', limit: 1 }).items[0]?.id ?? null })

/** The campaigns that did well, the best first, and those that lost money, the worst first. Profit decides which is which, also here. */
function campaignsOf(ctx: Ctx, period: Span): { worked: CampaignResult[]; lost: CampaignResult[] } {
  const money = moneyByCampaign(ctx, period)
  const all = ctx.db.all<Pick<CampaignResult, 'id' | 'code' | 'name'>>('SELECT id, code, name FROM campaigns WHERE brand_id=?', ctx.brand).flatMap((c): CampaignResult[] => {
    const { values, advice } = money.get(c.id)!
    return advice ? [{ ...c, values, advice }] : []
  })
  const left = (c: CampaignResult) => c.values.contribution ?? c.values.net_sales ?? 0
  return {
    worked: all.filter((c) => c.advice.tone === 'mint').sort((a, b) => left(b) - left(a)),
    lost: all.filter((c) => c.advice.tone === 'red').sort((a, b) => left(a) - left(b)),
  }
}

/** Posts that went live in the period and did clearly better than the usual post of the same account and format at the same age. */
function bestPosts(ctx: Ctx, period: Span): PostResult[] {
  const rows = ctx.db.all(`${CARD} AND p.delivery='live' AND p.live_at >= ? AND p.live_at < ? ORDER BY p.live_at DESC LIMIT 600`, ctx.brand, at(period.from), at(addDays(period.to, 1)))
  const ids = rows.map((r) => r.id)
  const results = postResults(ctx, ids)
  const usual = againstUsual(ctx, ids)
  return rows
    .flatMap((row) => {
      const found = usual.get(row.id)
      const { values, typed } = results.get(row.id) ?? {}
      const value = values?.views ?? null
      return found && value != null && found.times >= 1.3 ? [{ post: toCard(row), value, ...(typed?.views ? { typed: typed.views } : {}), times: found.times, usual: found.median, sample: found.n }] : []
    })
    .sort((a, b) => b.times - a.times)
    .slice(0, 3)
}

function weekOf(ctx: Ctx) {
  const first = dayOf(ctx.now)
  const last = addDays(first, 6)
  const { posts } = board(ctx, { from: first, to: last })
  const lives = ctx.db.all("SELECT id, title, starts_at FROM streams WHERE brand_id=? AND starts_at >= ? AND starts_at < ? AND state <> 'cancelled' ORDER BY starts_at", ctx.brand, at(first), at(addDays(last, 1)))
  return daysFrom(first, last).map((day) => ({
    day,
    posts: posts.filter((p) => p.scheduledAt != null && dayOf(p.liveAt ?? p.scheduledAt) === day),
    lives: lives.filter((l) => dayOf(l.starts_at) === day).map((l) => ({ id: l.id, title: l.title, at: l.starts_at })),
  }))
}

export function overview(ctx: Ctx, input: { from?: string; to?: string } = {}): Overview {
  guard(ctx, 'view', 'read')
  const period = readPeriod(input, ctx.now)
  const before = comparison(period, 'before')!
  const campaigns = campaignsOf(ctx, period)
  return {
    now: ctx.now,
    ...period,
    before,
    numbers: cellsOf(ctx, period),
    ...moneyOf(ctx, period, before),
    todo: attentionOf(ctx),
    review: reviewOf(ctx),
    week: weekOf(ctx),
    worked: { posts: bestPosts(ctx, period), campaigns: campaigns.worked.slice(0, 3) },
    lost: campaigns.lost,
    fresh: freshness(ctx),
  }
}

/** The brands of one person, side by side. Each part is read with the rights that the person has in that brand. */
export function together(app: App, actor: Actor, input: { from?: string; to?: string } = {}): Together {
  const mine = BRAND_IDS.filter((brand) => can(actor, brand, 'view')).map((brand) => app.ctx(actor, brand))
  const now = app.now()
  const period = readPeriod(input, now)
  const before = comparison(period, 'before')!
  const money = moneyTogether(mine, period)
  const brands = mine.map((ctx) => {
    const todo = attentionOf(ctx)
    const { posts } = board(ctx, { from: dayOf(now), to: addDays(dayOf(now), 6) })
    const planned = posts.filter((p) => p.scheduledAt != null && p.scheduledAt >= now && p.delivery !== 'live')
    return {
      id: ctx.brand,
      name: BRANDS[ctx.brand].name,
      profit: seesProfit(ctx),
      numbers: cellsOf(ctx, period),
      ...moneyOf(ctx, period, before),
      review: reviewOf(ctx),
      red: todo.filter((x) => x.level === 'red').length,
      todo: todo.slice(0, 3),
      planned: planned.length,
      nextPost: planned[0] ?? null,
    }
  })
  const all: Values = { ...addUp(brands.map((b) => valuesOf(b.numbers))), ...money.values }
  // What is left of one brand can be unknown although its sales are not. A total beside it would not be the sum of what stands there.
  if (brands.some((b) => b.numbers.contribution?.value === null)) all.contribution = all.margin = null
  return { now, ...period, before, brands, all, nobody: money.nobody }
}

/* ---- The checks of the content calendar itself ---- */

/** What a content team has to do next. Money, deliveries, lives and pages report their own things. */
export function contentChecks(ctx: Ctx): Attention[] {
  const out: Attention[] = []
  const today = dayOf(ctx.now)
  /** How many posts wait, which one comes first, and when. After two weeks nobody waits for the old time of a post any more. */
  const waiting = (where: string) =>
    ctx.db.get<{ n: number; late: number; next: number | null; first: string | null }>(
      `WITH open AS (SELECT id, scheduled_at FROM posts WHERE brand_id=?1 AND deleted_at IS NULL AND delivery<>'live' AND ${where})
       SELECT count(*) AS n, coalesce(sum(scheduled_at < ?2), 0) AS late, min(CASE WHEN scheduled_at > ?3 THEN scheduled_at END) AS next,
         (SELECT id FROM open ORDER BY scheduled_at IS NULL, scheduled_at, id LIMIT 1) AS first
       FROM open`,
      ctx.brand,
      ctx.now,
      ctx.now - 14 * DAY,
    )!
  const due = (next: number | null) => next !== null && next < ctx.now + DAY

  const review = waiting("status='review'")
  if (review.n) {
    const { n, late } = review
    out.push({
      key: 'posts.review',
      level: 'amber',
      title: n === 1 ? '1 post to review' : '{n} posts to review',
      vars: { n, late },
      // The calendar says the same: what has passed needs a new time first, and that is more than “soon”.
      note: late ? (n === 1 ? 'Its planned time has passed.' : late === 1 ? 'The planned time of one of them has passed.' : 'The planned time of {late} of them has passed.') : due(review.next) ? 'At least one is planned for the next 24 hours.' : undefined,
      to: `/review/${review.first}?from=overview&board=review`,
      action: 'Start reviewing',
      at: review.next ?? undefined,
      need: 'approve',
    })
  }
  const back = waiting("status='sent_back'")
  // The writer changes these before anything else. Whoever sent them back only has to know that they are still open.
  const mine = !can(ctx.actor, ctx.brand, 'approve')
  if (back.n)
    out.push({
      key: 'posts.sent_back',
      level: due(back.next) ? (mine ? 'red' : 'amber') : mine ? 'amber' : 'info',
      title: back.n === 1 ? '1 post was sent back' : '{n} posts were sent back',
      vars: { n: back.n },
      note: back.next === null ? 'Read the note and change it, or let Claude or ChatGPT do it.' : back.n === 1 ? 'It is planned for {when}. Read the note and change it, or let Claude or ChatGPT do it.' : 'The first is planned for {when}. Read the notes and change them, or let Claude or ChatGPT do it.',
      to: `/review/${back.first}?from=overview&board=sent_back`,
      action: 'Open',
      at: back.next ?? undefined,
      need: 'create',
    })
  const asked = waiting('proposed_at IS NOT NULL')
  if (asked.n) out.push({ key: 'posts.proposals', level: 'amber', title: asked.n === 1 ? 'Somebody suggests another time for a post' : 'Other times are suggested for {n} posts', vars: { n: asked.n }, to: `/review/${asked.first}?from=overview`, action: 'Open', at: asked.next ?? undefined, need: 'approve' })

  // Days of the coming week without a post, a draft or a live. Today counts only until the evening.
  if (!ctx.db.get('SELECT 1 FROM posts WHERE brand_id=? AND deleted_at IS NULL', ctx.brand)) return out
  const from = dayOf(ctx.now + 6 * 3600_000)
  const days = daysFrom(from, addDays(today, 6))
  const week = [ctx.brand, at(from), at(addDays(today, 7))]
  const busy = new Set(
    [
      ...ctx.db.all('SELECT scheduled_at AS at FROM posts WHERE brand_id=? AND deleted_at IS NULL AND scheduled_at >= ? AND scheduled_at < ?', ...week),
      ...ctx.db.all("SELECT starts_at AS at FROM streams WHERE brand_id=? AND state <> 'cancelled' AND starts_at >= ? AND starts_at < ?", ...week),
    ].map((r) => dayOf(r.at)),
  )
  const empty = days.filter((day) => !busy.has(day))
  if (empty.length && ctx.db.get('SELECT 1 FROM accounts WHERE brand_id=? AND archived_at IS NULL', ctx.brand))
    out.push({
      key: 'posts.gap',
      level: 'info',
      title: empty.length === days.length ? 'Nothing is planned for the next 7 days' : empty.length === 1 ? 'Nothing is planned on {day}' : 'Nothing is planned on {n} of the next 7 days',
      vars: { n: empty.length },
      day: empty[0],
      to: `/calendar?new=${empty[0]}`,
      action: 'Plan a post',
      at: at(empty[0]),
      need: 'create',
    })
  return out
}

/** The way into a new dashboard, one step after the other. It ends with the first post that is live, or as soon as each step is done. */
export function firstSteps(ctx: Ctx): Attention[] {
  const has = (sql: string, ...args: (string | number)[]) => !!ctx.db.get(sql, ...args)
  if (has("SELECT 1 FROM posts WHERE brand_id=? AND delivery='live'", ctx.brand)) return []
  const person = isAgent(ctx.actor) ? ctx.actor.userId : ctx.actor.id
  const steps: (false | Omit<Attention, 'level'>)[] = [
    !has('SELECT 1 FROM accounts WHERE brand_id=? AND archived_at IS NULL', ctx.brand) && { key: 'start.accounts', title: 'Add the accounts of this brand', note: 'Then everybody can write, plan and review for them.', to: '/connections', action: 'Add an account', need: 'manage' },
    !has("SELECT 1 FROM connections WHERE brand_id IN (?, '') AND provider='buffer' AND removed_at IS NULL", ctx.brand) && { key: 'start.buffer', title: 'Connect Buffer', note: 'Then approved posts can go out from here. Nothing is published before a person says so.', to: '/connections', action: 'Connect', need: 'manage' },
    !has('SELECT 1 FROM memberships WHERE brand_id=? AND user_id<>?', ctx.brand, person) && { key: 'start.team', title: 'Invite your team', note: 'Everybody gets a sign-in of their own, and you choose what they may do.', to: '/?settings=team', action: 'Invite', need: 'manage' },
    !has('SELECT 1 FROM agent_grants WHERE user_id=? AND connected_at IS NOT NULL AND revoked_at IS NULL AND expires_at>? AND ? IN (SELECT value FROM json_each(brands))', person, ctx.now, ctx.brand) && { key: 'start.agents', title: 'Connect Claude or ChatGPT', note: 'They write drafts and plan the calendar with you. A person approves everything.', to: '/?settings=agents', action: 'Connect', need: 'create' },
    !has('SELECT 1 FROM posts WHERE brand_id=? AND deleted_at IS NULL', ctx.brand) && { key: 'start.post', title: 'Write the first post', note: 'It goes to review first, and nothing is published by itself.', to: '/calendar?new=1', action: 'Write it', need: 'create' },
  ]
  return steps.flatMap((step) => (step ? [{ ...step, level: 'info' as const }] : []))
}
