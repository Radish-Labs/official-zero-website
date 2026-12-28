import type { Ctx } from '../../core/ctx.ts'
import { can } from '../../core/actor.ts'
import { check } from '../../core/errors.ts'
import { readPeriod } from '../../core/period.ts'
import { ratio, withRatios, METRICS, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { comparison, emptyCell, lengthOf, MONEY_KEYS, SITE_KEYS, type Cell, type Compare, type Note, type Period } from '../../../shared/analytics.ts'
import { NO_CAMPAIGN } from '../../../shared/profit.ts'
import { dayOf, daysBetween, daysFrom, type Day } from '../../../shared/time.ts'
import { campaignRow } from '../campaigns/facade.ts'
import { linksByDay, moneyByCampaign, moneyByDay, moneyByLink, moneyOfBrand } from '../profit/facade.ts'
import { once, type Cache, type Choice } from './grid.ts'
import { daysOf, pairFor, sourcesOf } from './known.ts'
import { EVENTS, countedSince } from './site.ts'

/** What somebody asks for: a period, what to compare it with, and which part of the brand. */
export type Ask = { from?: string; to?: string; compare?: Compare; accounts?: string[]; formats?: string[]; campaign?: string }
export type AccountRow = { id: string; platform: string; handle: string; sort: number; archived_at: number | null; created_at: number; provider: string | null; state: string | null; trouble: string | null; linked: number; place: number }
export type Scope = {
  period: Period
  before: Period | null
  today: Day
  /** Every account of the brand that matters here, in its fixed order. */
  all: AccountRow[]
  accounts: AccountRow[]
  formats: string[]
  /** One campaign, or NO_CAMPAIGN for what belongs to none. */
  campaign: { id: string; code: string; name: string } | null
  /** Set when a format or a campaign was chosen: only these posts count. */
  choice: Choice | null
  filtered: boolean
  cache: Cache
}

/** Margins and product cost need their own permission, and an agent also needs the scope for it. */
export const seesProfit = (ctx: Pick<Ctx, 'actor' | 'brand'>) => can(ctx.actor, ctx.brand, 'profit') && (ctx.actor.type !== 'agent' || ctx.actor.scopes.includes('profit.read'))

export function accountsOf(ctx: Pick<Ctx, 'db' | 'brand'>): AccountRow[] {
  return ctx.db
    .all<AccountRow>(
      `SELECT a.id, a.platform, a.handle, a.sort, a.archived_at, a.created_at, c.provider, c.state, c.trouble, a.external_id IS NOT NULL AS linked
       FROM accounts a LEFT JOIN connections c ON c.id=a.connection_id AND c.removed_at IS NULL WHERE a.brand_id=? ORDER BY a.sort, a.created_at, a.id`,
      ctx.brand,
    )
    .map((a, place) => ({ ...a, place }))
}

function oneCampaign(ctx: Ctx, asked: string): Scope['campaign'] {
  const { id, code, name } = campaignRow(ctx, asked)
  return { id, code, name }
}

export function readScope(ctx: Ctx, ask: Ask, cache: Cache = new Map()): Scope {
  const period = readPeriod(ask, ctx.now)
  const accounts = accountsOf(ctx)
  const asked = new Set(ask.accounts ?? [])
  for (const id of asked) check(accounts.some((a) => a.id === id), 'This account does not belong to this brand.', 404, {}, 'missing')
  // An account that was removed keeps its numbers for the time in which it was there.
  const all = accounts.filter((a) => !a.archived_at || dayOf(a.archived_at) >= period.from || asked.has(a.id))
  const campaign = ask.campaign === NO_CAMPAIGN
    ? { id: NO_CAMPAIGN, code: '', name: 'Without a campaign' }
    : ask.campaign
    ? oneCampaign(ctx, ask.campaign)
    : null
  const formats = [...new Set(ask.formats ?? [])]
  const chosen = asked.size ? all.filter((a) => asked.has(a.id)) : all
  const choice = formats.length || campaign ? choose(ctx, chosen, formats, campaign?.id ?? null, cache) : null
  return { period, before: comparison(period, ask.compare ?? 'before'), today: dayOf(ctx.now), all, accounts: chosen, formats, campaign, choice, filtered: asked.size > 0 && chosen.length < all.length, cache }
}

/** The accounts that can have numbers here. With a format or a campaign, an account without such a post has nothing to report, which is not a gap. */
export const inPlay = (scope: Scope): AccountRow[] => (scope.choice ? scope.accounts.filter((a) => scope.choice!.owners.has(a.id)) : scope.accounts)

function choose(ctx: Ctx, accounts: AccountRow[], formats: string[], campaign: string | null, cache: Cache): Choice {
  const live = once(cache, 'posts', () =>
    ctx.db
      .all<{ id: string; format: string; campaign_id: string | null; account_id: string; live_at: number }>("SELECT id, format, campaign_id, account_id, live_at FROM posts WHERE brand_id=? AND delivery='live' AND live_at IS NOT NULL AND deleted_at IS NULL ORDER BY live_at", ctx.brand)
      .map((p) => ({ ...p, day: dayOf(p.live_at) })),
  )
  const mine = new Set(accounts.map((a) => a.id))
  const start = new Map<string, Day>()
  const choice: Choice = { ids: new Set(), owners: new Map() }
  for (const p of live) {
    if (!mine.has(p.account_id)) continue
    if (!start.has(p.account_id)) start.set(p.account_id, p.day)
    if ((formats.length && !formats.includes(p.format)) || (campaign && (p.campaign_id ?? NO_CAMPAIGN) !== campaign)) continue
    choice.ids.add(p.id)
    // All posts of a campaign are planned here. Other posts can be older than our first one of this account, so before it nobody knows.
    if (!choice.owners.has(p.account_id)) choice.owners.set(p.account_id, { since: campaign && campaign !== NO_CAMPAIGN ? '' : start.get(p.account_id)!, first: p.day })
  }
  return choice
}

/* ---- Website and money ---- */

const allLinks = (ctx: Ctx) => ctx.db.all<{ id: string; code: string; campaign_id: string; account_id: string | null }>('SELECT id, code, campaign_id, account_id FROM links WHERE brand_id=?', ctx.brand)
/**
 * Links that belong to the chosen part of the brand. null: not a matter of links, because the whole brand counts, or only what came
 * without a campaign. Every link belongs to a campaign.
 */
export function linksOf(ctx: Ctx, scope: Scope): { id: string; code: string }[] | null {
  if (!scope.filtered && (!scope.campaign || scope.campaign.id === NO_CAMPAIGN)) return null
  return allLinks(ctx)
    .filter((l) => (!scope.campaign || l.campaign_id === scope.campaign.id) && (!scope.filtered || (!!l.account_id && scope.accounts.some((a) => a.id === l.account_id))))
}

/** What the website counted on each day; null for days before it counted anything at all. `counts` says which link codes belong to it. */
function siteByDay(ctx: Ctx, period: Period, counts: (code: string) => boolean, cache: Cache): Record<string, (number | null)[]> {
  const size = lengthOf(period)
  const since = countedSince(ctx)
  const start = since ? Math.max(0, daysBetween(period.from, since)) : size
  const out = Object.fromEntries(SITE_KEYS.map((k) => [k, Array.from({ length: size }, (_, i) => (i >= start ? 0 : null))])) as Record<string, (number | null)[]>
  if (start >= size) return out
  const rows = once(cache, `site ${period.from} ${period.to}`, () =>
    ctx.db.all<{ day: Day; link_code: string; event: string; n: number }>('SELECT day, link_code, event, sum(n) AS n FROM site_counts WHERE brand_id=? AND day>=? AND day<=? GROUP BY day, link_code, event', ctx.brand, period.from, period.to),
  )
  for (const row of rows) {
    const key = EVENTS[row.event]
    if (key && counts(row.link_code)) out[key][daysBetween(period.from, row.day)]! += row.n
  }
  return out
}

/** The website's days for this choice. Without a link nothing can be counted for a campaign or an account: unknown, and not zero. */
export function siteOf(ctx: Ctx, period: Period, scope: Scope): Record<string, (number | null)[]> {
  const links = linksOf(ctx, scope)
  if (scope.formats.length || links?.length === 0) return {}
  const codes = new Set((links ?? (scope.campaign ? allLinks(ctx) : [])).map((l) => l.code))
  return siteByDay(ctx, period, links ? (code) => codes.has(code) : (code) => !codes.has(code), scope.cache)
}

type Money = {
  values: Values
  /**
   * Only our own website. Sales and costs of a whole brand hold every channel, but orders, customers and visits are only known for the
   * website, so a formula that mixes the two has to use this part.
   */
  website?: Values
  complete: boolean
  notes: Note[]
}
const COSTS: MetricKey[] = ['ad_spend', 'campaign_costs']
const wholeBrand = (ctx: Ctx, period: Period, scope: Scope) =>
  once(scope.cache, `brand ${period.from} ${period.to}`, () => moneyOfBrand(ctx, period, period.from === scope.period.from && period.to === scope.period.to ? scope.before : null))

/** Money of the whole brand, of one campaign, or of the links on some accounts. Without the permission, margins are not even loaded. */
export function moneyFor(ctx: Ctx, period: Period, scope: Scope, links: { id: string }[] | null): Money {
  if (scope.formats.length) return { values: {}, complete: true, notes: [] }
  const span = `${period.from} ${period.to}`
  let money: Money
  if (scope.filtered) {
    const byLink = once(scope.cache, `links ${span}`, () => moneyByLink(ctx, period))
    const values: Values = {}
    for (const link of links ?? []) for (const [k, v] of Object.entries(byLink.get(link.id) ?? {})) if (v != null && METRICS[k as MetricKey]?.sum === 'add') values[k as MetricKey] = (values[k as MetricKey] ?? 0) + v
    money = { values, complete: true, notes: [] }
  } else if (scope.campaign) {
    money = once(scope.cache, `campaigns ${span}`, () => moneyByCampaign(ctx, period)).get(scope.campaign.id)!
    // Orders need a link to be found at all, so without one it is not known that nothing was sold.
    if (links?.length === 0 && ![...COSTS, 'orders' as const].some((k) => money.values[k])) money = { ...money, values: Object.fromEntries(COSTS.filter((k) => money.values[k] !== undefined).map((k) => [k, money.values[k]])) }
  } else money = wholeBrand(ctx, period, scope)
  return { ...money, values: allowed(ctx, money.values), ...(money.website ? { website: allowed(ctx, money.website) } : {}) }
}
export const allowed = (ctx: Pick<Ctx, 'actor' | 'brand'>, values: Values): Values => (seesProfit(ctx) ? values : Object.fromEntries(Object.entries(values).filter(([k]) => !METRICS[k as MetricKey]?.profit)))

/** The same money on each day, so that the days of an account or a campaign add up to its total. null: no day is known. */
export function moneyDays(ctx: Ctx, period: Period, scope: Scope): Record<string, (number | null)[]> | null {
  if (scope.formats.length) return null
  const links = linksOf(ctx, scope)
  const read = scope.filtered ? linksByDay(ctx, period, new Set(links!.map((l) => l.id))) : moneyByDay(ctx, period, scope.campaign?.id)
  if (!read.length) return null
  const rows = new Map(read.map((r) => [r.day, allowed(ctx, r.values)]))
  // What nobody can know about the whole period, because there is no link that could bring it, is not a zero on its days either.
  const whole = links && moneyFor(ctx, period, scope, links).values
  const days = daysFrom(period.from, period.to)
  const rates = MONEY_RATES.filter((k) => [...rows.values()].some((v) => v[k] !== undefined))
  return Object.fromEntries([...MONEY_KEYS, ...rates].map((k) => [k, days.map((d) => (whole && whole[k] === undefined && !rates.includes(k) ? null : (rows.get(d)?.[k] ?? null)))]))
}
/** The website's part of the money on each day, for formulas that mix sales with visits, orders or customers. */
export function websiteDays(ctx: Ctx, period: Period, scope: Scope): (Values | null)[] {
  return daysFrom(period.from, period.to).map((day) => (day > scope.today ? null : (moneyFor(ctx, { from: day, to: day }, scope, null).website ?? null)))
}
export const MONEY_RATES: MetricKey[] = ['cost_per_order', 'cac', 'roas', 'aov', 'margin']
/** Every rate of these numbers. The ones over money stay as the profit part gave them, also when it says that they are not known. */
export const withMoneyRates = (values: Values): Values => ({ ...withRatios(values), ...Object.fromEntries(MONEY_RATES.filter((k) => values[k] !== undefined).map((k) => [k, values[k]])) })
/** Rates over money are worked out where the orders are, because sales hold every channel and orders only those of the website. */
export const rateOf = (key: MetricKey, values: Values): number | null => (values[key] !== undefined ? values[key]! : METRICS[key].sum === 'ratio' ? ratio(key, values) : null)

/** Website and money for some days as one set of values. Each of them only holds the days that it knows, see `daysOf`. */
export type BrandValues = { values: Values; website?: Values; complete: boolean; notes: Note[] }
export function brandValues(ctx: Ctx, period: Period, scope: Scope): BrandValues {
  const money = moneyFor(ctx, period, scope, linksOf(ctx, scope))
  const site = siteOf(ctx, period, scope)
  const values: Values = { ...money.values }
  for (const key of SITE_KEYS) {
    const known = (site[key] ?? []).filter((v): v is number => v !== null)
    if (known.length) values[key] = known.reduce((s, v) => s + v, 0)
  }
  for (const key of MONEY_RATES) if (!METRICS[key].profit || seesProfit(ctx)) values[key] = rateOf(key, values)
  return { ...money, values }
}

/** For a chosen campaign: which cost did nobody assign to it, when that is the reason why this number is missing? */
function unassigned(key: MetricKey, { ad_spend, campaign_costs }: Values): string | undefined {
  const [ads, others] = [ad_spend === null, campaign_costs === null]
  if (!(key === 'ad_spend' || key === 'roas' ? ads : key === 'campaign_costs' ? others : (key === 'cost_per_order' || key === 'cac') && ads && others)) return undefined
  if (ads && others) return 'What a campaign costs is unknown until somebody assigns a cost to it in Executive.'
  return ads ? 'No ad spend is assigned to this campaign in Executive yet.' : 'Besides ads, no cost is assigned to this campaign in Executive yet.'
}

/** The numbers of the website and of Executive with their change, and `over`, which gives all of them for some other days. */
export type BrandNumbers = { cells: Record<string, Cell>; over: (days: Period) => BrandValues }
export function brandOver(ctx: Ctx, scope: Scope): BrandNumbers['over'] {
  const read = new Map<string, BrandValues>()
  return (days) => once(read, `${days.from} ${days.to}`, () => brandValues(ctx, days, scope))
}
export function brandCells(ctx: Ctx, scope: Scope): BrandNumbers {
  const { period, before, cache } = scope
  const over = brandOver(ctx, scope)
  const size = lengthOf(period)
  const cells: Record<string, Cell> = {}
  for (const key of BRAND_NUMBERS) {
    if (METRICS[key].profit && !seesProfit(ctx)) continue
    const sources = sourcesOf([key])
    const days = once(cache, `days ${sources} ${period.from} ${period.to}`, () => daysOf(ctx, sources, period))
    const pair = before && once(cache, `pair ${sources} ${period.from} ${period.to} ${before.from} ${before.to}`, () => pairFor(ctx, sources, period, before))
    const of = (some: Period | null | undefined) => (some ? rateOf(key, over(some).values) : null)
    const [value, a, b] = [of(days), of(pair?.now), of(pair?.before)]
    const why = days && value === null ? unassigned(key, over(days).values) : undefined
    cells[key] = {
      ...emptyCell(METRICS[key].sum === 'ratio' ? 'ratio' : 'sum'),
      value,
      before: pair ? of(before) : null,
      fair: a !== null && b !== null ? { now: a, before: b, days: lengthOf(pair!.now), all: pair!.all } : null,
      days: value === null ? 0 : lengthOf(days!),
      of: size,
      ...(why ? { unassigned: why } : {}),
    }
  }
  return { cells, over }
}

const BRAND_NUMBERS: MetricKey[] = [...SITE_KEYS, ...MONEY_KEYS, 'cart_rate', 'order_rate', ...MONEY_RATES]
const BRAND_KEYS = new Set<MetricKey>([...SITE_KEYS, ...MONEY_KEYS])
/** Numbers of the website or of Executive, also the ones that are worked out from them. */
export function belongsToBrand(key: MetricKey): boolean {
  const parts = METRICS[key].parts
  return BRAND_KEYS.has(key) || (!!parts && belongsToBrand(parts.bottom))
}
