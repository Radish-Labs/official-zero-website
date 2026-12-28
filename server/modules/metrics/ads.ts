import type { Ctx } from '../../core/ctx.ts'
import { check } from '../../core/errors.ts'
import { sha256 } from '../../core/ids.ts'
import type { MetricKey, Values } from '../../../shared/metrics.ts'
import { ADS, AD_KEYS, adMetric, isAdNetwork, type AdNetwork } from '../../../shared/ads.ts'
import { dateOrder, decimalMark, isBlank, readDate, readNumber, type DateOrder } from '../../../shared/csv.ts'
import type { AdCampaign, AdGroup, ImportSettings, Role } from '../../../shared/imports.ts'
import { dayOf, type Day } from '../../../shared/time.ts'
import type { Point, Stored } from './facade.ts'
import type { Ready } from './import.ts'
import { adRole, bodyOf, columnsOf, guessAdRoles, guessRole, headerOf, problemsOf, readRoles, type Table } from './table.ts'

/**
 * Results of ads from the file of an ads manager. Such a file knows the campaigns of the ad account and not ours, so each row has to
 * find its campaign first. What a network says about its own ads is an estimate: it is stored with the campaign, apart from the numbers
 * of every account, and it never becomes an order.
 */
const isAdHead = (cell: string) => !!adRole(cell)
const ROLES = new Set<Role>(['skip', 'day', 'start', 'end', 'campaign', 'adset', 'ad', 'currency', ...AD_KEYS])

/**
 * Is this a file of an ads manager? Then it names campaigns, ad sets or ads, or the days on which its report starts and ends. A list of
 * posts can name campaigns too, as the one from LinkedIn does, but it has the link of each post.
 */
export function aboutAds(rows: string[][]): boolean {
  const heads = rows[headerOf(rows, isAdHead)]
  const roles = heads.map(adRole)
  return roles.some((r) => r && ['campaign', 'adset', 'ad', 'start'].includes(r)) && roles.some((r) => AD_KEYS.includes(r as MetricKey)) && !heads.some((head) => guessRole(head, '') === 'link')
}

/**
 * What gives a network away: its name, wherever it stands, and what only its own columns are called. Everybody can call a file “Meta by
 * day”, so the names of columns say nothing in the name of a file.
 */
const MARKS: [AdNetwork, name: RegExp, column: RegExp][] = [
  ['tiktok', /tiktok/, /clicks? \(destination\)|klik \(tujuan\)|by day/],
  ['google', /google/, /impr\.|conv\. value|nilai konv\.|nilai konversi(?! pembelian)|currency code|kode mata uang/],
  ['shopee', /shopee/, /omzet penjualan|gmv/],
  ['meta', /facebook|instagram|(?<![a-z])meta(?![a-z])/, /reporting starts|awal pelaporan|ad set|set iklan/],
]

/** Finds our campaign for a row: by its code anywhere in a name, the one closest to the ad first, and else by exactly its name. */
function finder(ours: AdCampaign[]) {
  const same = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  const codes = new Map(ours.map((c) => [c.code.toUpperCase(), c]))
  // Two campaigns can have the same name, for example the great sale of two years. Then nobody but a person can say which one it is.
  const names = new Map<string, AdCampaign | null>()
  for (const c of ours) names.set(same(c.name), names.has(same(c.name)) ? null : c)
  return (texts: string[]): { id: string; by: 'code' | 'name' } | null => {
    for (const text of texts) {
      const found = new Set([...text.matchAll(/(?<![a-z0-9])([a-z]+)[-_ ]?(\d{4,})(?!\d)/gi)].map((m) => codes.get(`${m[1]}-${m[2]}`.toUpperCase())?.id).filter((id) => id !== undefined))
      if (found.size === 1) return { id: [...found][0], by: 'code' }
    }
    const named = texts.map((text) => names.get(same(text))).find((c) => !!c)
    return named ? { id: named.id, by: 'name' } : null
  }
}

/** The days of a report that says them above its table: “1 December 2026 - 28 December 2026”, or “Periode” with a day behind it. */
function daysAbove(rows: string[][], order: DateOrder): { from: Day; to: Day } | null {
  const day = (text: string) => readDate(text.trim(), order)?.day
  for (const cell of rows.flat()) {
    const parts = rangeIn(cell).map(day)
    if (parts.length === 2 && parts[0] && parts[1]) return { from: parts[0], to: parts[1] }
  }
  // A day on its own can also be the day on which somebody made the file, so it has to stand alone or behind the right word.
  for (const row of rows) {
    const cells = row.filter(Boolean)
    const only = cells.length === 1 || /^(period|date|tanggal|day|hari)/i.test(cells[0] ?? '') ? day(cells.at(-1) ?? '') : undefined
    if (only) return { from: only, to: only }
  }
  return null
}
const rangeIn = (cell: string) => cell.replace(/^[^\d]*:\s*/, '').split(/\s+(?:-|–|—|to|sampai|hingga|s\/d)\s+|(?<=[/.]\d{4})-(?=\d)/i)

