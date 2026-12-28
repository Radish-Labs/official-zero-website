import { guard, type Ctx } from '../../core/ctx.ts'
import { nameOfStamp } from '../../core/actor.ts'
import { check } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { METRICS, isMetric, ratio, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, COUNTING_CHANGES, DEFAULT_STRIP, SINGLE_KEYS, STREAM_KEYS, STRIP_MAX, isStreamKey, lengthOf, type Cell, type Note, type Period, type Report, type ReportAccount, type SeriesReport } from '../../../shared/analytics.ts'
import { daysFrom, type Day } from '../../../shared/time.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { Stamp } from '../../../shared/types.ts'
import { freshness } from '../profit/facade.ts'
import { PARTS, addsUpPosts, basics, cellOf, gridFor, loadGrid, type Grid } from './grid.ts'
import { accountsOf, belongsToBrand, brandCells, inPlay, linksOf, moneyDays, rateOf, readScope, seesProfit, siteOf, websiteDays, type AccountRow, type Ask, type BrandNumbers, type Scope } from './scope.ts'
import { gridsOf, listCustom, mixesChannels, ownPart, valuesOf, workOut, type Grids } from './custom.ts'
import { wayDays } from './known.ts'
import { countedSince, refusedOn } from './site.ts'
import { streamCell, streamDays, streamsOf } from './streams.ts'

export const PLATFORM_KEYS = [...ACCOUNT_KEYS, 'engagement', 'ctr', 'avg_watch_ms', 'completion'] as MetricKey[]
export const nameOf = (platform: string) => PLATFORMS[platform as Platform]?.name ?? platform

/** Every number for one part of the brand and one period. `grid` holds the days of its accounts, when somebody has already read them. */
export function totalsFor(ctx: Ctx, scope: Scope, grid: Grids = gridsOf(ctx, scope)) {
  const now = grid(scope.period)
  const old = scope.before && grid(scope.before)
  const totals: Record<string, Cell> = {}
  const list = inPlay(scope)
  for (const key of PLATFORM_KEYS) totals[key] = cellOf(key, now, old, list)
  const [lives, before] = [streamsOf(ctx, scope), scope.before && streamsOf(ctx, scope, scope.before)]
  for (const key of STREAM_KEYS) totals[key] = streamCell(key, scope, lives, before)
  const brand = brandCells(ctx, scope)
  Object.assign(totals, brand.cells)
  const custom = listCustom(ctx)
  for (const metric of custom) if (!metric.archived) totals[metric.id] = workOut(ctx, metric.formula, { scope, grid, brand }).cell
  return { totals, custom, now, old, brand }
}

/** Everything about a period at once: the strip of numbers, the table of accounts and the steps from a visit to a paid order. */
export function report(ctx: Ctx, ask: Ask): Report {
  guard(ctx, 'view', 'read')
  const scope = readScope(ctx, ask)
  const { period, before } = scope
  const { totals, custom, now, old, brand } = totalsFor(ctx, scope)
  const coverage = coverageOf(ctx, period, scope.all)
  const counts = postCounts(ctx, scope)
  const accounts = scope.all
    .map((a): ReportAccount => {
      const known = coverage.get(a.id)
      const chosen = scope.accounts.includes(a)
      return {
        id: a.id,
        platform: a.platform as Platform,
        handle: a.handle,
        place: a.place,
        archived: !!a.archived_at,
        provider: a.provider,
        connection: a.provider ? (a.linked ? a.state! : '') : '',
        known: known?.days ?? 0,
        of: lengthOf(period),
        newest: known?.newest ?? null,
        readAt: known?.readAt ?? null,
        sources: known?.sources ?? [],
        posts: chosen ? (counts.get(a.id) ?? 0) : null,
        cells: chosen ? Object.fromEntries(PLATFORM_KEYS.map((key) => [key, cellOf(key, now, old, [a])])) : {},
      }
    })
    .filter((a) => !a.archived || a.known > 0 || scope.accounts.some((c) => c.id === a.id && scope.filtered))
  const money = brand.over(period)
  const any = ctx.db.get("SELECT 1 FROM metric_points WHERE brand_id=? AND subject IN ('account','post') LIMIT 1", ctx.brand)
  return {
    period,
    before,
    days: lengthOf(period),
    today: scope.today,
    accounts,
    totals,
    custom,
    posts: [...counts.values()].reduce((s, n) => s + n, 0),
    basis: scope.choice ? 'posts' : 'accounts',
    chosen: { posts: scope.choice?.ids.size ?? null, links: linksOf(ctx, scope)?.length ?? null },
    notes: notesFor(ctx, scope, totals, accounts),
    strip: stripOf(ctx),
    readAt: Math.max(0, ...accounts.filter((a) => scope.accounts.some((c) => c.id === a.id)).map((a) => a.readAt ?? 0)) || null,
    money: { ...freshness(ctx), complete: money.complete, notes: money.notes },
    site: { counted: !!countedSince(ctx), steps: stepsOf(ctx, scope, brand) },
    options: optionsOf(ctx),
    empty: !accountsOf(ctx).some((a) => !a.archived_at) ? 'accounts' : !any && !countedSince(ctx) && !Object.values(money.values).some((v) => v != null) ? 'numbers' : null,
  }
}

