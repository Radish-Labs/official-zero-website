import type { App } from '../../core/app.ts'
import { guard, type Ctx } from '../../core/ctx.ts'
import { can, type Actor } from '../../core/actor.ts'
import { readPeriod } from '../../core/period.ts'
import { board, listPosts, toCard, CARD } from '../posts/service.ts'
import { freshness, moneyByCampaign, moneyByDay, moneyOfBrand, moneyTogether, seesProfit, type Span } from '../profit/facade.ts'
import { againstUsual, cellsOf, postResults } from '../metrics/facade.ts'
import { BRANDS, BRAND_IDS } from '../../../shared/brands.ts'
import { METRICS, METRIC_KEYS, type Values } from '../../../shared/metrics.ts'
import type { CampaignResult, MoneyDay, MoneyState, Numbers, Overview, PostResult, Together } from '../../../shared/overview.ts'
import { comparison } from '../../../shared/analytics.ts'
import type { Attention } from '../../../shared/types.ts'
import { DAY, addDays, at, dayOf, daysFrom } from '../../../shared/time.ts'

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

const reviewOf = (ctx: Ctx) => {
  const { items } = listPosts(ctx, { board: 'review', limit: 200 })
  return { count: items.length, first: items[0]?.id ?? null }
}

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
  return { now, ...period, before, brands, all: { ...addUp(brands.map((b) => valuesOf(b.numbers))), ...money.values }, nobody: money.nobody }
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
      to: `/review/${review.first}?from=overview&board=review`,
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
      vars: { n: empty.length, day: empty[0] },
      to: `/calendar?new=${empty[0]}`,
      action: 'Plan a post',
      at: at(empty[0]),
      need: 'create',
    })
  return out
}
