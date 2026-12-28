import { guard, type Ctx } from '../../core/ctx.ts'
import { check } from '../../core/errors.ts'
import type { Row } from '../../core/db.ts'
import { METRICS, isMetric, type MetricKey, type Unit } from '../../../shared/metrics.ts'
import { COST_KEYS, ENOUGH, HOURS, POST_KEYS, SITE_KEYS, hourPart, isProfitKey, isStreamKey, median, type Cell, type ContentRow, type Note, type Period } from '../../../shared/analytics.ts'
import { NO_CAMPAIGN } from '../../../shared/profit.ts'
import { addDays, addMonths, dayLabel, dayOf, monthName, monthOf, monthStart, weekStart, weekday, weekdayNames, type Day } from '../../../shared/time.ts'
import { belongsToBrand, brandValues, inPlay, readScope, seesProfit, type Ask, type Scope } from './scope.ts'
import { nameOfStamp } from '../../core/actor.ts'
import { coverageOf, nameOf, optionsOf, series, totalsFor, typedNote } from './service.ts'
import { gridsOf, listCustom, readable } from './custom.ts'
import { content, formatName } from './content.ts'

export const GROUP_BY = ['none', 'day', 'week', 'month', 'account', 'platform', 'format', 'campaign', 'post', 'weekday', 'hour'] as const
export type GroupBy = (typeof GROUP_BY)[number]
export type Question = Ask & { measures: string[]; by?: GroupBy; order?: 'up' | 'down'; limit?: number }

export type AnswerCell = {
  value: number | null
  /** Why there is no value, or what to know about it. */
  about?: string
  before?: number | null
  /** 0.12 means 12% more than in the period before, on days and accounts that both periods know. */
  change?: number | null
  /** Days with numbers and possible days, over all accounts together. */
  days?: number
  of?: number
  /** For a number that comes from lives: how many of them have it, and how many could. */
  lives?: { known: number; all: number }
  /** Accounts that are not in the value. */
  without?: string[]
  /** Accounts of which somebody typed a part of the value, or who typed the number of a post. */
  typed?: string[]
}
export type Answer = {
  period: Period
  before: Period | null
  by: GroupBy
  measures: { key: string; label: string; unit: Unit; about: string; adding: string }[]
  /** `archived`: a campaign in the archive. Its numbers still count. */
  rows: { key: string; label: string; posts?: number; archived?: true; values: Record<string, AnswerCell> }[]
  more: number
  coverage: { account: string; days: number; of: number; newest: Day | null }[]
  warnings: Note[]
}

export const ADDING: Record<string, string> = {
  add: 'Added up over days, posts and accounts.',
  last: 'A level: the newest value counts.',
  never: 'Different people. Never added up, so this is the number of the network itself or the highest single value.',
  ratio: 'Worked out from the sums of its parts, never averaged.',
}
/** How a number of a period comes together. What only lives have is not counted by day. */
export const addingOf = (key: MetricKey) =>
  !isStreamKey(key) ? ADDING[METRICS[key].sum] : METRICS[key].sum === 'add' ? 'Added up over the lives of the period.' : 'The highest live of the period counts.'

