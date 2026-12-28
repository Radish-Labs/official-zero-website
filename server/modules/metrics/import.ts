import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { isAgent, stampOf } from '../../core/actor.ts'
import { check, fail } from '../../core/errors.ts'
import { json, type Row } from '../../core/db.ts'
import { METRICS, isMetric, type MetricKey } from '../../../shared/metrics.ts'
import { ACCOUNT_KEYS, POST_KEYS } from '../../../shared/analytics.ts'
import { dateOrder, dayIn, decimalMark, decodeText, isBlank, momentIn, readCsv, readDate, readDuration, readNumber, toCsv } from '../../../shared/csv.ts'
import type { ImportPreview, ImportResult, ImportSettings, Role, TimeUnit } from '../../../shared/imports.ts'
import { addDays, clockOf, dayOf, daysFrom, isDay, type Day } from '../../../shared/time.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { Stamp } from '../../../shared/types.ts'
import { isReported, savePoints, saveCoverage, type Point } from './facade.ts'
import { reports } from './grid.ts'
import { assign, type Known } from './match.ts'
import { accountsOf, type AccountRow } from './scope.ts'
import { isZip, readXlsx } from './xlsx.ts'
import { word } from './words.ts'

/**
 * Numbers from a file that somebody downloaded at a network. Nothing is saved before a person saw the preview, a cell without a
 * number stays unknown, and importing the same file twice changes nothing.
 */
export const LARGEST = 8 * 1024 * 1024
const MOST_ROWS = 20_000

const simple = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9%]+/g, ' ').trim()

/** Names of columns in the exports of the networks and in our own template, in English and Indonesian. */
const NAMES: [Role, RegExp][] = [
  ['day', /^(date|day|tanggal|tgl|hari|tanggal data|data date)$/],
  ['link', /^(permalink|link|url|video link|post link|tautan|link posting|tautan video|link video|tautan posting|permalink url)$/],
  ['id', /^(post id|video id|id posting|content id|id konten|id video|content|konten|media id)$/],
  ['posted', /^(publish time|post time|video publish time|posted|publish date|waktu publikasi|waktu terbit|waktu posting|tanggal (posting|publikasi|tayang|terbit|unggah|upload)|created time|time posted|live since|tayang sejak|waktu publikasi video)$/],
  ['title', /^(title|video title|description|caption|judul|judul video|keterangan|deskripsi|post|posting|name|nama)$/],
  ['account', /^(account username|username|account|akun|nama pengguna akun|account name|page name|nama halaman|nama akun)$/],
  ['reach', /^(reach|jangkauan|accounts reached|akun yang dijangkau|unique viewers|unique video viewers|penonton unik|viewers|penonton|reached audience|(facebook|instagram|page|content) (reach|viewers)|jangkauan (facebook|instagram|halaman))$/],
  ['views', /^((total |video |content |reels |facebook |instagram |page |post )?views|tayangan( video)?|total tayangan|penayangan( video)?|total penayangan|jumlah tayangan|jumlah penayangan|3 second views)$/],
  ['plays', /^(plays|engaged views|initial plays|pemutaran|penayangan aktif|video starts)$/],
  ['impressions', /^(impressions|impresi|total impressions|total impresi|tayangan thumbnail|impressions total)$/],
  ['likes', /^((total |post )?(likes|reactions|suka|reaksi)|likes and reactions|suka dan reaksi|jumlah suka)$/],
  ['comments', /^((total |post )?(comments|komentar)|comments added|jumlah komentar|replies|balasan)$/],
  ['shares', /^((total |post )?(shares|dibagikan|bagikan)|berbagi|jumlah dibagikan|reposts|kali dibagikan)$/],
  ['saves', /^((total |post )?(saves|saved|favorites|favorit|simpan|disimpan)|jumlah disimpan|kali disimpan)$/],
  ['interactions', /^((total |content |post )?(interactions|engagements|engagement|interaksi)|interaksi konten|reactions comments and shares|content interactions)$/],
  ['clicks', /^((total )?(link clicks|clicks|klik link|klik tautan|klik)|facebook link clicks|instagram link clicks|website clicks)$/],
  ['watch_ms', /^((total )?(watch time|play time|time watched)|(total )?waktu (tonton|menonton|tayang)( video)?|total time watched|minutes viewed)$/],
  ['completions', /^(completions|completed views|watched to the end|ditonton sampai selesai|full video views)$/],
  ['retention', /^(average percentage viewed %?|average percentage viewed|persentase rata rata ditonton|rata rata persentase ditonton|average share watched|rata rata bagian yang ditonton)$/],
  ['follows', /^(new followers|follows|pengikut baru|subscribers gained|new subscribers|subscriber baru|(facebook|instagram|page) follows|daily new followers|mengikuti)$/],
  ['unfollows', /^(unfollows|unfollowed|lost followers|subscribers lost|berhenti mengikuti|pengikut hilang|daily lost followers)$/],
  ['growth', /^(net followers|follower growth|net follows|difference in followers from previous day|pertumbuhan pengikut|net new followers|selisih pengikut dari hari sebelumnya)$/],
  ['followers', /^((total |lifetime )?(followers|pengikut|subscribers|subscriber)|jumlah pengikut|total pengikut)$/],
  ['profile_visits', /^((instagram |facebook |page )?(profile visits|profile views|page visits|visits)|facebook visits|kunjungan profil|kunjungan halaman|tampilan profil|profile and page visits)$/],
]

