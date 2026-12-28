import { audit, guard, type Ctx } from '../../core/ctx.ts'
import { nameOfStamp } from '../../core/actor.ts'
import { METRICS, isMetric, type MetricKey, type Unit } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, GROUPS, LIVE_KEYS, MONEY_KEYS, POST_KEYS, POST_RATES, SITE_KEYS, isProfitKey, type Cell, type ContentRow, type LiveRow, type Report } from '../../../shared/analytics.ts'
import { toCsv, type CellValue } from '../../../shared/csv.ts'
import { clockOf, dayOf, daysFrom, type Lang } from '../../../shared/time.ts'
import { BRANDS } from '../../../shared/brands.ts'
import { ADDING, addingOf } from './question.ts'
import { content, formatName, lives } from './content.ts'
import { basics, loadGrid } from './grid.ts'
import { inPlay, moneyDays, readScope, seesProfit, siteOf, type Ask } from './scope.ts'
import { nameOf, report } from './service.ts'
import { word } from './words.ts'

export const EXPORTS = ['overview', 'days', 'posts', 'lives'] as const
export type ExportWhat = (typeof EXPORTS)[number]

/** Numbers in a unit that a spreadsheet understands, and the name of that unit for the heading. */
const unitOf = (unit: Unit, key: string) => (unit === 'percent' ? '%' : unit === 'idr' ? 'Rp' : unit === 'times' ? '×' : unit === 'ms' ? (key === 'live_minutes' ? 'minutes' : key === 'watch_ms' ? 'hours' : 'seconds') : '')
function plain(value: number | null | undefined, unit: Unit, key: string): number | null {
  if (value == null) return null
  const n = unit === 'percent' ? value * 100 : unit === 'ms' ? value / (key === 'live_minutes' ? 60_000 : key === 'watch_ms' ? 3_600_000 : 1000) : value
  // A small rate keeps two digits that say something, as on the screen. Rounded, 0,0064 would be 0,01.
  return Math.abs(n) < 1 ? Number(n.toPrecision(2)) : unit === 'idr' ? Math.round(n) : Math.round(n * 100) / 100
}

/**
 * What is on the screen as a file for Excel: first what it is about, then the table, then the days behind it and what each word
 * means. A number that nobody reported is an empty cell.
 */