/** From a visit to a paid order, see `wayDays`. */
function stepsOf(ctx: Ctx, scope: Scope, brand: BrandNumbers): Report['site']['steps'] {
  const days = wayDays(ctx, scope.period)
  const { values } = days ? brand.over(days) : { values: {} as Values }
  return { days, values: Object.fromEntries((['visits', 'carts', 'checkouts', 'orders', 'handoffs'] as const).map((k) => [k, values[k] ?? null])) }
}

/** Which days of the period each account has numbers for, and when it was last read. */
export function coverageOf(ctx: Pick<Ctx, 'db' | 'brand'>, period: Period, accounts: { id: string }[]) {
  const out = new Map<string, { days: number; newest: Day | null; readAt: number | null; sources: string[] }>()
  const days = new Map<string, Set<Day>>()
  const add = (id: string, day: Day) => {
    if (!days.has(id)) days.set(id, new Set())
    days.get(id)!.add(day)
  }
  const last = new Map<string, { newest: Day; readAt: number; sources: Set<string> }>()
  for (const row of ctx.db.all<{ account_id: string; source: string; newest: Day; read_at: number }>('SELECT account_id, source, max(day) AS newest, max(read_at) AS read_at FROM metric_coverage WHERE brand_id=? GROUP BY account_id, source', ctx.brand)) {
    const entry = last.get(row.account_id)
    // Typing a number is no reading: "Last read" stays the time at which the network or its file spoke.
    const readAt = row.source.startsWith('typed:') ? 0 : row.read_at
    if (!entry) last.set(row.account_id, { newest: row.newest, readAt, sources: new Set([row.source]) })
    else {
      if (row.newest > entry.newest) entry.newest = row.newest
      entry.readAt = Math.max(entry.readAt, readAt)
      entry.sources.add(row.source)
    }
  }
  for (const row of ctx.db.all<{ account_id: string; day: Day }>('SELECT DISTINCT account_id, day FROM metric_coverage WHERE brand_id=? AND day>=? AND day<=?', ctx.brand, period.from, period.to)) add(row.account_id, row.day)
  for (const { id } of accounts) {
    const found = last.get(id)
    // A visit that found nothing new has read the account too, as the list of accounts says.
    const visit = ctx.db.get<{ ended_at: number }>("SELECT ended_at FROM sync_runs WHERE scope=? AND brand_id=? AND state IN ('ok','part') AND source NOT IN ('file','typed') ORDER BY id DESC LIMIT 1", id, ctx.brand)
    out.set(id, { days: days.get(id)?.size ?? 0, newest: found?.newest ?? null, readAt: Math.max(found?.readAt ?? 0, visit?.ended_at ?? 0) || null, sources: [...(found?.sources ?? [])] })
  }
  return out
}