const CURRENCIES = ['IDR', 'USD', 'SGD', 'MYR', 'EUR', 'AUD', 'GBP', 'JPY', 'CNY', 'THB', 'PHP', 'VND', 'HKD', 'TWD', 'KRW', 'INR', 'AED', 'SAR']
const SIGNS: [string, RegExp][] = [['IDR', /^(rp|idr)/i], ['SGD', /^(s\$|sgd)/i], ['USD', /^(us\$|\$|usd)/i], ['MYR', /^(rm|myr)/i], ['EUR', /^(€|eur)/i], ['GBP', /^(£|gbp)/i]]

/** How managers call the sum of a table: “Total: Campaigns” or “Total of 5 results”. */
const SUM = /^(grand )?(totals?|jumlah)(\s*[:–-].*|\s+(of |dari )?\d+( \w+)?)?$/i
/** Columns of numbers that say which row it is: the hour of the day, or the number of an ad. */
const TELLS = /\b(hour|jam|id)\b/i

/**
 * Managers also put sums among their rows without calling them so. Such a row has nothing where the others say their day, their ad or their
 * piece, for example an age or a place, and it has exactly the impressions and clicks that the rows below it have together. An empty
 * piece alone says nothing: “None” can be the people whose gender nobody knows, and they count. The finest sums come first, because the
 * sum of a campaign can stand above the ones of its ad sets. `names` are the columns that say which ad it is, `more` all others with words.
 */
function sumsIn(body: string[][], names: number[], more: number[], counted: number[], read: (raw: string) => number): Set<string[]> {
  const sums = new Set<string[]>()
  const says = [...names, ...more]
  const rows = body.map((row) => ({ row, empty: says.filter((i) => isBlank(row[i] ?? '')), values: counted.map((i) => read(row[i] ?? '')) }))
  const shapes = [...new Map(rows.map((r) => [r.empty.join(), r.empty])).values()].filter((empty) => empty.length).sort((a, b) => a.length - b.length)
  // The table of a manager has a few kinds of rows. A file with dozens of them is something else.
  if (!counted.length || shapes.length > 30) return sums
  for (const empty of shapes)
    for (const same of [says, names]) {
      const by = same.filter((i) => !empty.includes(i))
      const key = (row: string[]) => by.map((i) => (row[i] ?? '').trim()).join('\n')
      const [below, beside] = [new Map<string, number[]>(), new Map<string, number[]>()]
      const mine = rows.filter((r) => !sums.has(r.row) && r.empty.join() === empty.join())
      const add = (to: Map<string, number[]>, { row, values }: (typeof rows)[number]) => to.set(key(row), values.map((v, k) => v + (to.get(key(row))?.[k] ?? 0)))
      for (const r of rows) if (!sums.has(r.row) && empty.some((i) => !r.empty.includes(i))) add(below, r)
      for (const r of mine) add(beside, r)
      for (const { row, values } of mine) {
        const under = below.get(key(row))
        if (!under || !values.some((v) => v > 0)) continue
        const near = (list: number[]) => list.every((v, k) => Math.abs(v - values[k]) <= Math.max(0.05, v * 1e-6))
        // Next to the sum there can be a row whose piece is unknown. Then both have the same columns empty, and it is in the sum too.
        if (near(under) || near(under.map((v, k) => v + beside.get(key(row))![k] - values[k]))) sums.add(row)
      }
    }
  return sums
}

