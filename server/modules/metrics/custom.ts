import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { stampOf } from '../../core/actor.ts'
import { check, fail, Problem } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId } from '../../core/ids.ts'
import { FormulaError, formulaNotes, namesIn, needsProfit, parseFormula, runFormula, shownAs, type Node } from '../../../shared/formula.ts'
import { METRICS, type MetricKey, type Unit, type Values } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, SITE_KEYS, cutTo, emptyCell, isStreamKey, lengthOf, type Cell, type CustomMetric, type Period } from '../../../shared/analytics.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { Stamp } from '../../../shared/types.ts'
import { closedOn, gridFor, loadGrid, once, pairSums, together, typedIn, type Grid } from './grid.ts'
import { daysOf, pairFor, sourcesOf } from './known.ts'
import { MONEY_RATES, belongsToBrand, brandOver, readScope, seesProfit, withMoneyRates, type Ask, type BrandNumbers, type Scope } from './scope.ts'
import { spentOf } from '../../../shared/profit.ts'
import { livePair, streamValues, streamsOf, type OnAir } from './streams.ts'
import { cut } from '../../../shared/text.ts'
import { daysFrom } from '../../../shared/time.ts'

/** A formula that cannot be read is told in words, never as a code. */
export function readFormula(text: string): Node {
  try {
    return parseFormula(text)
  } catch (error) {
    if (error instanceof FormulaError) throw new Problem(400, error.message, error.vars, 'formula')
    throw error
  }
}

/**
 * The numbers that a formula needs, split by where they come from. Rates are taken apart, so that they are worked out from sums. Rates
 * over money arrive ready: only the profit part knows which orders belong to which sales. `view` gives the grid that it works on, and
 * `unit` is how the result is shown.
 */
export function valuesOf(formula: string, unit: Unit = 'number'): { platform: MetricKey[]; brand: MetricKey[]; live: MetricKey[]; view: (grid: Grid) => Grid; run: (values: Values) => number | null } {
  const node = readFormula(formula)
  const names = namesIn(node)
  const base = new Set<MetricKey>()
  const open = (key: MetricKey) => {
    const parts = METRICS[key].parts
    if (parts && !MONEY_RATES.includes(key)) [...parts.top, parts.bottom].forEach(open)
    else base.add(key)
  }
  names.forEach(open)
  const all = [...base]
  const rate = names.includes('ctr') && !names.includes('clicks')
  return { platform: all.filter((k) => !belongsToBrand(k) && !isStreamKey(k)), brand: all.filter(belongsToBrand), live: all.filter(isStreamKey), view: (grid) => (rate ? gridFor(grid, 'ctr') : grid), run: (values) => shownAs(unit, runFormula(node, withMoneyRates(values))) }
}
/** The same for a formula that was saved, or null when nobody can read it any more. */
export function readable(formula: string, unit?: Unit): ReturnType<typeof valuesOf> | null {
  try {
    return valuesOf(formula, unit)
  } catch {
    return null
  }
}

const COUNTED_HERE: MetricKey[] = [...SITE_KEYS, 'orders', 'new_customers', 'repeat_customers']
const EVERY_CHANNEL: MetricKey[] = ['net_sales', 'refunds', 'product_cost', 'packing', 'variable_costs', 'contribution']
/** Does it mix sales, which hold every channel, with visits, orders or customers, which only our own website can count? */
export const mixesChannels = (names: MetricKey[]) => names.some((k) => COUNTED_HERE.includes(k)) && names.some((k) => EVERY_CHANNEL.includes(k))
const MIXED = 'Visits, orders and customers are only known for our own website. So the sales in this formula are also only those of the website. Ad spend holds every channel.'

/** The values for a formula: the sales of the website alone when it is mixed with what only the website counts. */
export function ownPart(names: MetricKey[], given: Values, website: Values | undefined): Values {
  // Together they are known as soon as one kind of costs was assigned to a campaign, exactly as in its cost per order.
  const both = names.includes('ad_spend') && names.includes('campaign_costs') && spentOf(given) !== null
  const values = both ? { ...given, ad_spend: given.ad_spend ?? 0, campaign_costs: given.campaign_costs ?? 0 } : given
  if (!website || !mixesChannels(names)) return values
  const marketing = (values.ad_spend ?? 0) + (values.campaign_costs ?? 0)
  const own: Values = { ...values, ...Object.fromEntries(EVERY_CHANNEL.map((k) => [k, website[k] ?? null])) }
  // The website's own entries know no ad spend, so it is taken off here.
  if (website.contribution != null) own.contribution = website.contribution + (website.ad_spend ?? 0) + (website.campaign_costs ?? 0) - marketing
  return own
}