function postCounts(ctx: Ctx, scope: Scope): Map<string, number> {
  const only = scope.choice?.ids
  const out = new Map<string, number>()
  const [from, end] = [Date.parse(scope.period.from + 'T00:00:00+07:00'), Date.parse(scope.period.to + 'T00:00:00+07:00') + 86_400_000]
  for (const row of ctx.db.all<{ id: string; account_id: string }>("SELECT id, account_id FROM posts WHERE brand_id=? AND delivery='live' AND deleted_at IS NULL AND live_at>=? AND live_at<?", ctx.brand, from, end))
    if ((!only || only.has(row.id)) && scope.accounts.some((a) => a.id === row.account_id)) out.set(row.account_id, (out.get(row.account_id) ?? 0) + 1)
  return out
}

/** What a careful reader should know about these numbers. The most important one comes first. */
function notesFor(ctx: Ctx, scope: Scope, totals: Record<string, Cell>, accounts: ReportAccount[]): Note[] {
  const notes: Note[] = typedNote(ctx, scope)
  const inUse = accounts.filter((a) => scope.accounts.some((c) => c.id === a.id))
  const talking = inUse.filter((a) => a.known > 0)
  const quiet = inUse.filter((a) => !a.known && !a.archived)
  if (quiet.length && talking.length) notes.push({ level: 'amber', sources: true, text: quiet.length === 1 ? '{names} has no numbers for this period, so it is missing in every total.' : '{names} have no numbers for this period, so they are missing in every total.', vars: { names: quiet.map((a) => `${nameOf(a.platform)} ${a.handle}`).join(', ') } })
  const refused = refusedOn(ctx, scope.period)
  if (refused) notes.push({ level: 'amber', text: 'Not counted: {n} visits and clicks on our website, because too many came from one address or on one day.', vars: { n: refused } })
  if (scope.choice) notes.push({ text: 'You chose a format or a campaign, so these numbers only count those posts and not the whole account.' })
  if (talking.length > 1) {
    notes.push({ text: 'The same person can follow you on several networks. That is why reach is never added up: you see the highest single number.' })
    if (totals.views?.from.length > 1) notes.push({ text: 'Each network counts views in its own way. The sum is good for seeing a trend, not for comparing networks.' })
  }
  for (const change of changesIn(scope)) notes.push({ text: change.text })
  return notes
}
/** What somebody typed for these days. Every number that uses it says so next to it; this says for which accounts, and who. */
type Typed = { account_id: string; subject: string; subject_id: string; metric: string; day: Day; by: Stamp }
function typedPoints(ctx: Pick<Ctx, 'db' | 'brand'>, scope: Scope): Typed[] {
  return ctx.db
    .all<Typed & { by: string }>(
      `SELECT p.account_id, p.subject, p.subject_id, p.metric, p.day, json_extract(r.counts, '$.by') AS by FROM metric_points p JOIN sync_runs r ON r.id=p.run
       WHERE r.source='typed' AND p.brand_id=? AND p.day>=? AND p.day<=? ORDER BY p.day`,
      ctx.brand, scope.period.from, scope.period.to,
    )
    .filter((p) => (scope.choice ? p.subject === 'post' && scope.choice.ids.has(p.subject_id) : scope.accounts.some((a) => a.id === p.account_id)))
    .filter((p) => p.subject !== 'account' || !addsUpPosts(ctx, p.account_id, p.metric))
    .map((p) => ({ ...p, by: json<Stamp>(p.by, { type: 'system', id: '', name: '' }) }))
}
const namesOf = (points: Typed[]) => [...new Set(points.map((p) => nameOfStamp(p.by)))].join(', ')
export function typedNote(ctx: Pick<Ctx, 'db' | 'brand'>, scope: Scope): Note[] {
  const points = typedPoints(ctx, scope)
  if (!points.length) return []
  const accounts = scope.all.filter((a) => points.some((p) => p.account_id === a.id)).map((a) => `${nameOf(a.platform)} ${a.handle}`)
  return [{ sources: true, text: '{accounts}: some of these numbers were typed in by {names}. No network reported them.', vars: { accounts: accounts.join(', '), names: namesOf(points) } }]
}

const changesIn = (scope: Scope) =>
  COUNTING_CHANGES.filter((c) => scope.accounts.some((a) => a.platform === c.platform) && c.day > (scope.before?.from ?? scope.period.from) && c.day <= scope.period.to)