/** Answers one structured question about results. Claude and ChatGPT use this; the export uses parts of it. */
export function ask(ctx: Ctx, question: Question): Answer {
  guard(ctx, 'view', 'read')
  const by = question.by ?? 'none'
  const custom = listCustom(ctx)
  const measures = [...new Set(question.measures)].map((key) => {
    if (isMetric(key)) {
      if (METRICS[key].profit) guard(ctx, 'profit', 'profit.read')
      return { key: key as string, label: METRICS[key].label, unit: METRICS[key].unit, about: METRICS[key].about, adding: addingOf(key) }
    }
    const own = custom.find((m) => m.id === key || m.name.toLowerCase() === key.toLowerCase())
    check(own, 'There is no number called {name}.', 400, { name: key })
    return { key: own!.id, label: own!.name, unit: own!.unit, about: own!.formula, adding: ADDING.ratio }
  })
  check(measures.length >= 1 && measures.length <= 8, 'Ask for 1 to 8 numbers at once.')
  const keys = measures.map((m) => m.key)
  const own = custom.filter((m) => keys.includes(m.id))
  const formulas = new Map(own.map((m) => [m.id, readable(m.formula, m.unit)]))
  /** The number itself, or the ones that an own formula is made of. */
  const partsIn = (key: string): MetricKey[] => {
    if (isMetric(key)) return [key]
    const names = formulas.get(key)
    return names ? [...names.platform, ...names.brand, ...names.live] : []
  }
  const scope = readScope(ctx, question)
  const name = (id: string) => {
    const a = scope.all.find((x) => x.id === id)
    return a ? `${nameOf(a.platform)} ${a.handle}` : id
  }
  const warnings: Note[] = []
  const tell = (cells: Record<string, Cell>, list = scope.accounts): Record<string, AnswerCell> =>
    Object.fromEntries(
      keys.map((key) => {
        const cell = cells[key]
        if (!cell || cell.value === null) return [key, { value: null, about: missing(key, cell) }]
        const without = isMetric(key) && !belongsToBrand(key) && !isStreamKey(key) ? list.filter((a) => !cell.from.includes(a.id)).map((a) => name(a.id)) : []
        return [key, {
          value: cell.value,
          ...(cell.best ? { about: aboutBest(cell, cell.best) } : cell.posts && !['format', 'campaign'].includes(by) && !scope.choice ? { about: 'Added up from the posts for the days on which there is no number for the whole account.' } : {}),
          before: cell.before,
          change: cell.fair && cell.fair.before ? (cell.fair.now - cell.fair.before) / Math.abs(cell.fair.before) : null,
          ...(cell.lives ? { lives: cell.lives } : {}),
          ...(cell.of || !cell.lives ? { days: cell.days, of: cell.of } : {}),
          ...(without.length ? { without } : {}),
          ...(cell.typed ? { typed: cell.typed.map(name) } : {}),
        }]
      }),
    )
  const aboutBest = ({ how, lives }: Cell, { account, day, days }: NonNullable<Cell['best']>): string =>
    how === 'period' ? `People that ${name(account)} counted for the whole period. Other networks may have reached the same people.`
      : how === 'top' ? `The highest live, ${day} on ${name(account)}.`
      : `At least this many: ${days ? `${name(account)} counted them in ${days} days until ${day}` : `the best single ${lives ? 'live' : 'day'}, ${day} on ${name(account)}`}.`
  const narrow = by === 'account' || by === 'platform' || scope.filtered
  const missing = (key: string, cell: Cell | undefined): string =>
    narrow && (COST_KEYS as string[]).includes(key) ? 'Costs belong to campaigns and not to an account.'
      : cell?.unassigned ? 'What a campaign costs is unknown until somebody assigns a cost to it in Executive.'
      : cell?.lives && !cell.lives.all ? 'There was no live in this period that could have this number.'
      : cell && cell.silent.length && !cell.of ? 'The network does not report this.'
      : 'Nobody reported this for the period, so it is unknown and not zero.'
  const ofBrand = keys.some((k) => partsIn(k).some(belongsToBrand))
  const ofLives = keys.some((k) => partsIn(k).some(isStreamKey))
  let rows: Answer['rows'] = []

  if (by === 'none') rows = [{ key: 'all', label: 'Everything together', values: tell(totalsFor(ctx, scope).totals, inPlay(scope)) }]
  else if (by === 'account' || by === 'platform') {
    const grid = gridsOf(ctx, scope)
    const groups = by === 'account' ? scope.accounts.map((a) => ({ key: a.id, label: name(a.id), list: [a] })) : [...new Set(scope.accounts.map((a) => a.platform))].map((p) => ({ key: p, label: nameOf(p), list: scope.accounts.filter((a) => a.platform === p) }))
    // Exactly what the filter for these accounts gives, so that a question and the page never disagree.
    rows = groups.map((g) => ({ key: g.key, label: g.label, values: tell(totalsFor(ctx, { ...scope, accounts: g.list, filtered: true }, grid).totals, g.list) }))
    if (ofBrand) warnings.push({ text: 'Visits, orders and sales of an account are only those that came through its links, so they do not add up to the whole brand. Costs belong to campaigns.' })
  } else if (by === 'day') {
    const all = keys.map((key) => series(ctx, question, key))
    rows = all[0].days.map((day, i) => ({
      key: day,
      label: dayLabel(day, 'en', scope.today),
      values: Object.fromEntries(
        all.map((s) => {
          const line = s.together ?? (s.accounts.length === 1 ? s.accounts[0] : null)
          const highest = !line ? s.accounts.reduce<number | null>((m, a) => (a.values[i] === null ? m : Math.max(m ?? 0, a.values[i]!)), null) : null
          const value = line ? line.values[i] : highest
          const open = line?.openFrom != null && i >= line.openFrom
          return [s.metric, { value, ...(value !== null && open ? { about: 'Not complete yet.' } : value !== null && !line ? { about: 'The highest single account, because people cannot be added.' } : {}), ...(s.missing[day] ? { without: s.missing[day] } : {}) }]
        }),
      ),
    }))
  } else if (by === 'week' || by === 'month') {
    rows = buckets(scope.period, by).map((period) => {
      const part: Scope = { ...scope, period, before: null }
      return { key: period.from, label: by === 'month' ? monthName(monthOf(period.from), 'en') : `${dayLabel(period.from, 'en', scope.today)} – ${dayLabel(period.to, 'en', scope.today)}`, values: tell(totalsFor(ctx, part).totals) }
    })
  } else if (by === 'format') {
    rows = optionsOf(ctx).formats.filter((f) => !scope.formats.length || scope.formats.includes(f)).map((format) => {
      const part = readScope(ctx, { ...question, formats: [format] }, scope.cache)
      const platform = ctx.db.get<{ platform: string }>('SELECT a.platform FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.brand_id=? AND p.format=? LIMIT 1', ctx.brand, format)?.platform ?? 'instagram'
      return { key: format, label: formatName(platform, format), posts: part.choice!.ids.size, values: tell(totalsFor(ctx, part).totals, inPlay(part)) }
    })
    if (ofBrand) warnings.push({ text: 'Visits, orders and money cannot be split by format.' })
    if (ofLives) warnings.push({ text: 'A live has no format, so its numbers cannot be split by format.' })
  } else if (by === 'campaign') {
    // Also those in the archive, and what came without a campaign: the rows have to add up to the total.
    const list = [...ctx.db.all<Row>('SELECT id, code, name, archived_at FROM campaigns WHERE brand_id=? ORDER BY seq DESC', ctx.brand), { id: NO_CAMPAIGN }]
    rows = list
      .filter((c) => !scope.campaign || c.id === scope.campaign.id)
      .map((c) => {
        const part = readScope(ctx, { ...question, campaign: c.id }, scope.cache)
        return { key: c.id, label: [c.code, part.campaign!.name].filter(Boolean).join(' '), posts: part.choice!.ids.size, ...(c.archived_at ? { archived: true as const } : {}), values: tell(totalsFor(ctx, part).totals, inPlay(part)) }
      })
      .filter((r) => r.posts > 0 || Object.values(r.values).some((v) => v.value))
  } else {
    const posts = content(ctx, { ...question, sort: isMetric(keys[0]) && (POST_KEYS as string[]).includes(keys[0]) ? keys[0] : 'views', order: 'down', limit: Infinity })
    if (ofBrand) warnings.push({ text: 'A single post has no visits, orders or money of its own. Ask by campaign for those.' })
    if (ofLives) warnings.push({ text: 'These numbers belong to lives and not to posts. Ask by day, account or campaign for those.' })
    // An own formula runs on the numbers of each post.
    const valueOf = ({ values }: ContentRow, key: string) => (isMetric(key) ? values[key] : formulas.get(key)?.run(values)) ?? null
    const plain = (row: ContentRow): Record<string, AnswerCell> =>
      Object.fromEntries(keys.map((key) => {
        const who = [key, ...partsIn(key)].map((k) => row.typed[k]).find(Boolean)
        return [key, { value: valueOf(row, key), ...(who ? { typed: [nameOfStamp(who)] } : {}) }]
      }))
    if (by === 'post') {
      rows = posts.rows.map((p) => ({ key: p.id, label: `${p.title} (${nameOf(p.platform)}, ${dayOf(p.liveAt)})`, values: plain(p) }))
      warnings.push({ text: 'Posts count everything that they collected since they went live. Older posts had more time.' })
    } else {
      const sets = by === 'weekday' ? weekdayNames('en', false).map((label, i) => ({ key: String(i), label })) : HOURS.map(({ key, label }) => ({ key, label }))
      const of = (ms: number) => (by === 'weekday' ? String(weekday(dayOf(ms))) : hourPart(ms))
      rows = sets.map(({ key, label }) => {
        const mine = posts.rows.filter((p) => of(p.liveAt) === key)
        const enough = mine.length >= ENOUGH.group
        return { key, label, posts: mine.length, values: Object.fromEntries(keys.map((k) => [k, enough ? { value: median(mine.map((p) => valueOf(p, k)).filter((v): v is number => v !== null)) } : { value: null, about: `Only ${mine.length} posts. At least ${ENOUGH.group} are needed.` }])) }
      })
      warnings.push({ text: 'These are the middle values per post, grouped by when each post went live. A difference between two groups can still be chance.' })
    }
  }

  if (question.order || by === 'campaign' || by === 'format') {
    const down = question.order !== 'up'
    const of = (r: Answer['rows'][number]) => r.values[keys[0]]?.value
    if (!['day', 'week', 'month'].includes(by) || question.order) rows.sort((a, b) => (of(a) == null ? (of(b) == null ? 0 : 1) : of(b) == null ? -1 : down ? of(b)! - of(a)! : of(a)! - of(b)!))
  }
  const limit = question.limit ?? (by === 'day' ? 400 : 50)
  const coverage = coverageOf(ctx, scope.period, scope.accounts)
  const size = scope.accounts.length ? Math.max(1, Math.round((Date.parse(scope.period.to) - Date.parse(scope.period.from)) / 86_400_000) + 1) : 0
  warnings.unshift(...typedNote(ctx, scope))
  if (scope.choice && !['post', 'weekday', 'hour'].includes(by)) warnings.push({ text: 'You chose a format or a campaign, so these numbers only count those posts and not the whole account.' })
  if (scope.accounts.length > 1 && keys.some((k) => isMetric(k) && METRICS[k].sum === 'never')) warnings.push({ text: 'The same person can follow you on several networks. That is why reach is never added up: you see the highest single number.' })
  if (keys.some((k) => isMetric(k) && METRICS[k].estimate)) warnings.push({ text: 'Orders and sales that a platform claims are its own estimate and not confirmed money. These come from lives; what ads claim stands with each campaign.' })
  const brandKeys = keys.filter((k) => isMetric(k) && belongsToBrand(k))
  // An own number may hold money too, and has its own things to be careful about.
  if ((own.length || brandKeys.some((k) => !SITE_KEYS.includes(k as MetricKey))) && by !== 'post') warnings.push(...brandValues(ctx, scope.period, scope).notes)
  for (const m of own) warnings.push(...m.notes.map((text) => ({ text })))
  return {
    period: scope.period,
    before: ['none', 'account', 'platform', 'campaign', 'format'].includes(by) ? scope.before : null,
    by,
    measures,
    rows: rows.slice(0, limit),
    more: Math.max(0, rows.length - limit),
    coverage: scope.accounts.map((a) => ({ account: name(a.id), days: coverage.get(a.id)?.days ?? 0, of: size, newest: coverage.get(a.id)?.newest ?? null })),
    warnings,
  }
}