export function exportCsv(ctx: Ctx, ask: Ask, what: ExportWhat, lang: Lang): { name: string; csv: string } {
  guard(ctx, 'view', 'read')
  const w = (text: string, vars?: Record<string, string | number>) => word(text, lang, vars)
  const scope = readScope(ctx, ask)
  const shown = report(ctx, ask)
  const head = (key: MetricKey) => {
    const unit = unitOf(METRICS[key].unit, key)
    return w(METRICS[key].label) + (unit ? ` (${w(unit)})` : '')
  }
  const val = (key: MetricKey, v: number | null | undefined) => plain(v, METRICS[key].unit, key)
  const who = (id: string) => {
    const a = scope.all.find((x) => x.id === id)
    return a ? `${nameOf(a.platform)} ${a.handle}` : ''
  }
  const title = { overview: 'Overview', days: 'Day by day', posts: 'Posts', lives: 'Live streams' }[what]
  const top: CellValue[][] = [
    [`${BRANDS[ctx.brand].name}: ${w(title)}`],
    [w('Period'), scope.period.from, scope.period.to],
    ...(shown.before && what === 'overview' ? [[w('Compared with'), shown.before.from, shown.before.to]] : []),
    [w('Accounts'), scope.filtered ? scope.accounts.map((a) => who(a.id)).join(', ') : w('All accounts')],
    ...(scope.formats.length ? [[w('Format'), scope.formats.map((f) => w(formatName('instagram', f))).join(', ')]] : []),
    ...(scope.campaign ? [[w('Campaign'), scope.campaign.code ? `${scope.campaign.code} ${scope.campaign.name}` : w(scope.campaign.name)]] : []),
    [w('Exported'), `${dayOf(ctx.now)} ${clockOf(ctx.now)}`, ctx.actor.name],
  ]
  /** Posts and lives have a column that names the typed numbers and who gave them, when there are any. */
  const typedColumn = (rows: Pick<ContentRow | LiveRow, 'typed'>[]) => {
    const some = rows.some((r) => Object.keys(r.typed).length)
    const say = (r: (typeof rows)[number]) => {
      const names = [...new Set(Object.values(r.typed).map((by) => nameOfStamp(by!)))]
      return names.map((name) => `${name}: ${Object.entries(r.typed).filter(([, by]) => nameOfStamp(by!) === name).map(([key]) => w(METRICS[key as MetricKey].label)).join(', ')}`).join('; ')
    }
    return { head: some ? [w('Typed in, not reported')] : [], of: (r: (typeof rows)[number]) => (some ? [say(r)] : []) }
  }
  const list = inPlay(scope)
  const used = new Set<MetricKey>()
  const table: CellValue[][] = []

  if (what === 'overview') {
    table.push([w('Number'), w('Unit'), w('Value'), w('Period before'), w('Change in %'), w('Days with numbers'), w('Possible days'), w('Not included'), w('How it is counted')])
    const line = (key: string, label: string, unit: Unit, cell: Cell | undefined, careful: string[] = []) => {
      if (!cell) return
      const missing = list.filter((a) => cell.value !== null && cell.of > 0 && !cell.from.includes(a.id) && cell.from.length + cell.silent.length > 0)
      const how = cell.how === 'period' ? 'People counted by the network for the whole period: {account}' : cell.how === 'best' && cell.best ? (cell.best.days ? 'At least this many: counted by the network in {n} days until {day}, {account}' : cell.lives ? 'At least this many: the best single live, {day}, {account}' : 'At least this many: the best single day, {day}, {account}') : cell.how === 'top' ? 'The highest live of the period: {day}, {account}' : isMetric(key) ? addingOf(key) : ADDING.ratio
      const change = cell.fair && cell.fair.before ? Math.round(((cell.fair.now - cell.fair.before) / Math.abs(cell.fair.before)) * 1000) / 10 : null
      const said = [cell.value === null ? w(cell.unassigned ? 'What a campaign costs is unknown until somebody assigns a cost to it in Executive.' : 'Nobody reported this.') : w(how, cell.best ? { account: who(cell.best.account), day: cell.best.day, n: cell.best.days ?? 1 } : undefined), ...(cell.lives?.all ? [w('{n} of {of} lives have this number.', { n: cell.lives.known, of: cell.lives.all })] : []), ...(cell.typed ? [w('Partly typed in: {names}.', { names: cell.typed.map(who).join(', ') })] : []), ...careful.map((text) => w(text))]
      table.push([label, w(unitOf(unit, key)), plain(cell.value, unit, key), plain(cell.before, unit, key), change, cell.of ? cell.days : null, cell.of || null, missing.map((a) => who(a.id)).join(', '), said.join(' ')])
    }
    for (const group of GROUPS) for (const key of group.keys) if (shown.totals[key]) used.add(key), line(key, w(METRICS[key].label), METRICS[key].unit, shown.totals[key])
    for (const m of shown.custom) line(m.id, m.name, m.unit, shown.totals[m.id], m.notes)
    const keys = ACCOUNT_KEYS.filter((k) => shown.accounts.some((a) => a.cells[k]?.value != null))
    table.push([], [w('Account'), w('Network'), w('Posts'), ...keys.map(head)])
    for (const a of shown.accounts) if (Object.keys(a.cells).length) table.push([a.handle, nameOf(a.platform), a.posts, ...keys.map((k) => val(k, a.cells[k]?.value))])
  } else if (what === 'days') {
    const grid = loadGrid(ctx, scope.period, scope.accounts, ACCOUNT_KEYS, scope.choice)
    const keys = ACCOUNT_KEYS.filter((k) => list.some((a) => grid.lines.get(a.id)?.get(k)?.values.some((v) => v !== null)))
    keys.forEach((k) => used.add(k))
    table.push([w('Day'), w('Account'), w('Network'), w('Complete'), ...keys.map(head)])
    grid.days.forEach((day, i) => {
      for (const a of list) {
        const lines = grid.lines.get(a.id)
        const row = keys.map((k) => val(k, lines?.get(k)?.values[i]))
        const open = [...(lines?.values() ?? [])].some((l) => l.open[i])
        table.push([day, a.handle, nameOf(a.platform), row.every((v) => v === null) ? w('no numbers') : w(open ? 'not yet' : 'yes'), ...row])
      }
    })
    const site = siteOf(ctx, scope.period, scope)
    const money = moneyDays(ctx, scope.period, scope) ?? {}
    const brand = [...SITE_KEYS, ...MONEY_KEYS].filter((k) => (site[k] ?? money[k])?.some((v) => v !== null) && (seesProfit(ctx) || !isProfitKey(k)))
    if (brand.length) {
      brand.forEach((k) => used.add(k))
      table.push([], [w('Day'), ...brand.map(head)])
      daysFrom(scope.period.from, scope.period.to).forEach((day, i) => table.push([day, ...brand.map((k) => val(k, (site[k] ?? money[k])[i]))]))
    }
  } else if (what === 'posts') {
    const { rows } = content(ctx, { ...ask, sort: 'live', limit: Infinity })
    const keys = [...POST_KEYS, ...POST_RATES].filter((k) => rows.some((r) => r.values[k] != null))
    keys.forEach((k) => (used.add(k), basics(k).forEach((b) => used.add(b))))
    const typed = typedColumn(rows)
    table.push([w('Post'), w('Account'), w('Network'), w('Format'), w('Live since'), w('Time'), w('Campaign'), w('Length') + ` (${w('seconds')})`, ...keys.map(head), w('Compared with the usual post') + ' (×)', w('Posts in this comparison'), w('Link'), ...typed.head])
    for (const r of rows)
      table.push([r.title, r.handle, nameOf(r.platform), w(formatName(r.platform, r.format)), dayOf(r.liveAt), clockOf(r.liveAt), r.campaign ? `${r.campaign.code} ${r.campaign.name}` : '', r.durationMs ? Math.round(r.durationMs / 1000) : null, ...keys.map((k) => val(k, r.values[k])), r.usual ? Math.round(r.usual.times * 100) / 100 : null, r.usual?.n ?? null, r.liveUrl, ...typed.of(r)])
  } else {
    const { rows } = lives(ctx, ask)
    const keys = LIVE_KEYS.filter((k) => rows.some((r) => r.values[k] != null))
    keys.forEach((k) => used.add(k))
    const typed = typedColumn(rows)
    table.push([w('Live stream'), w('Account'), w('Network'), w('Day'), w('Time'), w('Host'), w('Campaign'), ...keys.map(head), w(METRICS.visits.label), w(METRICS.handoffs.label), w(METRICS.orders.label), w('Link also used elsewhere'), ...typed.head])
    for (const r of rows) table.push([r.title, r.handle, nameOf(r.platform), dayOf(r.startedAt), clockOf(r.startedAt), r.host, r.campaign ? `${r.campaign.code} ${r.campaign.name}` : '', ...keys.map((k) => val(k, r.values[k])), r.visits, r.handoffs, r.orders, r.shared ? w('yes') : '', ...typed.of(r)])
  }

  const rows: CellValue[][] = [...top, [], ...table, [], [w('Days with numbers')], [w('Account'), w('Days'), w('Possible days'), w('Newest day')]]
  for (const a of shown.accounts) if (Object.keys(a.cells).length) rows.push([`${nameOf(a.platform)} ${a.handle}`, a.known, a.of, a.newest])
  const notes: Report['notes'] = [...shown.notes, ...(what === 'posts' ? [] : shown.money.notes)]
  if (what === 'overview' && Object.values(shown.totals).some((c) => c.fair && !c.fair.all)) notes.push({ text: 'The change only compares days that both periods know, so it is like with like.' })
  if (notes.length) rows.push([], [w('Good to know')], ...notes.map((n) => [w(n.text, n.vars)]))
  rows.push([], [w('What the numbers mean')], ...[...used].map((k) => [w(METRICS[k].label), w(METRICS[k].about)]))
  audit(ctx, 'metrics.exported', { type: 'brand', id: ctx.brand, name: BRANDS[ctx.brand].name }, `${what} ${scope.period.from} – ${scope.period.to}`)
  return { name: `${ctx.brand}-${w(title).toLowerCase().replace(/\s+/g, '-')}-${scope.period.from}-${scope.period.to}.csv`, csv: toCsv(rows) }
}