/** The numbers of the accounts for some days, each period read once. */
export type Grids = (days: Period) => Grid
export function gridsOf(ctx: Ctx, scope: Scope, keys: MetricKey[] = ACCOUNT_KEYS): Grids {
  const read = new Map<string, Grid>()
  return (days) => once(read, `${days.from} ${days.to}`, () => loadGrid(ctx, days, scope.accounts, keys, scope.choice, scope.cache))
}

export type Own = Pick<CustomMetric, 'formula' | 'unit'>
type Loaded = { scope: Scope; grid: Grids; brand: Pick<BrandNumbers, 'over'> }

/**
 * A formula for a period: every name is added up first, over the same accounts and days, and the formula runs once. When networks and our
 * website are in one formula, it stops on the last day for which the networks have answered: otherwise the visits of 28 days would be
 * divided by the views of 26. Numbers of lives come from the lives of the same days that know all of them, and together with numbers of
 * an account only accounts count that have both. `parts` are the numbers as they were used.
 */
export function workOut(ctx: Ctx, { formula, unit }: Own, { scope, grid: all, brand }: Loaded): { cell: Cell; parts: Values } {
  const cell = emptyCell('ratio')
  const names = readable(formula, unit)
  if (!names) return { cell, parts: {} }
  const grid = (days: Period) => names.view(all(days))
  const { period, before } = scope
  const { platform, live } = names
  const own = names.brand.length ? sourcesOf(names.brand) : null
  const size = lengthOf(period)
  cell.of = platform.length ? scope.accounts.length * size : live.length && !own ? 0 : size
  const ours = (days: Period): Values => {
    if (!own) return {}
    const all = brand.over(days)
    const part = ownPart(names.brand, all.values, all.website)
    return Object.fromEntries(names.brand.map((k) => [k, part[k] ?? null]))
  }
  const onAir = (days: Period, from: string[], whole = false) => (live.length ? streamValues(streamsOf(ctx, scope, days).filter((s) => from.includes(s.account)), live, whole) : NO_LIVES)

  let days = own ? daysOf(ctx, own, period) : period
  const everybody = scope.accounts.map((a) => a.id)
  const both = platform.length && live.length ? (days && onAir(days, everybody)?.from) ?? [] : everybody
  const accounts = scope.accounts.filter((a) => both.includes(a.id))
  if (days && own && platform.length) {
    const last = closedOn(grid(period), accounts, platform)
    days = cutTo(days, days.from, last ?? days.to)
  }
  const theirs = days && platform.length ? together(grid(days), accounts, platform) : { values: {} as Values, from: [] as string[], days: 0 }
  const used = platform.length ? theirs.from : everybody
  const lives = days && onAir(days, used)
  const parts = days ? { ...ours(days), ...theirs.values, ...lives?.values } : {}
  cell.from = platform.length ? used : (lives?.from ?? [])
  cell.silent = platform.length ? everybody.filter((id) => !used.includes(id)) : []
  if (lives?.lives) cell.lives = lives.lives
  if (!days || !lives || (platform.length && !used.length)) return { cell, parts }
  cell.value = names.run(parts)
  const typed = [...new Set([...(platform.length ? typedIn(grid(days), used, platform) : []), ...lives.typed])]
  if (typed.length) cell.typed = typed
  cell.days = platform.length ? theirs.days : cell.value === null || !cell.of ? 0 : lengthOf(days)

  const pair = before && (own ? pairFor(ctx, own, period, before, days) : live.length ? livePair(scope) : { now: period, before, all: true })
  if (!pair || cell.value === null) return { cell, parts }
  cell.before = names.run({ ...ours(before), ...(platform.length ? together(grid(before), accounts, platform).values : {}), ...onAir(before, used)?.values })
  const sums = platform.length ? pairSums(grid(pair.now), grid(pair.before), accounts, platform) : { now: {}, before: {}, days: lengthOf(pair.now), all: pair.all }
  // A live that lacks one of the numbers would look like a fall, so then nothing is said about a change.
  const [now, old] = [onAir(pair.now, used, true), onAir(pair.before, used, true)]
  const [a, b] = sums && now && old ? [names.run({ ...ours(pair.now), ...sums.now, ...now.values }), names.run({ ...ours(pair.before), ...sums.before, ...old.values })] : [null, null]
  if (a !== null && b !== null) cell.fair = { now: a, before: b, days: sums!.days, all: pair.all && sums!.all }
  return { cell, parts }
}
const NO_LIVES: OnAir = { values: {}, from: [], typed: [] }