export function optionsOf(ctx: Pick<Ctx, 'db' | 'brand'>): Report['options'] {
  return {
    formats: ctx.db.all<{ format: string }>("SELECT DISTINCT format FROM posts WHERE brand_id=? AND delivery='live' AND deleted_at IS NULL ORDER BY format", ctx.brand).map((r) => r.format),
    // A campaign in the archive keeps its numbers, so it can still be chosen. It stands at the end.
    campaigns: ctx.db
      .all<Row>("SELECT id, code, name, archived_at FROM campaigns WHERE brand_id=? AND status<>'draft' ORDER BY archived_at IS NOT NULL, coalesce(starts_on, '') DESC, seq DESC", ctx.brand)
      .map((c) => ({ id: c.id, code: c.code, name: c.name, archived: !!c.archived_at })),
  }
}

/* ---- The numbers that somebody wants to see on top ---- */

const stripName = (ctx: Ctx) => 'strip:' + (ctx.actor.type === 'agent' ? ctx.actor.userId : ctx.actor.id)
function stripOf(ctx: Ctx): string[] {
  const saved = json<string[] | null>(ctx.db.get<{ value: string }>('SELECT value FROM settings WHERE brand_id=? AND name=?', ctx.brand, stripName(ctx))?.value, null)
  const known = new Set(listCustom(ctx).filter((m) => !m.archived).map((m) => m.id))
  const keep = (saved ?? DEFAULT_STRIP).filter((k) => known.has(k) || (isMetric(k) && !SINGLE_KEYS.includes(k) && (!METRICS[k].profit || seesProfit(ctx))))
  return keep.length ? keep : DEFAULT_STRIP
}
export function saveStrip(ctx: Ctx, keys: string[]): { strip: string[] } {
  guard(ctx, 'view', 'read')
  const clean = [...new Set(keys)]
  check(clean.length >= 1, 'Choose at least one number.')
  check(clean.length <= STRIP_MAX, 'Choose {n} numbers at most.', 400, { n: STRIP_MAX })
  const custom = new Set(listCustom(ctx).map((m) => m.id))
  check(clean.every((k) => isMetric(k) || custom.has(k)), 'This number does not exist any more.')
  check(!clean.some((k) => (SINGLE_KEYS as string[]).includes(k)), 'Only a single post has this number. It cannot be shown for a period.')
  ctx.db.run('INSERT INTO settings (brand_id, name, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', ctx.brand, stripName(ctx), JSON.stringify(clean), ctx.now)
  return { strip: stripOf(ctx) }
}

/* ---- One number over time ---- */

