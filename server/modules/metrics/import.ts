import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { isAgent, stampOf } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { METRICS, type MetricKey } from '../../../shared/metrics.ts'
import { isAdNetwork, type AdNetwork } from '../../../shared/ads.ts'
import { ACCOUNT_KEYS, POST_KEYS } from '../../../shared/analytics.ts'
import { dateOrder, dayIn, decimalMark, isBlank, momentIn, readDate, readDuration, readNumber, toCsv } from '../../../shared/csv.ts'
import type { ImportPreview, ImportResult, ImportSettings, Role } from '../../../shared/imports.ts'
import { addDays, clockOf, dayOf, daysFrom, isDay, type Day } from '../../../shared/time.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { Stamp } from '../../../shared/types.ts'
import { aboutAds, readAds } from './ads.ts'
import { savePoints, saveCoverage, storedNumbers, type Point, type Stored } from './facade.ts'
import { SHOWN_CLICKS, reports } from './grid.ts'
import { assign, type Known } from './match.ts'
import { accountsOf, type AccountRow } from './scope.ts'
import { bodyOf, columnsOf, guessRole, guessUnit, headerOf, problemsOf, readRoles, tableOf, type Table } from './table.ts'
import { word } from './words.ts'

/**
 * Numbers from a file that somebody downloaded at a network. Nothing is saved before a person saw the preview, a cell without a
 * number stays unknown, and importing the same file twice changes nothing.
 */

/** The live posts of an account, as far as a row can talk about them. */
const livePosts = (ctx: Ctx, account: AccountRow): Known[] =>
  ctx.db
    .all<Row>("SELECT id, title, caption, live_at, live_url, external_id FROM posts WHERE brand_id=? AND account_id=? AND delivery='live' AND live_at IS NOT NULL AND deleted_at IS NULL", ctx.brand, account.id)
    .map((p) => ({ id: p.id as string, url: (p.live_url ?? '') as string, externalId: (p.external_id ?? '') as string, bornAt: p.live_at as number, title: p.title as string, caption: p.caption as string }))

/* ---- Reading, looking and saving ---- */

/** What was read: `points` are its numbers, `days` the days that an account has answered for. */
export type Ready = Omit<ImportPreview, 'older'> & { points: Point[]; days: Day[] }

/** Reads a file. `fresh` are the numbers in it that are new or different, and `old` the rows that stand in the places of all of them. */
function work(ctx: Ctx, bytes: Buffer, name: string, wish: Partial<ImportSettings>): Ready & { older: ImportPreview['older']; fresh: Point[]; old: Row[] } {
  const table = tableOf(bytes, wish.sheet ?? '')
  check(table.rows.length > 1, 'There are no rows in this file.')
  const stored = storedNumbers(ctx)
  const ready = (wish.kind ? wish.kind === 'ads' : aboutAds(table.rows)) ? readAds(ctx, table, name, wish, stored) : readNumbers(ctx, table, name, wish, stored)
  const places = ready.points.map((point) => ({ point, row: stored.placeOf(point) }))
  const fresh = places.filter(({ point, row }) => !row || !alike(row, point))
  const old = places.flatMap(({ row }) => row ?? [])
  const gone = fresh.flatMap(({ row }) => row ?? [])
  return { ...ready, older: setsOf(ctx, gone), fresh: fresh.map(({ point }) => point), old, counts: { ...ready.counts, replaced: gone.length, same: places.length - fresh.length } }
}
const alike = (a: Row, b: Row | Point) => Math.abs(a.value - b.value) < 1e-6
/** The files and typed sets that these rows came with, the newest first. */
const setsOf = (ctx: Ctx, rows: Row[]): ImportPreview['older'] =>
  ctx.db.all<Row>('SELECT source, note, counts FROM sync_runs WHERE brand_id=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id DESC', ctx.brand, JSON.stringify([...new Set(rows.map((r) => r.run))])).map((r) => {
    const { to, by } = json<{ to?: Day; by?: Stamp }>(r.counts, {})
    return { name: r.note, typed: r.source === 'typed', day: to ?? null, by }
  })

