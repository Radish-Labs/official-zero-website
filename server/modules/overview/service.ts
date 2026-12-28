import type { App } from '../../core/app.ts'
import { guard, type Ctx } from '../../core/ctx.ts'
import { can, isAgent, type Actor } from '../../core/actor.ts'
import { check } from '../../core/errors.ts'
import { board, listPosts, toCard, CARD } from '../posts/service.ts'
import { freshness, moneyByCampaign, moneyByDay, moneyOfBrand, type Span } from '../profit/facade.ts'
import { accountResults, againstUsual, postResults, siteValues } from '../metrics/facade.ts'
import { BRANDS, BRAND_IDS, type BrandId } from '../../../shared/brands.ts'
import { METRICS, METRIC_KEYS, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { judge, type CampaignResult, type Overview, type PostResult, type Together } from '../../../shared/overview.ts'
import { comparison } from '../../../shared/analytics.ts'
import type { Attention } from '../../../shared/types.ts'
import { DAY, addDays, at, dayLabel, dayOf, daysBetween, daysFrom, isDay } from '../../../shared/time.ts'

const LEVEL = { red: 0, amber: 1, info: 2 }

/** Everything that needs a person, worst first. A check that breaks is logged and does not take the others with it. */
export function attentionOf(ctx: Ctx): Attention[] {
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

/** Adds what may be added. People are never added up, and a ratio is not a sum. */
export function addUp(parts: Iterable<Values>): Values {
  const out: Values = {}
  for (const values of parts)
    for (const key of METRIC_KEYS) {
      const value = values[key]
      if (value == null || METRICS[key].sum !== 'add') continue
      out[key] = (out[key] ?? 0) + value
    }
  return out
}

/** What all accounts reported together, and which of these numbers somebody typed for at least one of them. */
function socialOf(ctx: Ctx, span: Span): { values: Values; typed: MetricKey[] } {
  const accounts = [...accountResults(ctx, span).values()]
  return { values: addUp(accounts.map((a) => a.values)), typed: [...new Set(accounts.flatMap((a) => a.typed))] }
}

/** Without the permission, no number that shows a cost or a margin leaves the server. */
export function withoutProfit(values: Values): Values {
  return Object.fromEntries(Object.entries(values).filter(([key]) => !METRICS[key as keyof typeof METRICS]?.profit)) as Values
}

export const mayProfit = (ctx: Ctx) => can(ctx.actor, ctx.brand, 'profit') && (!isAgent(ctx.actor) || ctx.actor.scopes.includes('profit.read'))

function span(input: { from?: string; to?: string }, now: number): Span {
  const to = input.to ?? dayOf(now)
  const from = input.from ?? addDays(to, -27)
  check(isDay(from) && isDay(to) && from <= to && daysBetween(from, to) <= 400, 'Choose a shorter period.')
  return { from, to }
}
/** The same rule as in Analytics and Profit, so that three pages never show three different changes for the same days. */
const before = (span: Span): Span => comparison(span, 'before')!

const reviewOf = (ctx: Ctx) => {
  const { items } = listPosts(ctx, { board: 'review', limit: 200 })
  return { count: items.length, first: items[0]?.id ?? null }
}

function campaignsOf(ctx: Ctx, period: Span): CampaignResult[] {
  const seesProfit = mayProfit(ctx)
  const rows = new Map(ctx.db.all('SELECT id, code, name, target_roas FROM campaigns WHERE brand_id=?', ctx.brand).map((c) => [c.id as string, c]))
  const out: CampaignResult[] = []
  for (const [id, money] of moneyByCampaign(ctx, period)) {
    const c = rows.get(id)
    if (!c) continue
    const values = seesProfit ? money.values : withoutProfit(money.values)
    out.push({ id, code: c.code, name: c.name, values, complete: money.complete, judged: judge(values, money.complete, c.target_roas) })
  }
  return out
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
  const period = span(input, ctx.now)
  const past = before(period)
  const clean = mayProfit(ctx) ? (v: Values) => v : withoutProfit
  const money = moneyOfBrand(ctx, period)
  const campaigns = campaignsOf(ctx, period)
  const social = socialOf(ctx, period)
  const weight = (c: CampaignResult) => c.judged.amount ?? c.values.net_sales ?? 0
  return {
    now: ctx.now,
    ...period,
    before: past,
    money: { now: clean(money.values), before: clean(moneyOfBrand(ctx, past).values), complete: money.complete, notes: money.notes },
    social: { now: social.values, before: socialOf(ctx, past).values, typed: social.typed },
    site: { now: siteValues(ctx, period).brand, before: siteValues(ctx, past).brand },
    days: moneyByDay(ctx, period).map((d) => ({ day: d.day, values: clean(d.values) })),
    todo: attentionOf(ctx),
    review: reviewOf(ctx),
    week: weekOf(ctx),
    worked: { posts: bestPosts(ctx, period), campaigns: campaigns.filter((c) => c.judged.verdict === 'earns').sort((a, b) => weight(b) - weight(a)).slice(0, 3) },
    lost: campaigns.filter((c) => c.judged.verdict === 'loses' || c.judged.verdict === 'below').sort((a, b) => (a.judged.amount ?? 0) - (b.judged.amount ?? 0) || (a.judged.roas ?? 0) - (b.judged.roas ?? 0)).slice(0, 5),
    fresh: freshness(ctx),
  }
}

/** The brands of one person, side by side. Each part is read with the rights that the person has in that brand. */
export function together(app: App, actor: Actor, input: { from?: string; to?: string } = {}): Together {
  const mine = BRAND_IDS.filter((brand) => can(actor, brand, 'view'))
  const now = app.now()
  const period = span(input, now)
  const past = before(period)
  return {
    now,
    ...period,
    before: past,
    brands: mine.map((brand: BrandId) => {
      const ctx = app.ctx(actor, brand)
      const profit = mayProfit(ctx)
      const clean = profit ? (v: Values) => v : withoutProfit
      const social = socialOf(ctx, period)
      const all = (s: Span) => ({ ...(s === period ? social : socialOf(ctx, s)).values, ...siteValues(ctx, s).brand, ...clean(moneyOfBrand(ctx, s).values) })
      const todo = attentionOf(ctx)
      const { posts } = board(ctx, { from: dayOf(now), to: addDays(dayOf(now), 6) })
      const planned = posts.filter((p) => p.scheduledAt != null && p.scheduledAt >= now && p.delivery !== 'live')
      return {
        id: brand,
        name: BRANDS[brand].name,
        profit,
        now: all(period),
        before: all(past),
        typed: social.typed,
        complete: moneyOfBrand(ctx, period).complete,
        days: moneyByDay(ctx, period).map((d) => ({ day: d.day, values: clean(d.values) })),
        review: reviewOf(ctx),
        red: todo.filter((x) => x.level === 'red').length,
        todo: todo.slice(0, 3),
        planned: planned.length,
        nextPost: planned[0] ?? null,
      }
    }),
  }
}

/* ---- The checks of the content calendar itself ---- */

/** What a content team has to do next. Money, deliveries, lives and pages report their own things. */
export function contentChecks(ctx: Ctx): Attention[] {
  const out: Attention[] = []
  const today = dayOf(ctx.now)
  const review = ctx.db.get<{ n: number; next: number | null; first: string | null }>(
    `SELECT count(*) AS n, min(scheduled_at) AS next, (SELECT id FROM posts WHERE brand_id=?1 AND deleted_at IS NULL AND status='review' AND delivery<>'live' ORDER BY scheduled_at IS NULL, scheduled_at, id LIMIT 1) AS first
     FROM posts WHERE brand_id=?1 AND deleted_at IS NULL AND status='review' AND delivery<>'live'`,
    ctx.brand,
  )!
  if (review.n) {
    const soon = review.next != null && review.next < ctx.now + DAY
    out.push({
      key: 'posts.review',
      level: soon ? 'amber' : 'info',
      title: review.n === 1 ? '1 post to review' : '{n} posts to review',
      vars: { n: review.n },
      note: soon ? 'At least one is planned for the next 24 hours.' : undefined,
      to: `/review/${review.first}`,
      action: 'Start reviewing',
      at: review.next ?? undefined,
      need: 'approve',
    })
  }
  const back = ctx.db.get<{ n: number; first: string }>("SELECT count(*) AS n, min(id) AS first FROM posts WHERE brand_id=? AND deleted_at IS NULL AND status='sent_back' AND delivery<>'live'", ctx.brand)!
  if (back.n)
    out.push({ key: 'posts.sent_back', level: 'info', title: back.n === 1 ? '1 post was sent back' : '{n} posts were sent back', vars: { n: back.n }, note: 'Read the note and change it, or let Claude or ChatGPT do it.', to: '/calendar?status=sent_back', action: 'Open', need: 'create' })
  const asked = ctx.db.get<{ n: number; first: string }>('SELECT count(*) AS n, min(id) AS first FROM posts WHERE brand_id=? AND deleted_at IS NULL AND proposed_at IS NOT NULL AND delivery<>\'live\'', ctx.brand)!
  if (asked.n) out.push({ key: 'posts.proposals', level: 'info', title: asked.n === 1 ? 'Somebody suggests another time for a post' : 'Other times are suggested for {n} posts', vars: { n: asked.n }, to: `/review/${asked.first}`, action: 'Open', need: 'approve' })

  // Days of the coming week without anything planned. Today counts only until the evening.
  const from = dayOf(ctx.now + 6 * 3600_000)
  const days = daysFrom(from, addDays(today, 6))
  const busy = new Set(
    ctx.db.all("SELECT scheduled_at FROM posts WHERE brand_id=? AND deleted_at IS NULL AND status<>'draft' AND scheduled_at >= ? AND scheduled_at < ?", ctx.brand, at(from), at(addDays(today, 7))).map((r) => dayOf(r.scheduled_at)),
  )
  const empty = days.filter((day) => !busy.has(day))
  if (empty.length && ctx.db.get('SELECT 1 FROM accounts WHERE brand_id=? AND archived_at IS NULL', ctx.brand))
    out.push({
      key: 'posts.gap',
      level: 'info',
      title: empty.length === days.length ? 'Nothing is planned for the next 7 days' : empty.length === 1 ? 'Nothing is planned on {day}' : 'Nothing is planned on {n} of the next 7 days',
      vars: { n: empty.length, day: dayLabel(empty[0], 'id', today, true) },
      to: `/calendar?new=${empty[0]}`,
      action: 'Plan a post',
      at: at(empty[0]),
      need: 'create',
    })
  return out
}