export function guessRole(name: string, platform: string): Role {
  const clean = simple(name)
  if (!clean) return 'skip'
  // In the files of YouTube Studio this column holds the difference and not the number of subscribers.
  if (platform === 'youtube' && /^(subscribers|subscriber)$/.test(clean)) return 'growth'
  return NAMES.find(([, pattern]) => pattern.test(clean))?.[0] ?? 'skip'
}
const guessUnit = (name: string): TimeUnit => (/hour|jam|\bh\b/i.test(name) ? 'h' : /minute|menit|\bmin\b/i.test(name) ? 'min' : /milli|\bms\b/i.test(name) ? 'ms' : 's')

/* ---- From a file to a table ---- */

/**
 * Meta writes one small table per number under each other: a title, then "Date, Primary", then the days. They are put side by side
 * here, so that such a file looks like every other one. The title names the number, unless the column has a name that says more.
 */
export function unstack(rows: string[][]): string[][] {
  const heads = rows.map((r, i) => (i > 0 && guessRole(r[0] ?? '', '') === 'day' && r.filter(Boolean).length === 2 && rows[i - 1].filter(Boolean).length === 1 ? i : -1)).filter((i) => i > 0)
  if (!heads.length) return rows
  const names = heads.map((i) => (guessRole(rows[i][1] ?? '', '') === 'skip' ? rows[i - 1].find(Boolean)! : rows[i][1]))
  const byDay = new Map<string, string[]>()
  heads.forEach((head, n) => {
    const end = n + 1 < heads.length ? heads[n + 1] - 1 : rows.length
    for (const row of rows.slice(head + 1, end)) {
      if (!row[0]) continue
      if (!byDay.has(row[0])) byDay.set(row[0], Array(heads.length).fill(''))
      byDay.get(row[0])![n] = row[1] ?? ''
    }
  })
  return [['Date', ...names], ...[...byDay].map(([day, values]) => [day, ...values])]
}

function tableOf(bytes: Buffer, sheet: string): { sheets: string[]; sheet: string; rows: string[][] } {
  check(bytes.length > 0, 'This file is empty.')
  check(bytes.length <= LARGEST, 'This file is too large. Export a shorter period.', 413)
  if (isZip(bytes)) {
    const book = readXlsx(bytes)
    const name = book.sheets.includes(sheet) ? sheet : bestSheet(book)
    return { sheets: book.sheets, sheet: name, rows: unstack(book.read(name)) }
  }
  const starts = (...marks: number[]) => marks.every((m, i) => bytes[i] === m)
  check(!starts(0xd0, 0xcf, 0x11, 0xe0), 'This is an old Excel file. Save it as .xlsx or as CSV first.')
  check(!starts(0x25, 0x50, 0x44, 0x46), 'This is a PDF. Export the numbers as CSV or Excel.')
  return { sheets: [], sheet: '', rows: unstack(readCsv(decodeText(bytes))) }
}