/** One row for each day of an account, or one for each of its posts. */
function readNumbers(ctx: Ctx, table: Table, name: string, wish: Partial<ImportSettings>, stored: Stored): Ready {
  const accounts = accountsOf(ctx).filter((a) => !a.archived_at)
  check(accounts.length, 'Add a social account first. The numbers need a place to go.')
  const today = dayOf(ctx.now)
  const unsure: ImportPreview['unsure'] = []

  let account = accounts.find((a) => a.id === wish.accountId)
  check(!wish.accountId || account, 'This account does not belong to this brand.', 404, {}, 'missing')
  const hint = account?.platform ?? guessPlatform(name, table.rows, accounts)
  const header = wish.header !== undefined && wish.header >= 0 && wish.header < table.rows.length ? wish.header : headerOf(table.rows, (c) => guessRole(c, hint) !== 'skip')
  const { heads, body } = bodyOf(table.rows, header)
  const guessed = heads.map((head) => guessRole(head, hint))
  // Two columns can have the same meaning in a file. The first one counts until a person says otherwise. Clicks say more than their rate.
  guessed.forEach((role, i) => role !== 'skip' && (guessed.indexOf(role) !== i || (role === 'ctr' && guessed.includes('clicks'))) && (guessed[i] = 'skip'))
  const kind = wish.kind === 'days' || wish.kind === 'posts' ? wish.kind : guessed.some((r) => ['link', 'id', 'posted'].includes(r)) || (!guessed.includes('day') && guessed.includes('title')) ? 'posts' : 'days'
  const { roles, column, cell, metrics } = readRoles(guessed, wish.roles, new Set<Role>(['skip', 'day', 'link', 'id', 'title', 'posted', 'account', ...(kind === 'days' ? [...ACCOUNT_KEYS, 'ctr' as const] : POST_KEYS)]))

  if (!account) {
    // A column with the name of the account decides, then the network that the file looks like.
    const names = new Set(body.map((r) => cell(r, 'account').replace(/^@/, '').toLowerCase()).filter(Boolean))
    account = names.size === 1 ? accounts.find((a) => a.handle.replace(/^@/, '').toLowerCase() === [...names][0]) : undefined
    const sames = accounts.filter((a) => a.platform === hint)
    account ??= sames.length === 1 ? sames[0] : sames.find((a) => name.toLowerCase().includes(plainHandle(a)))
    if (!account && accounts.length === 1) account = accounts[0]
  }
  const dates = body.map((r) => cell(r, kind === 'days' ? 'day' : 'posted')).filter((v) => !isBlank(v))
  const guess = dateOrder(dates)
  if (!guess.sure && !wish.order) unsure.push('order')
  const settings: ImportSettings = {
    accountId: account?.id ?? '',
    kind,
    sheet: table.sheet,
    header,
    roles,
    units: Object.fromEntries(metrics.filter((i) => METRICS[roles[i] as MetricKey].unit === 'ms').map((i) => [i, ['ms', 's', 'min', 'h'].includes(wish.units?.[i] ?? '') ? wish.units![i] : guessUnit(heads[i] ?? '')])),
    order: wish.order ?? guess.order,
    zone: wish.zone ?? 'Asia/Jakarta',
    decimal: wish.decimal ?? decimalMark(body.flatMap((r) => metrics.map((i) => r[i] ?? ''))),
    asOf: wish.asOf && isDay(wish.asOf) && wish.asOf <= today ? wish.asOf : today,
    network: '',
    campaignId: '',
    chosen: {},
  }
  /** The day of a row about a post. Files with everything until now have no day, or say "Lifetime". */
  const readOn = (row: string[]): Day => {
    const own = cell(row, 'day')
    const read = isBlank(own) || /^(lifetime|selamanya|sepanjang waktu)$/i.test(own) ? null : readDate(own, settings.order, today)
    return read && read.day <= today ? read.day : settings.asOf
  }
  const postsOf = (a: AccountRow, rows: string[][]) =>
    assign(livePosts(ctx, a), rows.map((row) => {
      const when = cell(row, 'posted') ? readDate(cell(row, 'posted'), settings.order, today) : null
      return { url: cell(row, 'link'), id: cell(row, 'id'), text: cell(row, 'title'), at: when?.clock ? momentIn(settings.zone, when.day, when.clock, when.zone) : null, spot: readOn(row) }
    }))
  if (!account && kind === 'posts') {
    // The account on which most of these posts went live.
    const found = accounts.map((a) => ({ a, n: postsOf(a, body.slice(0, 40)).filter((f) => f.post).length }))
    const most = Math.max(...found.map((f) => f.n))
    const winners = found.filter((f) => f.n === most)
    if (most > 0 && winners.length === 1) settings.accountId = (account = winners[0].a).id
  }
  if (!account) unsure.push('account')
  const { problem, list } = problemsOf()
  const dated = column('day') >= 0
  if (!metrics.length || (kind === 'days' ? !dated : ['link', 'id', 'title', 'posted'].every((r) => column(r as Role) < 0))) unsure.push('columns')

  const theirs = account && kind === 'posts' ? postsOf(account, body) : []
  const points = new Map<string, Point>()
  const days = new Set<Day>()
  const seen = new Set<string>()
  const rows: ImportPreview['rows'] = []
  const counts = { rows: 0, ready: 0, values: 0, left: 0, replaced: 0, same: 0, twice: 0 }
  body.forEach((row, i) => {
    const text = kind === 'days' ? cell(row, 'day') : cell(row, 'title') || cell(row, 'link') || cell(row, 'id') || cell(row, 'posted')
    // A line with totals under the table is not a row of the table.
    if (/^(total|totals|jumlah|grand total)$/i.test((row.find(Boolean) ?? '').trim())) return
    counts.rows++
    const out: ImportPreview['rows'][number] = { line: header + 2 + i, label: text, day: null, postId: null, values: {}, problem: '' }
    let subjectId = ''
    if (kind === 'days') {
      const read = dated ? readDate(text, settings.order, today) : null
      // A day is the day of the network. Only a moment with its own offset has to be placed on the calendar first.
      out.day = read && (read.zone !== null && read.clock ? dayIn(settings.zone, momentIn(settings.zone, read.day, read.clock, read.zone)) : read.day)
      if (!out.day) out.problem = problem(dated ? 'This is not a date.' : 'No column has the day yet.')
      else if (out.day > today) out.problem = problem('This day is in the future.')
      else if (out.day < '2015-01-01') out.problem = problem('This day is too long ago.')
      subjectId = settings.accountId
    } else {
      out.day = readOn(row)
      const { post, unsure: several } = theirs[i] ?? { post: null, unsure: false }
      if (post) (subjectId = post.id), (out.postId = post.id), (out.label = post.title)
      else if (account) out.problem = problem(several ? 'Several rows could be the same post. Add a column with the link of each post.' : 'This post is not in the dashboard.')
    }
    let values = 0
    for (const index of metrics) {
      const metric = roles[index] as MetricKey
      const raw = row[index] ?? ''
      if (isBlank(raw)) continue
      const unit = METRICS[metric].unit
      let value = unit === 'ms' ? readDuration(raw, settings.units[index], settings.decimal) : readNumber(raw, settings.decimal)
      if (value === null) {
        problem('{column}: “{value}” is not a number.', { column: heads[index] || word(METRICS[metric].label, 'en'), value: raw.slice(0, 40) })
        continue
      }
      if (unit === 'percent' && !raw.includes('%')) value /= 100
      if (value < 0 && metric !== 'growth') {
        problem('{column}: a number below zero cannot be right.', { column: heads[index] ?? '' })
        continue
      }
      out.values[metric] = value
      values++
      if (out.problem || !subjectId) continue
      const level = kind === 'posts' || METRICS[metric].sum === 'last'
      const point: Point = { subject: kind === 'days' ? 'account' : 'post', subjectId, accountId: settings.accountId, metric, kind: level ? 'total' : 'day', day: out.day!, value }
      if (metric === 'ctr') {
        // A rate is never stored, because rates cannot be added up. With the impressions of the same row it says how many clicks there were.
        const shown = column('impressions') < 0 ? null : readNumber(cell(row, 'impressions'), settings.decimal)
        if (shown === null) {
          problem('{column}: this rate needs the impressions of the same day.', { column: heads[index] })
          continue
        }
        Object.assign(point, { metric: SHOWN_CLICKS, value: value * shown })
      }
      if (stored.isReported(point)) problem('{column}: {platform} reported this itself, so its number stays.', { column: heads[index] ?? '', platform: PLATFORMS[account!.platform as Platform]?.name ?? account!.platform })
      else points.set(`${subjectId} ${point.metric} ${out.day}`, point)
    }
    if (!out.problem && !values) out.problem = problem('There is no number in this row.')
    if (!out.problem && subjectId) {
      const key = `${subjectId} ${out.day}`
      if (seen.has(key)) counts.twice++
      seen.add(key)
      counts.ready++
      if (kind === 'days') days.add(out.day!)
    } else counts.left++
    if (rows.length < 40) rows.push(out)
  })
  counts.values = points.size
  const all = [...points.values()].map((p) => p.day).sort()
  const looks = guessPlatform(name, table.rows, accounts)
  if (account && looks && looks !== account.platform) problem('This file looks like one from {platform}. Check that you chose the right account.', { platform: PLATFORMS[looks as Platform]?.name ?? looks })
  return {
    file: { name, sheets: table.sheets, rows: body.length },
    settings,
    unsure,
    columns: columnsOf(heads, body, roles),
    rows,
    counts,
    problems: list(),
    span: all.length ? { from: all[0], to: all.at(-1)! } : null,
    points: [...points.values()],
    days: [...days].sort(),
  }
}

