import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { stampOf } from '../../core/actor.ts'
import { check, fail, Problem } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { newId } from '../../core/ids.ts'
import { FormulaError, formulaNotes, namesIn, needsProfit, parseFormula, runFormula, type Node } from '../../../shared/formula.ts'
import { METRICS, withRatios, type MetricKey, type Unit, type Values } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, SITE_KEYS, cutTo, emptyCell, lengthOf, type Cell, type CustomMetric, type Period } from '../../../shared/analytics.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { Stamp } from '../../../shared/types.ts'
import { closedOn, loadGrid, once, pairSums, together, typedIn, type Grid } from './grid.ts'
import { daysOf, pairFor, sourcesOf } from './known.ts'
import { MONEY_RATES, belongsToBrand, brandCells, readScope, seesProfit, type Ask, type BrandNumbers, type Scope } from './scope.ts'
import { cut } from '../../../shared/text.ts'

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
 * over money arrive ready: only the profit part knows which orders belong to which sales.
 */
export function valuesOf(formula: string): { platform: MetricKey[]; brand: MetricKey[]; run: (values: Values) => number | null } {
  const node = readFormula(formula)
  const base = new Set<MetricKey>()
  const open = (key: MetricKey) => {
    const parts = METRICS[key].parts
    if (parts && !MONEY_RATES.includes(key)) [...parts.top, parts.bottom].forEach(open)
    else base.add(key)
  }
  namesIn(node).forEach(open)
  const all = [...base]
  return { platform: all.filter((k) => !belongsToBrand(k)), brand: all.filter(belongsToBrand), run: (values) => runFormula(node, complete(values)) }
}

const COUNTED_HERE: MetricKey[] = [...SITE_KEYS, 'orders', 'new_customers', 'repeat_customers']
const EVERY_CHANNEL: MetricKey[] = ['net_sales', 'refunds', 'product_cost', 'packing', 'variable_costs', 'contribution']
/** Does it mix sales, which hold every channel, with visits, orders or customers, which only our own website can count? */
export const mixesChannels = (names: MetricKey[]) => names.some((k) => COUNTED_HERE.includes(k)) && names.some((k) => EVERY_CHANNEL.includes(k))
const MIXED = 'Visits, orders and customers are only known for our own website. So the sales in this formula are also only those of the website. Ad spend holds every channel.'

/** The values for a formula: the sales of the website alone when it is mixed with what only the website counts. */
export function ownPart(names: MetricKey[], values: Values, website: Values | undefined): Values {
  if (!website || !mixesChannels(names)) return values
  const marketing = (values.ad_spend ?? 0) + (values.campaign_costs ?? 0)
  const own: Values = { ...values, ...Object.fromEntries(EVERY_CHANNEL.map((k) => [k, website[k] ?? null])) }
  // The website's own entries know no ad spend, so it is taken off here.
  if (website.contribution != null) own.contribution = website.contribution + (website.ad_spend ?? 0) + (website.campaign_costs ?? 0) - marketing
  return own
}

const complete = (values: Values): Values => ({ ...withRatios(values), ...Object.fromEntries(MONEY_RATES.filter((k) => values[k] !== undefined).map((k) => [k, values[k]])) })

/** The numbers of the accounts for some days, each period read once. */
export type Grids = (days: Period) => Grid
export function gridsOf(ctx: Ctx, scope: Scope): Grids {
  const read = new Map<string, Grid>()
  return (days) => once(read, `${days.from} ${days.to}`, () => loadGrid(ctx, days, scope.accounts, ACCOUNT_KEYS, scope.choice, scope.cache))
}

type Loaded = { scope: Scope; grid: Grids; brand: BrandNumbers }

/**
 * A formula for a period: every name is added up first, over the same accounts and days, and the formula runs once. When networks and our
 * website are in one formula, it stops on the last day for which the networks have answered: otherwise the visits of 28 days would be
 * divided by the views of 26. `parts` are the numbers as they were used.
 */
export function workOut(ctx: Ctx, formula: string, { scope, grid, brand }: Loaded): { cell: Cell; parts: Values } {
  const cell = emptyCell('ratio')
  let names: ReturnType<typeof valuesOf>
  try {
    names = valuesOf(formula)
  } catch {
    return { cell, parts: {} }
  }
  const { period, before, accounts } = scope
  const { platform } = names
  const own = names.brand.length ? sourcesOf(names.brand) : null
  const size = lengthOf(period)
  cell.of = platform.length ? accounts.length * size : size
  const ours = (days: Period): Values => {
    if (!own) return {}
    const all = brand.over(days)
    const part = ownPart(names.brand, all.values, all.website)
    return Object.fromEntries(names.brand.map((k) => [k, part[k] ?? null]))
  }

  let days = own ? daysOf(ctx, own, period) : period
  if (days && own && platform.length) {
    const last = closedOn(grid(period), accounts, platform)
    days = cutTo(days, days.from, last ?? days.to)
  }
  const theirs = days && platform.length ? together(grid(days), accounts, platform) : { values: {} as Values, from: [] as string[], days: 0 }
  const parts = days ? { ...ours(days), ...theirs.values } : {}
  cell.from = theirs.from
  cell.silent = platform.length ? accounts.filter((a) => !theirs.from.includes(a.id)).map((a) => a.id) : []
  if (!days || (platform.length && !theirs.from.length)) return { cell, parts }
  cell.value = names.run(parts)
  const typed = platform.length ? typedIn(grid(days), theirs.from, platform) : []
  if (typed.length) cell.typed = typed
  cell.days = platform.length ? theirs.days : cell.value === null ? 0 : lengthOf(days)

  const pair = before && (own ? pairFor(ctx, own, period, before, days) : { now: period, before, all: true })
  if (!pair || cell.value === null) return { cell, parts }
  cell.before = names.run({ ...ours(before), ...(platform.length ? together(grid(before), accounts, platform).values : {}) })
  const sums = platform.length ? pairSums(grid(pair.now), grid(pair.before), accounts, platform) : { now: {}, before: {}, days: lengthOf(pair.now), all: pair.all }
  const [a, b] = sums ? [names.run({ ...ours(pair.now), ...sums.now }), names.run({ ...ours(pair.before), ...sums.before })] : [null, null]
  if (a !== null && b !== null) cell.fair = { now: a, before: b, days: sums!.days, all: pair.all && sums!.all }
  return { cell, parts }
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
export function testFormula(ctx: Ctx, input: Ask & { formula: string }): Tested {
  guard(ctx, 'view', 'read')
  const node = readFormula(input.formula)
  check(!needsProfit(node) || seesProfit(ctx), 'This formula uses profit numbers, and you cannot see those for this brand.', 403)
  const scope = readScope(ctx, input)
  const names = valuesOf(input.formula)
  const grid = gridsOf(ctx, scope)
  const { cell, parts } = workOut(ctx, input.formula, { scope, grid, brand: brandCells(ctx, scope) })
  const all = complete(parts)
  const now = grid(scope.period)
  const lacks = (id: string) => names.platform.filter((k) => {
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