/** Workbooks often start with a page of notes. The sheet with the most columns that we know wins, then the longest one. */
function bestSheet(book: { sheets: string[]; read: (name: string) => string[][] }): string {
  const [first] = book.sheets.slice(0, 20).map((name) => {
    const rows = unstack(book.read(name))
    return { name, known: rows.length > 1 ? rows[headerOf(rows, '')].filter((c) => guessRole(c, '') !== 'skip').length : -1, size: rows.length }
  }).sort((a, b) => b.known - a.known || b.size - a.size)
  return first?.name ?? ''
}

/** The first row in which several cells are names that we know. A report often starts with a title and a period. */
function headerOf(rows: string[][], platform: string): number {
  let best = 0
  let points = 0
  rows.slice(0, 30).forEach((row, i) => {
    const known = row.filter((c) => guessRole(c, platform) !== 'skip').length
    if (known > points) (best = i), (points = known)
  })
  if (points) return best
  // No name is known. The header is then the first row with as many cells as most rows.
  const width = Math.max(...rows.slice(0, 30).map((r) => r.filter(Boolean).length))
  return Math.max(0, rows.findIndex((r) => r.filter(Boolean).length === width))
}

/** The live posts of an account, as far as a row can talk about them. */
const livePosts = (ctx: Ctx, account: AccountRow): Known[] =>
  ctx.db
    .all<Row>("SELECT id, title, caption, live_at, live_url, external_id FROM posts WHERE brand_id=? AND account_id=? AND delivery='live' AND live_at IS NOT NULL AND deleted_at IS NULL", ctx.brand, account.id)
    .map((p) => ({ id: p.id as string, url: (p.live_url ?? '') as string, externalId: (p.external_id ?? '') as string, bornAt: p.live_at as number, title: p.title as string, caption: p.caption as string }))

/* ---- Reading, looking and saving ---- */

/** `points` are the numbers that are new or different, `old` the rows that they replace. */
type Ready = ImportPreview & { points: Point[]; old: Row[]; days: Day[] }