const plainHandle = (a: AccountRow) => a.handle.replace(/^@/, '').toLowerCase()
/** How a network is called, and what only its own columns are called. */
const NETWORKS: [string, name: RegExp, column?: RegExp][] = [
  ['youtube', /youtu|table data|chart data/, /subscribers|average view duration/],
  ['tiktok', /tiktok/, /video views|total play time/],
  ['instagram', /instagram/, /permalink.*saves|ig reel/],
  ['facebook', /facebook|fb\.com/, /page name/],
  ['shopee', /shopee/],
  ['threads', /threads/],
  ['linkedin', /linkedin/],
]
function guessPlatform(name: string, rows: string[][], accounts: AccountRow[]): string {
  const ours = NETWORKS.filter(([platform]) => accounts.some((a) => a.platform === platform))
  // Whoever writes one network into the name of a file means that one. Words like “video views” say nothing there.
  const called = ours.filter(([, mark]) => mark.test(name.toLowerCase()))
  if (called.length === 1) return called[0][0]
  // Else the names of the columns and the starts of a few rows say it, not what stands in long texts.
  const text = rows.slice(0, 12).flat().map((cell) => cell.slice(0, 60)).join(' ').slice(0, 20_000).toLowerCase()
  return ours.find(([, mark, column]) => mark.test(text) || column?.test(text))?.[0] ?? ''
}