/**
 * A formula with numbers of lives, day by day. Only a day with a live that knows all of them has a value. Each of these days is worked out
 * on its own, over the accounts of its own lives, so that it is the same in every period: another live on another day changes nothing.
 */
export function daysOnAir(ctx: Ctx, own: Own, scope: Scope, period: Period): (number | null)[] {
  const { live, platform } = valuesOf(own.formula)
  const aired = new Set(streamsOf(ctx, scope, period).filter((s) => live.every((k) => s.values[k] != null)).map((s) => s.day))
  return daysFrom(period.from, period.to).map((day) => {
    if (!aired.has(day)) return null
    const alone: Scope = { ...scope, period: { from: day, to: day }, before: null }
    return workOut(ctx, own, { scope: alone, grid: gridsOf(ctx, alone, platform), brand: { over: brandOver(ctx, alone) } }).cell.value
  })
}

const ownSales = (formula: string) => mixesChannels(valuesOf(formula).brand)
const notesOn = (node: Node, formula: string) => [...formulaNotes(node), ...(ownSales(formula) ? [MIXED] : [])]
const toCustom = (row: Row): CustomMetric => {
  let notes: string[] = []
  let profit = false
  let website = false
  try {
    const node = parseFormula(row.formula)
    notes = notesOn(node, row.formula)
    profit = needsProfit(node)
    website = ownSales(row.formula)
  } catch {
    notes = ['This formula cannot be read any more. Open it and write it again.']
  }
  return { id: row.id, name: row.name, formula: row.formula, unit: row.unit, good: row.good, note: row.note, archived: !!row.archived_at, profit, website, notes, by: json<Stamp | null>(row.created_by, null)?.name ?? '', updatedAt: row.updated_at, version: row.version }
}

/** The formulas of this brand. One that shows margins is only listed for people who may see them. */
export function listCustom(ctx: Ctx): CustomMetric[] {
  guard(ctx, 'view', 'read')
  return ctx.db.all('SELECT * FROM custom_metrics WHERE brand_id=? ORDER BY archived_at IS NOT NULL, created_at, id', ctx.brand).map(toCustom).filter((m) => !m.profit || seesProfit(ctx))
}
const one = (ctx: Ctx, id: string) => listCustom(ctx).find((m) => m.id === id) ?? fail(404, 'This number is not here any more.', {}, 'missing')

export type CustomInput = { name: string; formula: string; unit?: Unit; good?: 'up' | 'down' | ''; note?: string }

function clean(ctx: Ctx, input: CustomInput) {
  const name = input.name.normalize('NFC').replace(/\s+/g, ' ').trim()
  check(name.length >= 2 && [...name].length <= 60, 'Give it a name of 2 to 60 characters.')
  const node = readFormula(input.formula)
  check(!needsProfit(node) || seesProfit(ctx), 'This formula uses profit numbers, and you cannot see those for this brand.', 403)
  return { name, formula: input.formula.trim(), unit: input.unit ?? 'number', good: input.good ?? '', note: cut((input.note ?? '').trim(), 300) }
}
const free = (ctx: Ctx, name: string, id = '') => check(!ctx.db.get('SELECT 1 FROM custom_metrics WHERE brand_id=? AND name=? COLLATE NOCASE AND id<>? AND archived_at IS NULL', ctx.brand, name, id), 'There already is a number with this name.', 409)