export function buckets(period: Period, by: 'week' | 'month'): Period[] {
  const out: Period[] = []
  let from = period.from
  while (from <= period.to && out.length < 60) {
    const next = by === 'week' ? addDays(weekStart(from), 7) : addMonths(monthStart(from), 1)
    const to = addDays(next, -1) < period.to ? addDays(next, -1) : period.to
    out.push({ from, to })
    from = next
  }
  return out
}

/** These divide parts of the numbers with the same name, such as only the costs and customers of campaigns. Their sentence says which. */
const OWN_PARTS = new Set(['cost_per_order', 'cac', 'aov'])

/** Every number with its meaning, for people and for agents. Margins are left out for those who may not see them. */
export function definitions(ctx: Ctx) {
  guard(ctx, 'view', 'read')
  const profit = seesProfit(ctx)
  return {
    metrics: Object.entries(METRICS)
      .filter(([key]) => profit || !isProfitKey(key))
      .map(([key, m]) => ({ key, label: m.label, about: m.about, unit: m.unit, adding: addingOf(key as MetricKey), from: m.from, good: m.good ?? '', estimate: !!m.estimate, parts: m.parts && !OWN_PARTS.has(key) ? { top: m.parts.top, bottom: m.parts.bottom } : null })),
    custom: listCustom(ctx).filter((m) => !m.archived).map((m) => ({ key: m.id, label: m.name, formula: m.formula, unit: m.unit, notes: m.notes, note: m.note, version: m.version })),
  }
}