function work(ctx: Ctx, bytes: Buffer, name: string, wish: Partial<ImportSettings>): Ready {
  const accounts = accountsOf(ctx).filter((a) => !a.archived_at)
  check(accounts.length, 'Add a social account first. The numbers need a place to go.')
  const today = dayOf(ctx.now)
  const table = tableOf(bytes, wish.sheet ?? '')
  check(table.rows.length > 1, 'There are no rows in this file.')
  check(table.rows.length <= MOST_ROWS, 'This file is too large. Export a shorter period.', 413)
  const unsure: ImportPreview['unsure'] = []

  let account = accounts.find((a) => a.id === wish.accountId)
  check(!wish.accountId || account, 'This account does not belong to this brand.', 404, {}, 'missing')
  const hint = account?.platform ?? guessPlatform(name, table.rows, accounts)
  const header = wish.header !== undefined && wish.header >= 0 && wish.header < table.rows.length ? wish.header : headerOf(table.rows, hint)
  const heads = table.rows[header]
  const body = table.rows.slice(header + 1).filter((r) => r.length > 1 || !!r[0])
  const width = Math.min(60, Math.max(heads.length, ...body.slice(0, 50).map((r) => r.length)))
  const guessed = Array.from({ length: width }, (_, i) => guessRole(heads[i] ?? '', hint))
  // Two columns can have the same meaning in a file. The first one counts until a person says otherwise.
  guessed.forEach((role, i) => role !== 'skip' && guessed.indexOf(role) !== i && (guessed[i] = 'skip'))
  const kind = wish.kind ?? (guessed.some((r) => ['link', 'id', 'posted'].includes(r)) || (!guessed.includes('day') && guessed.includes('title')) ? 'posts' : 'days')
  const allowed = new Set<Role>(['skip', 'day', 'link', 'id', 'title', 'posted', 'account', ...(kind === 'days' ? ACCOUNT_KEYS : POST_KEYS)])
  const roles: Record<string, Role> = {}
  for (let i = 0; i < width; i++) {
    const role = (wish.roles?.[i] ?? guessed[i]) as Role
    check(role === 'skip' || allowed.has(role) || isMetric(role), 'This column cannot be used here.')
    roles[i] = allowed.has(role) ? role : 'skip'
  }
  const used = Object.values(roles).filter((r) => r !== 'skip')
  check(new Set(used).size === used.length, 'Two columns have the same meaning. Leave one of them out.')
  const column = (role: Role) => Number(Object.keys(roles).find((i) => roles[i] === role) ?? -1)
  const cell = (row: string[], role: Role) => (column(role) < 0 ? '' : (row[column(role)] ?? ''))
  const metrics = Object.keys(roles).filter((i) => isMetric(roles[i])).map(Number)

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
  const problems = new Map<string, { text: string; vars?: Record<string, string | number>; n: number }>()
  const problem = (text: string, vars?: Record<string, string | number>) => {
    const key = text + JSON.stringify(vars ?? '')
    const found = problems.get(key)
    if (found) found.n++
    else problems.set(key, { text, ...(vars ? { vars } : {}), n: 1 })
    return text
  }
  if (!metrics.length || (kind === 'days' ? column('day') < 0 : ['link', 'id', 'title', 'posted'].every((r) => column(r as Role) < 0))) unsure.push('columns')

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
      const read = column('day') < 0 ? null : readDate(text, settings.order, today)
      // A day is the day of the network. Only a moment with its own offset has to be placed on the calendar first.
      out.day = read && (read.zone !== null && read.clock ? dayIn(settings.zone, momentIn(settings.zone, read.day, read.clock, read.zone)) : read.day)
      if (!out.day) out.problem = problem(column('day') < 0 ? 'No column has the day yet.' : 'This is not a date.')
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
      if (isReported(ctx, point)) problem('{column}: {platform} reported this itself, so its number stays.', { column: heads[index] ?? '', platform: PLATFORMS[account!.platform as Platform]?.name ?? account!.platform })
      else points.set(`${subjectId} ${metric} ${out.day}`, point)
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
  const old: Row[] = []
  const news = [...points.values()].filter((p) => {
    const row = placeOf(ctx, p)
    if (!row) return true
    if (Math.abs(row.value - p.value) < 1e-6) return counts.same++, false
    counts.replaced++
    old.push(row)
    return true
  })
  counts.values = points.size
  const all = [...points.values()].map((p) => p.day).sort()
  const looks = guessPlatform(name, table.rows, accounts)
  if (account && looks && looks !== account.platform) problem('This file looks like one from {platform}. Check that you chose the right account.', { platform: PLATFORMS[looks as Platform]?.name ?? looks })
  return {
    file: { name, sheets: table.sheets, rows: body.length },
    settings,
    unsure,
    columns: Array.from({ length: width }, (_, i) => ({ index: i, name: heads[i] ?? '', samples: body.map((r) => r[i] ?? '').filter((v) => !isBlank(v)).slice(0, 3).map((v) => asSeen(v, roles[i])), role: roles[i] })),
    rows,
    counts,
    problems: [...problems.values()].sort((a, b) => b.n - a.n).slice(0, 12),
    span: all.length ? { from: all[0], to: all.at(-1)! } : null,
    points: news,
    old,
    days: [...days].sort(),
  }
}

/** Excel keeps a date as a number of days. People know 19 December, not 46375. */
function asSeen(text: string, role: Role): string {
  const read = (role === 'day' || role === 'posted') && /^\s*\d{5}([.,]\d+)?\s*$/.test(text) ? readDate(text, 'dmy') : null
  return read ? [read.day, read.clock].filter(Boolean).join(' ') : text
}