export function addCustom(ctx: Ctx, input: CustomInput): CustomMetric {
  guard(ctx, 'create', 'metrics.write')
  const m = clean(ctx, input)
  free(ctx, m.name)
  check(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM custom_metrics WHERE brand_id=? AND archived_at IS NULL', ctx.brand)!.n < 40, 'There are already 40 own numbers. Put one in the archive first.', 409)
  const id = newId('cm')
  ctx.db.tx(() => {
    ctx.db.run('INSERT INTO custom_metrics (id, brand_id, name, formula, unit, good, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, ctx.brand, m.name, m.formula, m.unit, m.good, m.note, JSON.stringify(stampOf(ctx.actor)), ctx.now, ctx.now)
    audit(ctx, 'metric.added', { type: 'metric', id, name: m.name }, m.formula)
    touch(ctx, 'metrics')
  })
  return one(ctx, id)
}

export function changeCustom(ctx: Ctx, id: string, input: Partial<CustomInput> & { version: number; archived?: boolean }): CustomMetric {
  guard(ctx, 'create', 'metrics.write')
  const now = one(ctx, id)
  if (now.version !== input.version) throw new Problem(409, 'Somebody changed this number in the meantime. Look at it again first.', {}, 'stale')
  const m = clean(ctx, { name: input.name ?? now.name, formula: input.formula ?? now.formula, unit: input.unit ?? now.unit, good: input.good ?? now.good, note: input.note ?? now.note })
  const archived = input.archived ?? now.archived
  if (!archived) free(ctx, m.name, id)
  ctx.db.tx(() => {
    ctx.db.run('UPDATE custom_metrics SET name=?, formula=?, unit=?, good=?, note=?, archived_at=?, updated_at=?, version=version+1 WHERE id=? AND brand_id=?', m.name, m.formula, m.unit, m.good, m.note, archived ? (now.archived ? now.updatedAt : ctx.now) : null, ctx.now, id, ctx.brand)
    audit(ctx, archived !== now.archived ? (archived ? 'metric.archived' : 'metric.restored') : 'metric.changed', { type: 'metric', id, name: m.name }, m.formula === now.formula ? '' : m.formula)
    touch(ctx, 'metrics')
  })
  return one(ctx, id)
}

export type Tested = {
  period: Period
  value: number | null
  before: number | null
  fair: Cell['fair']
  /** Each number of the formula as it is used. */
  parts: { key: MetricKey; value: number | null }[]
  /** Networks that are in it, and the ones that lack a number. */
  from: string[]
  silent: { account: string; lacks: MetricKey[] }[]
  notes: string[]
  profit: boolean
}
/** Tries a formula on the real numbers of a period, before anybody saves it. */
export function testFormula(ctx: Ctx, input: Ask & { formula: string; unit?: Unit }): Tested {
  guard(ctx, 'view', 'read')
  const node = readFormula(input.formula)
  check(!needsProfit(node) || seesProfit(ctx), 'This formula uses profit numbers, and you cannot see those for this brand.', 403)
  const scope = readScope(ctx, input)
  const names = valuesOf(input.formula)
  const grid = gridsOf(ctx, scope)
  const { cell, parts } = workOut(ctx, { formula: input.formula, unit: input.unit ?? 'number' }, { scope, grid, brand: { over: brandOver(ctx, scope) } })
  const all = withMoneyRates(parts)
  const now = names.view(grid(scope.period))
  const lacks = (id: string) => [...names.platform, ...names.live].filter((k) => {
    if (isStreamKey(k)) return !streamsOf(ctx, scope).some((s) => s.account === id && s.values[k] != null)
    const line = now.lines.get(id)?.get(k)
    return METRICS[k].sum === 'never' ? !now.people.get(id)?.exact : !line || (line.sum === null && line.last === null)
  })
  return {
    period: scope.period,
    value: cell.value,
    before: cell.before,
    fair: cell.fair,
    parts: namesIn(node).map((key) => ({ key, value: all[key] ?? null })),
    from: cell.from,
    silent: cell.silent.map((id) => scope.accounts.find((a) => a.id === id)!).map((a) => ({ account: `${PLATFORMS[a.platform as Platform]?.name ?? a.platform} ${a.handle}`, lacks: lacks(a.id) })),
    notes: notesOn(node, input.formula),
    profit: needsProfit(node),
  }
}
