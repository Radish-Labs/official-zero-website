import type { Ctx } from '../../core/ctx.ts'
import { can } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { ratio, METRICS, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { comparison, lengthOf, MONEY_KEYS, SITE_KEYS, type Cell, type Compare, type Note, type Period } from '../../../shared/analytics.ts'
import { addDays, dayOf, daysBetween, daysFrom, isDay, type Day } from '../../../shared/time.ts'
import { moneyByCampaign, moneyByDay, moneyByLink, moneyOfBrand } from '../profit/facade.ts'
import { countedSince } from './facade.ts'
import { once, type Cache, type Choice } from './grid.ts'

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
  campaign: { id: string; code: string; name: string } | null
  /** Set when a format or a campaign was chosen: only these posts count. */
  choice: Choice | null
  filtered: boolean
  cache: Cache
}

const LONGEST = 400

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

export function readScope(ctx: Ctx, ask: Ask, cache: Cache = new Map()): Scope {
  const today = dayOf(ctx.now)
  const to = ask.to ?? today
  const from = ask.from ?? addDays(to > today ? today : to, -27)
  check(isDay(from) && isDay(to), 'Choose a first and a last day.')
  check(from <= to, 'The first day comes after the last one.')
  check(from <= today, 'This period has not started yet.')
  const period = { from, to: to > today ? today : to }
  check(lengthOf(period) <= LONGEST, 'Choose a shorter period. {n} days is the limit.', 400, { n: LONGEST })
  const accounts = accountsOf(ctx)
  const asked = new Set(ask.accounts ?? [])
  for (const id of asked) check(accounts.some((a) => a.id === id), 'This account does not belong to this brand.', 404, {}, 'missing')
  // An account that was removed keeps its numbers for the time in which it was there.
  const all = accounts.filter((a) => !a.archived_at || dayOf(a.archived_at) >= period.from || asked.has(a.id))
  const campaign = ask.campaign
    ? (ctx.db.get<{ id: string; code: string; name: string }>('SELECT id, code, name FROM campaigns WHERE (id=? OR code=?) AND brand_id=?', ask.campaign, ask.campaign.toUpperCase(), ctx.brand) ?? fail(404, '{what} is not here any more.', { what: 'This campaign' }, 'missing'))
    : null
  const formats = [...new Set(ask.formats ?? [])]
  const chosen = asked.size ? all.filter((a) => asked.has(a.id)) : all
  const choice = formats.length || campaign ? choose(ctx, chosen, formats, campaign?.id ?? null, cache) : null
  return { period, before: comparison(period, ask.compare ?? 'before'), today, all, accounts: chosen, formats, campaign, choice, filtered: asked.size > 0 && chosen.length < all.length, cache }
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
    if ((formats.length && !formats.includes(p.format)) || (campaign && p.campaign_id !== campaign)) continue
    choice.ids.add(p.id)
    // All posts of a campaign are planned here. Posts of a format can be older than our first one of this account, so before it nobody knows.
    if (!choice.owners.has(p.account_id)) choice.owners.set(p.account_id, { since: campaign ? '' : start.get(p.account_id)!, first: p.day })
  }
  return choice
}

/* ---- Website and money ---- */

const EVENTS: Record<string, MetricKey> = { visit: 'visits', cart: 'carts', checkout: 'checkouts', handoff: 'handoffs' }

/** Links that belong to the chosen part of the brand; null means everything, also visits without a link. */
export function linksOf(ctx: Ctx, scope: Scope): { id: string; code: string }[] | null {
  if (!scope.campaign && !scope.filtered) return null
  return ctx.db
    .all<{ id: string; code: string; campaign_id: string; account_id: string | null }>('SELECT id, code, campaign_id, account_id FROM links WHERE brand_id=?', ctx.brand)
    .filter((l) => (!scope.campaign || l.campaign_id === scope.campaign.id) && (!scope.filtered || (!!l.account_id && scope.accounts.some((a) => a.id === l.account_id))))
}