export function previewImport(ctx: Ctx, bytes: Buffer, name: string, wish: Partial<ImportSettings> = {}): ImportPreview {
  guard(ctx, 'create', 'metrics.write')
  const { points: _points, fresh: _fresh, old: _old, days: _days, ...preview } = work(ctx, bytes, name.slice(0, 120), wish)
  return preview
}

export function saveImport(ctx: Ctx, bytes: Buffer, name: string, settings: ImportSettings): ImportResult {
  guard(ctx, 'create', 'metrics.write')
  const ready = work(ctx, bytes, name.slice(0, 120), settings)
  const { counts, span, points, fresh, settings: { kind, accountId, network } } = ready
  check(kind !== 'ads' || network, 'Choose where these ads ran.')
  check(kind === 'ads' || accountId, 'Choose the account that these numbers belong to.')
  check(counts.values, 'There is nothing to import in this file.')
  check(fresh.length, 'All of these numbers are already here.')
  // The list and the history speak about what is new. The equal numbers come along, so that they stay when somebody takes the older file back.
  const campaigns = [...new Set(fresh.filter((p) => p.subject === 'campaign').map((p) => p.subjectId))]
  const scope = network ? placeOfAds(network) : accountId
  const run = ctx.db.tx(() => {
    for (const target of targetsOf(ctx, scope, { campaigns })) audit(ctx, 'metrics.imported', target, ready.file.name, { values: fresh.filter((p) => p.subject !== 'campaign' || p.subjectId === target.id).length, replaced: counts.replaced })
    return bringIn(ctx, 'file', { scope, name: ready.file.name, part: counts.left > 0, about: { values: fresh.length, replaced: counts.replaced, rows: counts.ready, left: counts.left, kind, ...(campaigns.length ? { campaigns } : {}), ...span }, points, old: ready.old, days: ready.days })
  })
  return { run, values: fresh.length, replaced: counts.replaced, rows: counts.ready, span }
}