const plainHandle = (a: AccountRow) => a.handle.replace(/^@/, '').toLowerCase()
function guessPlatform(name: string, rows: string[][], accounts: AccountRow[]): string {
  const text = (name + ' ' + rows.slice(0, 12).flat().join(' ')).toLowerCase()
  const marks: [string, RegExp][] = [['youtube', /youtu|table data|chart data|subscribers|average view duration/], ['tiktok', /tiktok|video views|total play time/], ['instagram', /instagram|permalink.*saves|ig reel/], ['facebook', /facebook|fb\.com|page name/], ['shopee', /shopee/], ['threads', /threads/], ['linkedin', /linkedin/]]
  return marks.find(([platform, pattern]) => pattern.test(text) && accounts.some((a) => a.platform === platform))?.[0] ?? ''
}

export function previewImport(ctx: Ctx, bytes: Buffer, name: string, wish: Partial<ImportSettings> = {}): ImportPreview {
  guard(ctx, 'create', 'metrics.write')
  const { points: _points, old: _old, days: _days, ...preview } = work(ctx, bytes, name.slice(0, 120), wish)
  return preview
}

export function saveImport(ctx: Ctx, bytes: Buffer, name: string, settings: ImportSettings): ImportResult {
  guard(ctx, 'create', 'metrics.write')
  const ready = work(ctx, bytes, name.slice(0, 120), settings)
  check(ready.settings.accountId, 'Choose the account that these numbers belong to.')
  check(ready.counts.values, 'There is nothing to import in this file.')
  check(ready.points.length, 'All of these numbers are already here.')
  const account = accountsOf(ctx).find((a) => a.id === ready.settings.accountId)!
  const { counts, span } = ready
  const run = ctx.db.tx(() => {
    audit(ctx, 'metrics.imported', { type: 'account', id: account.id, name: account.handle }, ready.file.name, { values: ready.points.length, replaced: counts.replaced })
    return bringIn(ctx, 'file', { accountId: account.id, name: ready.file.name, part: counts.left > 0, about: { rows: counts.ready, left: counts.left, kind: ready.settings.kind, ...span }, points: ready.points, old: ready.old, days: ready.settings.kind === 'days' ? ready.days : [] })
  })
  return { run, values: ready.points.length, replaced: counts.replaced, rows: counts.ready, span }
}

/* ---- What came by hand: files and typed numbers ---- */

/** The number that already stands where this one wants to go. */
export const placeOf = (ctx: Ctx, p: Point): Row | undefined =>
  ctx.db.get<Row>('SELECT subject, subject_id, account_id, metric, kind, day, value, source, run, read_at FROM metric_points WHERE subject=? AND subject_id=? AND metric=? AND kind=? AND day=? AND brand_id=?', p.subject, p.subjectId, p.metric, p.kind, p.day, ctx.brand)

/** A file, or the numbers that somebody typed at once, stay together with who gave them and what they replaced, so they can be taken back as one. */
export function bringIn(ctx: Ctx, kind: 'file' | 'typed', set: { accountId: string; name: string; part?: boolean; about: object; points: Point[]; old: Row[]; days: Day[] }): number {
  ctx.db.run(
    'INSERT INTO sync_runs (source, scope, brand_id, started_at, ended_at, state, note, counts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    kind, set.accountId, ctx.brand, ctx.now, ctx.now, set.part ? 'part' : 'ok', set.name, JSON.stringify({ values: set.points.length, replaced: set.old.length, ...set.about, by: stampOf(ctx.actor) }),
  )
  const run = ctx.db.get<{ id: number }>('SELECT max(id) AS id FROM sync_runs WHERE brand_id=?', ctx.brand)!.id
  savePoints(ctx, kind === 'file' ? 'file' : isAgent(ctx.actor) ? 'assistant' : 'person', set.points, run)
  remember(ctx, run, set.old)
  if (set.days.length) saveCoverage(ctx, set.accountId, `${kind}:${run}`, set.days.map((day) => ({ day, part: day >= dayOf(ctx.now) })))
  touch(ctx, 'metrics')
  return run
}