/** What the website counted on each day; null for days before it counted anything at all. */
function siteByDay(ctx: Ctx, period: Period, codes: Set<string> | null, cache: Cache): Record<string, (number | null)[]> {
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
    if (key && (!codes || codes.has(row.link_code))) out[key][daysBetween(period.from, row.day)]! += row.n
  }
  return out
}

/** The website's days for this choice. Without a link nothing can be counted for a campaign or an account: unknown, and not zero. */
export function siteOf(ctx: Ctx, period: Period, scope: Scope): Record<string, (number | null)[]> {
  const links = linksOf(ctx, scope)
  if (scope.formats.length || links?.length === 0) return {}
  return siteByDay(ctx, period, links && new Set(links.map((l) => l.code)), scope.cache)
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
const SOLD: MetricKey[] = ['orders', 'new_customers', 'repeat_customers', 'net_sales', 'refunds', 'product_cost', 'packing', 'variable_costs', 'contribution']
const COSTS: MetricKey[] = ['ad_spend', 'campaign_costs']
/**
 * The profit part leaves out campaigns and links without an order or a cost. When it knows this period of the brand, that is a real
 * zero. Orders need a link to be found at all, so without one they stay unknown.
 */
function nothing(ctx: Ctx, period: Period, scope: Scope, keys: MetricKey[]): Values {
  const known = once(scope.cache, `brand ${period.from} ${period.to}`, () => moneyOfBrand(ctx, period)).values
  return Object.fromEntries(keys.filter((k) => known[k] != null).map((k) => [k, 0]))
}

/** Money of the whole brand, of one campaign, or of the links on some accounts. Without the permission, margins are not even loaded. */
export function moneyFor(ctx: Ctx, period: Period, scope: Scope, links: { id: string }[] | null): Money {
  if (scope.formats.length) return { values: {}, complete: true, notes: [] }
  const span = `${period.from} ${period.to}`
  let money: Money
  if (scope.filtered) {
    const byLink = once(scope.cache, `links ${span}`, () => moneyByLink(ctx, period))
    const values: Values = links?.length ? nothing(ctx, period, scope, SOLD.slice(0, 5)) : {}
    for (const link of links ?? []) for (const [k, v] of Object.entries(byLink.get(link.id) ?? {})) if (v != null && METRICS[k as MetricKey]?.sum === 'add') values[k as MetricKey] = (values[k as MetricKey] ?? 0) + v
    money = { values, complete: true, notes: [] }
  } else if (scope.campaign) {
    const { values, complete, notes } = once(scope.cache, `campaigns ${span}`, () => moneyByCampaign(ctx, period)).get(scope.campaign.id) ?? { values: nothing(ctx, period, scope, links?.length ? [...COSTS, ...SOLD] : COSTS), complete: true, notes: [] }
    money = { values, complete, notes }
  } else money = once(scope.cache, `brand ${span}`, () => moneyOfBrand(ctx, period))
  return { ...money, values: allowed(ctx, money.values), ...(money.website ? { website: allowed(ctx, money.website) } : {}) }
}
export const allowed = (ctx: Pick<Ctx, 'actor' | 'brand'>, values: Values): Values => (seesProfit(ctx) ? values : Object.fromEntries(Object.entries(values).filter(([k]) => !METRICS[k as MetricKey]?.profit)))

export function moneyDays(ctx: Ctx, period: Period, scope: Scope): Record<string, (number | null)[]> | null {
  if (scope.formats.length || scope.filtered) return null
  const rows = new Map(moneyByDay(ctx, period, scope.campaign?.id).map((r) => [r.day, allowed(ctx, r.values)]))
  if (!rows.size) return null
  const days = daysFrom(period.from, period.to)
  const known = MONEY_RATES.filter((k) => [...rows.values()].some((v) => v[k] !== undefined))
  return Object.fromEntries([...MONEY_KEYS, ...known].map((k) => [k, days.map((d) => rows.get(d)?.[k] ?? null)]))
}
/** The website's part of the money on each day, for formulas that mix sales with visits, orders or customers. */
export function websiteDays(ctx: Ctx, period: Period, scope: Scope): (Values | null)[] {
  return daysFrom(period.from, period.to).map((day) => (day > scope.today ? null : (moneyFor(ctx, { from: day, to: day }, scope, null).website ?? null)))
}
export const MONEY_RATES: MetricKey[] = ['cost_per_order', 'cac', 'roas', 'aov', 'margin']
/** Rates over money are worked out where the orders are, because sales hold every channel and orders only those of the website. */
export const rateOf = (key: MetricKey, values: Values): number | null => (values[key] !== undefined ? values[key]! : METRICS[key].sum === 'ratio' ? ratio(key, values) : null)

/** Website and money for a period as one set of values. */
export type BrandValues = { values: Values; website?: Values; complete: boolean; notes: Note[]; site: Record<string, (number | null)[]> }
export function brandValues(ctx: Ctx, period: Period, scope: Scope): BrandValues {
  const links = linksOf(ctx, scope)
  const site = siteOf(ctx, period, scope)
  const money = moneyFor(ctx, period, scope, links)
  const values: Values = { ...money.values }
  for (const key of SITE_KEYS) {
    const known = (site[key] ?? []).filter((v): v is number => v !== null)
    if (known.length) values[key] = known.reduce((s, v) => s + v, 0)
  }
  for (const key of MONEY_RATES) if (!METRICS[key].profit || seesProfit(ctx)) values[key] = rateOf(key, values)
  return { values, ...(money.website ? { website: money.website } : {}), complete: money.complete, notes: money.notes, site }
}

/**
 * A number of the website or of Executive with its change. A day that is still running is left out of the comparison, on both sides,
 * because half a day would always look like a drop.
 */
export function brandCells(ctx: Ctx, scope: Scope): { cells: Record<string, Cell>; now: BrandValues; before: BrandValues | null } {
  const now = brandValues(ctx, scope.period, scope)
  const before = scope.before ? brandValues(ctx, scope.before, scope) : null
  const running = scope.period.to === scope.today
  const shorter = (p: Period): Period | null => (lengthOf(p) > 1 ? { from: p.from, to: addDays(p.to, -1) } : null)
  const pair = !before
    ? null
    : !running
      ? { now: now.values, before: before.values, all: true }
      : shorter(scope.period) && shorter(scope.before!)
        ? { now: brandValues(ctx, shorter(scope.period)!, scope).values, before: brandValues(ctx, shorter(scope.before!)!, scope).values, all: false }
        : null
  const size = lengthOf(scope.period)
  const cells: Record<string, Cell> = {}
  for (const key of [...SITE_KEYS, ...MONEY_KEYS, 'cart_rate', 'order_rate', ...MONEY_RATES] as MetricKey[]) {
    if (METRICS[key].profit && !seesProfit(ctx)) continue
    const of = (values: Values) => rateOf(key, values)
    const value = of(now.values)
    const site = now.site[key]
    const days = site ? site.filter((v) => v !== null).length : value === null ? 0 : size
    // The website may have started to count in the middle of the period before.
    const begun = !site || !before || (before.site[key] ?? []).every((v) => v !== null)
    const [a, b] = pair ? [of(pair.now), of(pair.before)] : [null, null]
    cells[key] = { value, how: METRICS[key].sum === 'ratio' ? 'ratio' : 'sum', before: before ? of(before.values) : null, fair: a !== null && b !== null && begun ? { now: a, before: b, days: running ? size - 1 : size, all: pair!.all } : null, days, of: size, from: [], silent: [] }
  }
  return { cells, now, before }
}

const BRAND_KEYS = new Set<MetricKey>([...SITE_KEYS, ...MONEY_KEYS])
/** Numbers of the website or of Executive, also the ones that are worked out from them. */
export function belongsToBrand(key: MetricKey): boolean {
  const parts = METRICS[key].parts
  return BRAND_KEYS.has(key) || (!!parts && belongsToBrand(parts.bottom))
}