/** The results of ads belong to campaigns and not to an account. Where an account would stand, there is the network of the ads. */
export const placeOfAds = (network: AdNetwork) => `ads:${network}`
const adsIn = (scope: string): AdNetwork | null => {
  const [kind, network] = scope.split(':')
  return kind === 'ads' && isAdNetwork(network) ? network : null
}
/** What the history names: the account, the one post that somebody typed numbers for, or each campaign that got numbers. */
function targetsOf(ctx: Ctx, scope: string, { campaigns = [], post }: { campaigns?: string[]; post?: string }): { type: string; id: string; name: string }[] {
  if (post) return [{ type: 'post', id: post, name: ctx.db.get<{ title: string }>('SELECT title FROM posts WHERE id=? AND brand_id=?', post, ctx.brand)?.title ?? '' }]
  if (!adsIn(scope)) return [{ type: 'account', id: scope, name: accountsOf(ctx).find((a) => a.id === scope)?.handle ?? '' }]
  return campaigns.map((id) => ({ type: 'campaign', id, name: ctx.db.get<{ name: string }>('SELECT name FROM campaigns WHERE id=? AND brand_id=?', id, ctx.brand)?.name ?? '' }))
}

/* ---- What came by hand: files and typed numbers ---- */

/**
 * A file, or the numbers that somebody typed at once, stay together with who gave them and with what was there before, so they can be
 * taken back as one. `old` are the rows in all their places, also the ones with the same value: what a newer file says too must not go
 * when the older one is taken back.
 */
export function bringIn(ctx: Ctx, kind: 'file' | 'typed', set: { scope: string; name: string; part?: boolean; about: object; points: Point[]; old: Row[]; days: Day[] }): number {
  ctx.db.run(
    'INSERT INTO sync_runs (source, scope, brand_id, started_at, ended_at, state, note, counts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    kind, set.scope, ctx.brand, ctx.now, ctx.now, set.part ? 'part' : 'ok', set.name, JSON.stringify({ values: set.points.length, replaced: set.old.length, ...set.about, by: stampOf(ctx.actor) }),
  )
  const run = ctx.db.get<{ id: number }>('SELECT max(id) AS id FROM sync_runs WHERE brand_id=?', ctx.brand)!.id
  savePoints(ctx, kind === 'file' ? 'file' : isAgent(ctx.actor) ? 'assistant' : 'person', set.points, run)
  remember(ctx, run, set.old)
  if (set.days.length) saveCoverage(ctx, set.scope, `${kind}:${run}`, set.days.map((day) => ({ day, part: day >= dayOf(ctx.now) })))
  touch(ctx, 'metrics')
  return run
}

/** The newest files and typed sets of a brand, as many of each as the list shows. */
const LISTED = "SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY source ORDER BY id DESC) AS place FROM sync_runs WHERE source IN ('file','typed') AND brand_id=?) WHERE place<=30"