/** One value per day for one number: each account, all together, and the period before. */
export function series(ctx: Ctx, ask: Ask, metric: string): SeriesReport {
  guard(ctx, 'view', 'read')
  const scope = readScope(ctx, ask)
  const { period, before } = scope
  const custom = listCustom(ctx).find((m) => m.id === metric)
  check(custom || isMetric(metric), 'This number does not exist any more.', 404)
  if (!custom && METRICS[metric as MetricKey].profit) guard(ctx, 'profit', 'profit.read')
  const days = daysFrom(period.from, period.to)
  const out: SeriesReport = { metric, unit: custom ? custom.unit : METRICS[metric as MetricKey].unit, days, accounts: [], together: null, before: null, missing: {}, marks: [] }

  if (custom || belongsToBrand(metric as MetricKey)) {
    const values = brandSeries(ctx, scope, period, metric, custom?.formula)
    // The website and Executive count today as well, so only today is open.
    out.together = { account: null, values, openFrom: period.to === scope.today && values.at(-1) != null ? days.length - 1 : null }
    if (before) out.before = { days: daysFrom(before.from, before.to), values: brandSeries(ctx, scope, before, metric, custom?.formula) }
    return out
  }
  const key = metric as MetricKey
  if (isStreamKey(key)) return { ...out, ...streamSeries(ctx, scope, key, days) }
  const now = gridFor(loadGrid(ctx, period, scope.accounts, basics(key), scope.choice), key)
  for (const a of scope.accounts) {
    const values = dayValues(now, [a], key)
    if (!values.some((v) => v !== null)) continue
    const stay = openOf(now, a, key)
    const closed = values.findLastIndex((v, i) => v !== null && !stay[i])
    out.accounts.push({ account: a.id, values, openFrom: closed + 1 < days.length && values.slice(closed + 1).some((v) => v !== null) ? closed + 1 : null })
  }
  if (METRICS[key].sum !== 'never') {
    const joined = joinDays(now, scope.accounts, key)
    out.together = { account: null, values: joined.values, openFrom: joined.openFrom }
    out.missing = joined.missing
  }
  if (before) {
    const old = gridFor(loadGrid(ctx, before, scope.accounts, basics(key), scope.choice), key)
    const alone = out.accounts.length === 1 ? scope.accounts.filter((a) => a.id === out.accounts[0].account) : null
    if (METRICS[key].sum !== 'never') out.before = { days: old.days, values: joinDays(old, scope.accounts.filter((a) => out.accounts.some((o) => o.account === a.id)), key).values }
    else if (alone) out.before = { days: old.days, values: dayValues(old, alone, key) }
    // A line that never leaves zero tells nothing and only covers the axis.
    if (out.before && !out.before.values.some(Boolean)) out.before = null
  }
  out.marks = COUNTING_CHANGES.filter((c) => c.metrics.includes(key) && c.day >= period.from && c.day <= period.to && scope.accounts.some((a) => a.platform === c.platform)).map((c) => ({ day: c.day, platform: c.platform, text: c.text }))
  const kinds = basics(key).flatMap((k) => (k === 'interactions' ? [k, ...PARTS] : k === 'growth' ? [k, 'follows', 'unfollows', 'followers'] : [k])) as string[]
  const typed = typedPoints(ctx, scope).filter((p) => kinds.includes(p.metric) && now.lines.get(p.account_id)?.get(basics(key).at(-1)!)?.typed)
  for (const a of scope.accounts) {
    const mine = typed.filter((p) => p.account_id === a.id)
    if (mine.length) out.marks.push({ day: mine[0].day, ...(mine.at(-1)!.day === mine[0].day ? {} : { to: mine.at(-1)!.day }), platform: a.platform as Platform, text: '{account}: typed in by {names}.', vars: { account: `${nameOf(a.platform)} ${a.handle}`, names: namesOf(mine) } })
  }
  return out
}

/** The lives of each day. Viewers of two accounts are two different things, so those have one line for each account and none together. */
function streamSeries(ctx: Ctx, scope: Scope, key: MetricKey, days: Day[]): Pick<SeriesReport, 'accounts' | 'together' | 'before' | 'missing'> {
  const { period, before } = scope
  const openFrom = (values: (number | null)[]) => (period.to === scope.today && values.at(-1) != null ? days.length - 1 : null)
  const line = (account: string | null): SeriesReport['accounts'][number] => {
    const { values } = streamDays(ctx, scope, period, key, account ?? undefined)
    return { account, values, openFrom: openFrom(values) }
  }
  const adds = METRICS[key].sum === 'add'
  const accounts = scope.accounts.filter((a) => streamsOf(ctx, scope).some((s) => s.account === a.id && s.values[key] != null)).map((a) => line(a.id))
  const old = before && (adds || accounts.length === 1) ? streamDays(ctx, scope, before, key, adds ? undefined : accounts[0].account!).values : null
  const { missing } = streamDays(ctx, scope, period, key)
  return {
    accounts,
    together: adds && accounts.length ? line(null) : null,
    before: old?.some(Boolean) ? { days: daysFrom(before!.from, before!.to), values: old } : null,
    missing: Object.fromEntries(Object.entries(missing).map(([day, names]) => [day, names.map(nameOf)])),
  }
}

const openOf = (grid: Grid, a: AccountRow, key: MetricKey): boolean[] => grid.lines.get(a.id)?.get(basics(key).at(-1)!)?.open ?? grid.days.map(() => false)

/** One value per day for a few accounts. A day on which one of them is missing has no value. */
function dayValues(grid: Grid, accounts: { id: string }[], key: MetricKey): (number | null)[] {
  const parts = basics(key)
  return grid.days.map((_, i) => {
    const values: Values = {}
    for (const part of parts) {
      let sum: number | null = null
      for (const { id } of accounts) {
        const v = grid.lines.get(id)?.get(part)?.values[i]
        if (v == null) return null
        sum = (sum ?? 0) + v
      }
      values[part] = sum
    }
    return METRICS[key].parts ? ratio(key, values) : (values[key] ?? null)
  })
}