/* What they replaced is kept for 90 days, so that undoing them brings the older numbers back. */
const memory = (run: number) => `undo:${run}`
const remember = (ctx: Ctx, run: number, rows: Row[]) => {
  ctx.db.run("DELETE FROM settings WHERE brand_id=? AND name GLOB 'undo:*' AND updated_at<?", ctx.brand, ctx.now - 90 * 86_400_000)
  if (rows.length) ctx.db.run('INSERT INTO settings (brand_id, name, value, updated_at) VALUES (?, ?, ?, ?)', ctx.brand, memory(run), JSON.stringify(rows), ctx.now)
}

/** The last files and typed numbers, so that a mistake is easy to find and to take back. */
export function listImports(ctx: Ctx) {
  guard(ctx, 'view', 'read')
  return ctx.db
    .all<Row>(
      `SELECT r.*, a.platform, a.handle, (SELECT count(*) FROM metric_points p WHERE p.run=r.id AND p.brand_id=r.brand_id) AS left
       FROM (SELECT *, row_number() OVER (PARTITION BY source ORDER BY id DESC) AS place FROM sync_runs WHERE source IN ('file','typed') AND brand_id=?) r
       LEFT JOIN accounts a ON a.id=r.scope WHERE r.place<=30 ORDER BY r.id DESC`,
      ctx.brand,
    )
    .map((r) => ({ id: r.id as number, typed: r.source === 'typed', name: r.note as string, at: r.started_at as number, platform: r.platform as string, handle: r.handle as string, ...json<{ values?: number; replaced?: number; from?: Day; to?: Day; by?: Stamp; kind?: string; undone?: number }>(r.counts, {}), left: r.left as number }))
}

/** Takes back a file or typed numbers. What they replaced returns, unless something newer was read or typed since then. */
export function undoImport(ctx: Ctx, id: number): { removed: number; restored: number } {
  guard(ctx, 'create', 'metrics.write')
  const run = ctx.db.get<Row>("SELECT * FROM sync_runs WHERE id=? AND source IN ('file','typed') AND brand_id=?", id, ctx.brand) ?? fail(404, '{what} is not here any more.', { what: 'This import' }, 'missing')
  const spot = (r: Row) => [r.subject, r.subject_id, r.metric, r.kind, r.day].join(' ')
  let removed = 0
  let restored = 0
  ctx.db.tx(() => {
    const all = ctx.db.all<{ name: string; value: string }>("SELECT name, value FROM settings WHERE brand_id=? AND name GLOB 'undo:*'", ctx.brand)
    const mine = json<Row[]>(all.find((m) => m.name === memory(id))?.value, [])
    removed = ctx.db.run('DELETE FROM metric_points WHERE brand_id=? AND run=?', ctx.brand, id)
    for (const r of mine)
      restored += ctx.db.run('INSERT OR IGNORE INTO metric_points (brand_id, subject, subject_id, account_id, metric, kind, day, value, source, run, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ctx.brand, r.subject, r.subject_id, r.account_id, r.metric, r.kind, r.day, r.value, r.source, r.run, r.read_at)
    ctx.db.run('DELETE FROM settings WHERE brand_id=? AND name=?', ctx.brand, memory(id))
    // A later file may have replaced numbers of this one. When that file is undone too, the numbers from before both have to return.
    for (const m of all) {
      if (m.name === memory(id) || !m.value.includes(`"run":${id},`)) continue
      const rows = json<Row[]>(m.value, []).flatMap((r) => (r.run === id ? mine.filter((x) => spot(x) === spot(r)) : [r]))
      ctx.db.run('UPDATE settings SET value=? WHERE brand_id=? AND name=?', JSON.stringify(rows), ctx.brand, m.name)
    }
    ctx.db.run('DELETE FROM metric_coverage WHERE brand_id=? AND source=?', ctx.brand, `${run.source}:${id}`)
    ctx.db.run('UPDATE sync_runs SET counts=? WHERE id=?', JSON.stringify({ ...json(run.counts, {}), undone: ctx.now }), id)
    audit(ctx, run.source === 'typed' ? 'metrics.typed_undone' : 'metrics.import_undone', { type: 'account', id: run.scope, name: run.note }, '', { removed, restored })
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