/* What was there before each of them is kept for 90 days, and as long as they are in the list. So taking them back brings it back. */
const memory = (run: number) => `undo:${run}`
const memories = (ctx: Ctx) => ctx.db.all<{ name: string; value: string }>("SELECT name, value FROM settings WHERE brand_id=? AND name GLOB 'undo:*'", ctx.brand).map((m) => ({ name: m.name, rows: json<Row[]>(m.value, []) }))
const remember = (ctx: Ctx, run: number, rows: Row[]) => {
  ctx.db.run(`DELETE FROM settings WHERE brand_id=? AND name GLOB 'undo:*' AND updated_at<? AND name NOT IN (SELECT 'undo:' || id FROM (${LISTED}))`, ctx.brand, ctx.now - 90 * 86_400_000, ctx.brand)
  if (rows.length) ctx.db.run('INSERT INTO settings (brand_id, name, value, updated_at) VALUES (?, ?, ?, ?)', ctx.brand, memory(run), JSON.stringify(rows), ctx.now)
}

/** The place of one number. */
const spot = (r: Row) => [r.subject, r.subject_id, r.metric, r.kind, r.day].join(' ')

/** How many numbers of each file or typed set lie under a newer one that still counts. The others gave way to the network for good. */
function heldBelow(ctx: Ctx): Map<number, number> {
  const before = new Map(memories(ctx).map((m) => [Number(m.name.split(':')[1]), new Map(m.rows.map((r) => [spot(r), r]))]))
  const held = new Map<number, number>()
  for (const top of ctx.db.all<Row>('SELECT subject, subject_id, metric, kind, day, run FROM metric_points WHERE brand_id=? AND run IN (SELECT value FROM json_each(?))', ctx.brand, JSON.stringify([...before.keys()]))) {
    const place = spot(top)
    for (let run = top.run as number; ; ) {
      const below = before.get(run)?.get(place)?.run
      if (!below || below >= run) break
      held.set(below, (held.get(below) ?? 0) + 1)
      run = below
    }
  }
  return held
}

/**
 * The last files and typed numbers, so that a mistake is easy to find and to take back. `left` is how many numbers each of them still
 * holds: the ones that count, and the ones under a newer file or typed set, which return when that one is taken back.
 */
export function listImports(ctx: Ctx) {
  guard(ctx, 'view', 'read')
  const under = heldBelow(ctx)
  return ctx.db
    .all<Row>(
      `SELECT r.*, a.platform, a.handle, (SELECT count(*) FROM metric_points p WHERE p.run=r.id AND p.brand_id=r.brand_id) AS top
       FROM (${LISTED}) r LEFT JOIN accounts a ON a.id=r.scope ORDER BY r.id DESC`,
      ctx.brand,
    )
    .map((r) => ({ id: r.id as number, typed: r.source === 'typed', name: r.note as string, at: r.started_at as number, platform: r.platform as string | null, handle: r.handle as string | null, ads: adsIn(r.scope), ...json<{ values?: number; replaced?: number; from?: Day; to?: Day; by?: Stamp; kind?: string; undone?: number }>(r.counts, {}), left: r.top + (under.get(r.id) ?? 0) }))
}

/**
 * Takes back a file or typed numbers. What was there before returns, unless something newer was read or typed since then. The answer counts
 * the numbers that are different now, and how many of them have their older value again.
 */