/**
 * All accounts in one line. A gap in the middle stays a gap, because a sum without one account would look like a drop. The newest
 * days, on which some networks are always late, are shown as not complete. An account with less than half of the days stays out.
 */
export function joinDays(grid: Grid, accounts: AccountRow[], key: MetricKey): { values: (number | null)[]; openFrom: number | null; missing: Record<Day, string[]>; left: string[] } {
  const size = grid.days.length
  // A rate of 0 out of 0 has no value although everything is known, so days are judged by the numbers behind the rate.
  const lines = accounts
    .map((a) => ({ a, known: grid.days.map((_, i) => basics(key).every((k) => grid.lines.get(a.id)?.get(k)?.values[i] != null)), values: dayValues(grid, [a], key), open: openOf(grid, a, key) }))
    .filter((l) => l.known.some(Boolean))
  const enough = lines.filter((l) => l.known.filter(Boolean).length * 2 >= Math.min(size, 28))
  const used = enough.length ? enough : lines
  const left = lines.filter((l) => !used.includes(l)).map((l) => nameOf(l.a.platform))
  const missing: Record<Day, string[]> = {}
  if (!used.length) return { values: Array(size).fill(null), openFrom: null, missing, left }
  let closed = -1
  for (let i = 0; i < size; i++) if (used.every((l) => l.known[i] && !l.open[i])) closed = i
  const parts = METRICS[key].parts
  const values = grid.days.map((day, i) => {
    const here = used.filter((l) => l.known[i])
    if (here.length < used.length || left.length) missing[day] = [...used.filter((l) => !l.known[i]).map((l) => nameOf(l.a.platform)), ...left]
    if (!missing[day]?.length) delete missing[day]
    if (!here.length || (here.length < used.length && i <= closed)) return null
    return parts ? dayValues(grid, here.map((l) => l.a), key)[i] : here.reduce((s, l) => s + l.values[i]!, 0)
  })
  const openFrom = closed + 1 < size && values.slice(closed + 1).some((v) => v !== null) ? closed + 1 : null
  return { values, openFrom, missing, left }
}

/** Numbers of the website, of Executive and own formulas, day by day. */
function brandSeries(ctx: Ctx, scope: Scope, period: Period, metric: string, formula?: string): (number | null)[] {
  const days = daysFrom(period.from, period.to)
  const site = siteOf(ctx, period, scope)
  const money = moneyDays(ctx, period, scope) ?? {}
  const brandAt = (i: number): Values => Object.fromEntries([...Object.entries(site), ...Object.entries(money)].map(([k, list]) => [k, list[i]]))
  if (formula) {
    const names = valuesOf(formula)
    const website = mixesChannels(names.brand) && !scope.formats.length && !linksOf(ctx, scope) ? websiteDays(ctx, period, scope) : null
    const grid = names.platform.length ? names.view(loadGrid(ctx, period, scope.accounts, names.platform, scope.choice)) : null
    // Together with numbers of lives only accounts count that have both.
    const onAir = new Set(streamsOf(ctx, scope, period).map((s) => s.account))
    const used = grid ? scope.accounts.filter((a) => names.platform.every((k) => grid.lines.get(a.id)?.get(k)) && (!names.live.length || onAir.has(a.id))) : []
    const lives = names.live.map((key) => [key, streamDays(ctx, grid ? { ...scope, accounts: used } : scope, period, key).values] as const)
    return days.map((_, i) => {
      const values = ownPart(names.brand, brandAt(i), website?.[i] ?? undefined)
      for (const key of names.platform) {
        const parts = used.map((a) => grid!.lines.get(a.id)!.get(key)!.values[i])
        values[key] = METRICS[key].sum === 'never' && used.length !== 1 ? null : parts.length && parts.every((v) => v !== null) ? parts.reduce<number>((s, v) => s + v!, 0) : null
      }
      for (const [key, list] of lives) values[key] = list[i]
      return names.run(values)
    })
  }
  return days.map((_, i) => rateOf(metric as MetricKey, brandAt(i)))
}