export function readAds(ctx: Ctx, table: Table, file: string, wish: Partial<ImportSettings>, stored: Stored): Ready {
  const today = dayOf(ctx.now)
  const header = wish.header !== undefined && wish.header >= 0 && wish.header < table.rows.length ? wish.header : headerOf(table.rows, isAdHead)
  const above = table.rows.slice(0, header)
  const { heads, body } = bodyOf(table.rows, header)
  const { roles, column, cell, metrics } = readRoles(guessAdRoles(heads), wish.roles, ROLES)
  const { problem, list } = problemsOf()
  const unsure: Ready['unsure'] = []

  const dates = [...body.flatMap((r) => (['day', 'start', 'end'] as const).map((role) => cell(r, role))), ...above.flat().flatMap(rangeIn)].filter((v) => !isBlank(v))
  const guess = dateOrder(dates)
  if (!guess.sure && !wish.order) unsure.push('order')
  const order = wish.order ?? guess.order
  const decimal = wish.decimal ?? decimalMark(body.flatMap((r) => metrics.map((i) => r[i] ?? '')))
  // What a campaign is called says nothing about where it ran, so only the file and the names of its columns are asked.
  const looks = (...texts: string[]) => texts.join(' ').slice(0, 20_000).toLowerCase()
  const [everything, titles] = [looks(file, ...above.flat(), ...heads), looks(...heads)]
  const fits = MARKS.filter(([, name, column]) => name.test(everything) || column.test(titles))
  const network = isAdNetwork(wish.network) ? wish.network : fits.length === 1 ? fits[0][0] : ''
  if (!network) unsure.push('network')
  if (!metrics.length) unsure.push('columns')

  /* Which campaign of ours. Rows with the same name and the same answer stay together, so that a person chooses once for all of them. */
  const ours: AdCampaign[] = ctx.db
    .all('SELECT id, code, name, archived_at FROM campaigns WHERE brand_id=? ORDER BY archived_at IS NOT NULL, seq DESC', ctx.brand)
    .map((c) => ({ id: c.id, code: c.code, name: c.name, archived: !!c.archived_at }))
  const chosen = Object.fromEntries(Object.entries(wish.chosen ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
  for (const id of [...Object.values(chosen), wish.campaignId ?? '']) check(!id || ours.some((c) => c.id === id), 'This campaign is not here any more.', 404, {}, 'missing')
  const find = finder(ours)
  const named = (['ad', 'adset', 'campaign'] as const).filter((role) => column(role) >= 0)
  const groups = new Map<string, AdGroup>()
  const namesOf = (row: string[]) => named.map((role) => cell(row, role)).filter((v) => !isBlank(v))
  /* The sums among the rows stay out. They are called so, they have no name or no day although they say from when to when, or their numbers tell. */
  const has = (row: string[], role: Role) => !isBlank(cell(row, role))
  const [dayed, called] = [body.some((row) => has(row, 'day')), body.some((row) => namesOf(row).length > 0)]
  const naming = [...new Set([...(['day', ...named] as Role[]).map(column), ...heads.flatMap((head, i) => (guessRole(head, '') === 'account' ? [i] : []))])].filter((i) => i >= 0)
  const wordy = heads.flatMap((head, i) => (naming.includes(i) || metrics.includes(i) || [column('start'), column('end')].includes(i) ? [] : TELLS.test(head) || body.some((row) => !isBlank(row[i] ?? '') && readNumber(row[i], decimal) === null) ? [i] : []))
  const seen = metrics.filter((i) => roles[i] === 'impressions' || roles[i] === 'clicks')
  const sums = sumsIn(body, naming, wordy, seen.length ? seen : metrics, (raw) => readNumber(raw, decimal) ?? 0)
  let totals = 0
  const rows = body.flatMap((row, i) => {
    const names = namesOf(row)
    const found = find(names)
    const [nameless, dayless] = [called && !names.length, dayed && !has(row, 'day')]
    const empty = !metrics.some((index) => !isBlank(row[index] ?? ''))
    // A line of words under the table is no row at all.
    if (empty && (nameless || dayless)) return []
    if (nameless || (dayless && has(row, 'start') && has(row, 'end')) || sums.has(row) || (!found && [row.find(Boolean) ?? '', ...names].some((text) => SUM.test(text.trim())))) {
      if (!empty) totals++
      return []
    }
    const name = names.at(-1) ?? ''
    const key = sha256(`${found?.id ?? ''} ${name}`).slice(0, 10)
    const group = groups.get(key) ?? { key, name, rows: 0, campaignId: found?.id ?? '', by: found?.by ?? '' }
    group.rows++
    groups.set(key, group)
    return [{ row, group, line: header + 2 + i }]
  })
  const alone = groups.size === 1 ? [...groups.values()][0] : null
  if (alone && !alone.campaignId && wish.campaignId) (alone.campaignId = wish.campaignId), (alone.by = 'person')
  for (const group of groups.values()) if (chosen[group.key] !== undefined) (group.campaignId = chosen[group.key]), (group.by = 'person')

  /* Which day. A row about several days says nothing about one of them. */
  const report = daysAbove(above, order)
  const dated = column('day') >= 0 || column('start') >= 0
  const daysOf = (row: string[]): { from: Day; to: Day } | null => {
    const read = (role: Role) => readDate(cell(row, role), order, today)?.day
    if (!isBlank(cell(row, 'day'))) return read('day') ? { from: read('day')!, to: read('day')! } : null
    const [from, to] = [read('start'), read('end')]
    return from && to ? { from, to } : dated ? null : report
  }

  const known = heads.map((h) => h.match(/[([]\s*([A-Z]{3})\s*[)\]]/)?.[1] ?? '').find((c) => CURRENCIES.includes(c)) ?? ''
  const foreign = new Set<string>()
  /** Every row of a campaign and a day added up: a file can have one for each ad. */
  const daily = new Map<string, { campaign: AdCampaign; day: Day; line: number; values: Values }>()
  const counts: Ready['counts'] = { rows: rows.length + totals, ready: 0, values: 0, left: totals, replaced: 0, same: 0, twice: 0 }
  for (const { row, group, line } of rows) {
    const days = daysOf(row)
    const values: Values = {}
    let wrong = ''
    if (!days) wrong = problem(dated ? 'This is not a date.' : 'No column has the day yet.')
    else if (days.from !== days.to) {
      wrong = problem('This row covers several days, and nobody can say how much of it belongs to which one.')
      if (!unsure.includes('span')) unsure.push('span')
    } else if (days.from > today) wrong = problem('This day is in the future.')
    else if (days.from < '2015-01-01') wrong = problem('This day is too long ago.')
    for (const index of metrics) {
      const metric = roles[index] as MetricKey
      const raw = row[index] ?? ''
      if (isBlank(raw)) continue
      if (metric === 'est_sales') {
        const money = cell(row, 'currency').trim().toUpperCase() || SIGNS.find(([, sign]) => sign.test(raw.trim()))?.[0] || known
        if (money && money !== 'IDR') {
          foreign.add(money)
          continue
        }
      }
      const value = readNumber(raw, decimal)
      if (value === null) problem('{column}: “{value}” is not a number.', { column: heads[index], value: raw.slice(0, 40) })
      else if (value < 0) problem('{column}: a number below zero cannot be right.', { column: heads[index] })
      else values[metric] = value
    }
    const campaign = ours.find((c) => c.id === group.campaignId)
    if (!wrong && !Object.keys(values).length) wrong = problem('There is no number in this row.')
    if (!wrong && !campaign) wrong = problem('No campaign was chosen for this row, so it is left out.')
    if (wrong) {
      counts.left++
      continue
    }
    counts.ready++
    const place = `${campaign!.id} ${days!.from}`
    const sum = daily.get(place) ?? { campaign: campaign!, day: days!.from, line, values: {} }
    for (const [key, value] of Object.entries(values) as [MetricKey, number][]) sum.values[key] = (sum.values[key] ?? 0) + value
    daily.set(place, sum)
  }
  for (const currency of foreign) problem('The sales in this file are in {currency}, and this dashboard counts in rupiah. So they are left out.', { currency })

  const points: Point[] = []
  const added = [...daily.values()].sort((a, b) => b.day.localeCompare(a.day) || a.line - b.line)
  for (const { campaign, day, values } of added)
    for (const [key, value] of Object.entries(values) as [MetricKey, number][]) {
      // Google gives a part of an order to an ad, so only orders keep their decimals.
      const point: Point = { subject: 'campaign', subjectId: campaign.id, metric: network ? adMetric(key, network) : key, kind: 'day', day, value: key === 'est_orders' ? Math.round(value * 100) / 100 : Math.round(value) }
      if (network && stored.isReported(point)) problem('{column}: {platform} reported this itself, so its number stays.', { column: heads[column(key)], platform: ADS[network].name })
      else points.push(point)
    }
  const days = added.map((s) => s.day).sort()
  return {
    file: { name: file, sheets: table.sheets, rows: body.length },
    settings: { accountId: '', kind: 'ads', sheet: table.sheet, header, roles, units: {}, order, zone: 'Asia/Jakarta', decimal, asOf: today, network, campaignId: wish.campaignId ?? '', chosen },
    unsure,
    columns: columnsOf(heads, body, roles),
    rows: added.slice(0, 40).map((s) => ({ line: s.line, label: `${s.campaign.code} ${s.campaign.name}`, day: s.day, postId: null, values: s.values, problem: '' })),
    counts: { ...counts, values: points.length },
    problems: list(),
    span: days.length ? { from: days[0], to: days.at(-1)! } : null,
    // What still needs a person comes first.
    ads: { groups: [...groups.values()].sort((a, b) => Number(!!a.by) - Number(!!b.by) || b.rows - a.rows), campaigns: ours, totals },
    points,
    days: [],
  }
}