export function undoImport(ctx: Ctx, id: number): { removed: number; restored: number } {
  guard(ctx, 'create', 'metrics.write')
  const run = ctx.db.get<Row>("SELECT * FROM sync_runs WHERE id=? AND source IN ('file','typed') AND brand_id=?", id, ctx.brand) ?? fail(404, 'This import is not here any more.', {}, 'missing')
  const about = json<{ campaigns?: string[]; post?: string }>(run.counts, {})
  const campaigns = new Set(about.campaigns)
  let removed = 0
  let restored = 0
  ctx.db.tx(() => {
    const all = memories(ctx)
    const before = new Map(all.find((m) => m.name === memory(id))?.rows.map((r) => [spot(r), r]))
    const mine = ctx.db.all<Row>('SELECT * FROM metric_points WHERE brand_id=? AND run=?', ctx.brand, id)
    ctx.db.run('DELETE FROM metric_points WHERE brand_id=? AND run=?', ctx.brand, id)
    for (const r of mine) {
      const back = before.get(spot(r))
      if (back) ctx.db.run('INSERT INTO metric_points (brand_id, subject, subject_id, account_id, metric, kind, day, value, source, run, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ctx.brand, back.subject, back.subject_id, back.account_id, back.metric, back.kind, back.day, back.value, back.source, back.run, back.read_at)
      if (back && alike(back, r)) continue
      removed++
      if (back) restored++
      if (r.subject === 'campaign') campaigns.add(r.subject_id)
    }
    ctx.db.run('DELETE FROM settings WHERE brand_id=? AND name=?', ctx.brand, memory(id))
    // A later file may have taken over numbers of this one. When that file is undone too, the numbers from before both have to return.
    for (const m of all) {
      if (m.name === memory(id) || !m.rows.some((r) => r.run === id)) continue
      const rows = m.rows.flatMap((r) => (r.run === id ? (before.get(spot(r)) ?? []) : [r]))
      ctx.db.run('UPDATE settings SET value=? WHERE brand_id=? AND name=?', JSON.stringify(rows), ctx.brand, m.name)
    }
    ctx.db.run('DELETE FROM metric_coverage WHERE brand_id=? AND source=?', ctx.brand, `${run.source}:${id}`)
    ctx.db.run('UPDATE sync_runs SET counts=? WHERE id=?', JSON.stringify({ ...json(run.counts, {}), undone: ctx.now }), id)
    for (const target of targetsOf(ctx, run.scope, { ...about, campaigns: [...campaigns] }))
      audit(ctx, run.source === 'typed' ? 'metrics.typed_undone' : 'metrics.import_undone', target, run.source === 'typed' ? '' : run.note, { removed, restored })
    touch(ctx, 'metrics')
  })
  return { removed, restored }
}

/** An empty file with the right columns. Days or posts are filled in already, so only the numbers have to be typed or pasted. */
export function template(ctx: Ctx, input: { accountId: string; kind: 'days' | 'posts'; lang: 'en' | 'id' }): { name: string; csv: string } {
  guard(ctx, 'view', 'read')
  const account = accountsOf(ctx).find((a) => a.id === input.accountId) ?? fail(404, 'This account does not belong to this brand.', {}, 'missing')
  const w = (text: string) => word(text, input.lang)
  const known = (keys: MetricKey[]) => keys.filter((k) => METRICS[k].sum !== 'ratio' && reports(account.platform, k) && !['interactions', 'growth'].includes(k))
  // The name says whose numbers these are, so the filled file finds its account by itself.
  const file = (what: string) => `${account.platform}-${plainHandle(account)}-${w(what)}.csv`.replace(/\s+/g, '-')
  const title = (k: MetricKey) => w(METRICS[k].label) + (METRICS[k].unit === 'ms' ? ` (${w('hours')})` : METRICS[k].unit === 'percent' ? ' (%)' : '')
  const today = dayOf(ctx.now)
  if (input.kind === 'days') {
    const keys = known(ACCOUNT_KEYS)
    return { name: file('per day'), csv: toCsv([[w('Date'), ...keys.map(title)], ...daysFrom(addDays(today, -28), addDays(today, -1)).map((d) => [d, ...keys.map(() => null)])]) }
  }
  const keys = known(POST_KEYS)
  const posts = ctx.db.all<Row>("SELECT title, live_at, live_url FROM posts WHERE brand_id=? AND account_id=? AND delivery='live' AND live_at IS NOT NULL AND deleted_at IS NULL ORDER BY live_at DESC LIMIT 200", ctx.brand, account.id)
  return { name: file('posts'), csv: toCsv([[w('Link'), w('Title'), w('Live since'), ...keys.map(title)], ...posts.map((p) => [p.live_url, p.title, `${dayOf(p.live_at)} ${clockOf(p.live_at)}`, ...keys.map(() => null)])]) }
}
