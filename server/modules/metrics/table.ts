import { check } from '../../core/errors.ts'
import { sortOf } from '../../core/probe.ts'
import { isMetric } from '../../../shared/metrics.ts'
import { MOST, decodeText, isBlank, readCsv, readDate } from '../../../shared/csv.ts'
import type { ImportPreview, ImportSettings, Role, TimeUnit } from '../../../shared/imports.ts'
import { isZip, readXlsx } from './xlsx.ts'

/** From a file that somebody downloaded to a table: where it starts, and what its columns mean. */
export const LARGEST = 8 * 1024 * 1024

/** No name of a column is longer than this, so a long text costs nothing. */
const simple = (text: string) => text.slice(0, 120).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9%]+/g, ' ').trim()

/** Names of columns in the exports of the networks and in our own template, in English and Indonesian. */
const NAMES: [Role, RegExp][] = [
  ['day', /^(date|day|tanggal|tgl|hari|tanggal data|data date)$/],
  ['link', /^(permalink|link|url|video link|post link|update link|tautan|link posting|tautan video|link video|tautan posting|permalink url)$/],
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
  // YouTube Studio gives no clicks, only this rate next to the impressions.
  ['ctr', /^((impressions )?click through rate|ctr|rasio klik tayang( tayangan)?( thumbnail)?)( %)?$/],
]

export function guessRole(name: string, platform: string): Role {
  const clean = simple(name)
  if (!clean) return 'skip'
  // In the files of YouTube Studio this column holds the difference and not the number of subscribers.
  if (platform === 'youtube' && /^(subscribers|subscriber)$/.test(clean)) return 'growth'
  return NAMES.find(([, pattern]) => pattern.test(clean))?.[0] ?? 'skip'
}
export const guessUnit = (name: string): TimeUnit => (/hour|jam|\bh\b/i.test(name) ? 'h' : /minute|menit|\bmin\b/i.test(name) ? 'min' : /milli|\bms\b/i.test(name) ? 'ms' : 's')

/**
 * Meta writes one small table per number under each other: a title, then "Date, Primary", then the days. They are put side by side
 * here, so that such a file looks like every other one. The title names the number, unless the column has a name that says more.
 */
export function unstack(rows: string[][]): string[][] {
  const heads = rows.map((r, i) => (i > 0 && guessRole(r[0] ?? '', '') === 'day' && r.filter(Boolean).length === 2 && rows[i - 1].filter(Boolean).length === 1 ? i : -1)).filter((i) => i > 0)
  if (!heads.length || heads.length > MOST.columns) return rows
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

export type Table = { sheets: string[]; sheet: string; rows: string[][] }
export function tableOf(bytes: Buffer, sheet: string): Table {
  const tidy = (rows: string[][]) => {
    check(rows.length <= MOST.rows, 'This file is too large. Export a shorter period.', 413)
    return unstack(rows)
  }
  check(bytes.length > 0, 'This file is empty.')
  check(bytes.length <= LARGEST, 'This file is too large. Export a shorter period.', 413)
  if (isZip(bytes)) {
    const book = readXlsx(bytes)
    const name = book.sheets.includes(sheet) ? sheet : bestSheet(book)
    return { sheets: book.sheets, sheet: name, rows: tidy(book.read(name)) }
  }
  check(!bytes.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])), 'This is an old Excel file. Save it as .xlsx or as CSV first.')
  const sort = sortOf(bytes)
  check(sort !== 'pdf', 'This is a PDF. Export the numbers as CSV or Excel.')
  check(sort !== 'film', 'This is a video. Export the numbers as CSV or Excel.')
  check(!sort, 'This is a picture. Export the numbers as CSV or Excel.')
  return { sheets: [], sheet: '', rows: tidy(readCsv(decodeText(bytes))) }
}

const isKnown = (cell: string) => guessRole(cell, '') !== 'skip' || !!adRole(cell)
/** Workbooks often start with a page of notes. The sheet with the most columns that we know wins, then the longest one. */
function bestSheet(book: { sheets: string[]; read: (name: string) => string[][] }): string {
  const [first] = book.sheets.slice(0, 20).map((name) => {
    const rows = unstack(book.read(name))
    return { name, known: rows.length > 1 ? rows[headerOf(rows, isKnown)].filter(isKnown).length : -1, size: rows.length }
  }).sort((a, b) => b.known - a.known || b.size - a.size)
  return first?.name ?? ''
}

/** The first row in which several cells are names that we know. A report often starts with a title and a period. */
export function headerOf(rows: string[][], known: (cell: string) => boolean): number {
  let best = 0
  let points = 0
  rows.slice(0, 30).forEach((row, i) => {
    const found = row.filter(known).length
    if (found > points) (best = i), (points = found)
  })
  if (points) return best
  // No name is known. The header is then the first row with as many cells as most rows.
  const width = Math.max(...rows.slice(0, 30).map((r) => r.filter(Boolean).length))
  return Math.max(0, rows.findIndex((r) => r.filter(Boolean).length === width))
}

/* ---- What the columns mean ---- */

/** “Clicks (all)” are not “Clicks (destination)”, so for ads the words in brackets count. A currency behind the name does not. */
const adName = (text: string) => text.slice(0, 120).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/ (idr|usd)$/, '')

/**
 * Names of columns in the files of the ads managers of Meta, TikTok, Google and Shopee, in English and Indonesian. A file can have
 * several kinds of clicks and of orders, so the best one stands first: taps on the link before all taps, purchases before “conversions”.
 */
const AD_NAMES: [Role, RegExp[]][] = [
  ['day', [/^(day|by day|date|stat time day|hari|per hari|berdasarkan hari|tanggal)$/]],
  ['start', [/^(reporting starts|awal pelaporan|mulai pelaporan|pelaporan dimulai)$/]],
  ['end', [/^(reporting ends|akhir pelaporan|selesai pelaporan|pelaporan berakhir)$/]],
  ['campaign', [/^(campaign|campaign name|kampanye|nama kampanye)$/]],
  ['adset', [/^(ad ?set|ad ?set name|ad ?group|ad ?group name|set iklan|nama set iklan|grup iklan|nama grup iklan)$/]],
  ['ad', [/^(ads?|ads? name|iklan|nama iklan)$/]],
  ['currency', [/^(currency|currency code|mata uang|kode mata uang)$/]],
  ['impressions', [/^(impressions?|impr|impresi|tayangan|tayangan iklan|dilihat|iklan dilihat|jumlah dilihat)$/]],
  ['clicks', [/^(link clicks|klik tautan|klik link)$/, /^(clicks destination|klik tujuan|outbound clicks|klik keluar)$/, /^(clicks?|klik|jumlah klik)$/, /^(clicks all|klik semua)$/]],
  ['est_orders', [/^((website )?purchases|pembelian( di situs web| situs web)?|(total |website )?complete payments?|(total )?pembayaran selesai|orders|pesanan)$/, /^(conversions?|konversi|jumlah konversi)$/]],
  ['est_sales', [/^((website )?purchases? conversion value|nilai konversi pembelian( di situs web| situs web)?|total (purchase|complete payment) value|(total )?nilai pembelian|total nilai pembayaran selesai)$/, /^((total )?conv(ersion)? value|nilai konv(ersi)?|gmv|omzet( penjualan)?|penjualan|sales)$/]],
]
export const adRole = (name: string): Role | undefined => AD_NAMES.find(([, ranks]) => ranks.some((names) => names.test(adName(name))))?.[0]
export function guessAdRoles(heads: string[]): Role[] {
  const names = heads.map(adName)
  const out: Role[] = heads.map(() => 'skip')
  for (const [role, ranks] of AD_NAMES) {
    const at = ranks.map((rank) => names.findIndex((name) => rank.test(name))).find((i) => i >= 0)
    if (at !== undefined) out[at] = role
  }
  return out
}

/** What each column means: what a person said, or else what its name says. Every meaning has one column. */
export function readRoles(guessed: Role[], wished: ImportSettings['roles'] | undefined, allowed: Set<Role>) {
  const roles: Record<string, Role> = {}
  guessed.forEach((guess, i) => {
    const role = (wished?.[i] ?? guess) as Role
    check(role === 'skip' || allowed.has(role) || isMetric(role), 'This column cannot be used here.')
    roles[i] = allowed.has(role) ? role : 'skip'
  })
  const used = Object.values(roles).filter((r) => r !== 'skip')
  check(new Set(used).size === used.length, 'Two columns have the same meaning. Leave one of them out.')
  const column = (role: Role) => Number(Object.keys(roles).find((i) => roles[i] === role) ?? -1)
  return {
    roles,
    column,
    cell: (row: string[], role: Role) => (column(role) < 0 ? '' : (row[column(role)] ?? '')),
    metrics: Object.keys(roles).filter((i) => isMetric(roles[i])).map(Number),
  }
}

/** The names of the columns and the rows under them. */
export function bodyOf(rows: string[][], header: number): { heads: string[]; body: string[][] } {
  const body = rows.slice(header + 1).filter((r) => r.length > 1 || !!r[0])
  const width = Math.min(60, Math.max(rows[header].length, ...body.slice(0, 50).map((r) => r.length)))
  return { heads: Array.from({ length: width }, (_, i) => rows[header][i] ?? ''), body }
}
export const columnsOf = (heads: string[], body: string[][], roles: Record<string, Role>): ImportPreview['columns'] =>
  heads.map((name, index) => ({ index, name, samples: body.map((r) => r[index] ?? '').filter((v) => !isBlank(v)).slice(0, 3).map((v) => asSeen(v, roles[index])), role: roles[index] }))

/** Excel keeps a date as a number of days. People know 19 December, not 46375. */
function asSeen(text: string, role: Role): string {
  const read = ['day', 'posted', 'start', 'end'].includes(role) && /^\s*\d{5}([.,]\d+)?\s*$/.test(text) ? readDate(text, 'dmy') : null
  return read ? [read.day, read.clock].filter(Boolean).join(' ') : text
}

/** What is wrong with a file. Each thing is said once, with how often it happens. */
export function problemsOf() {
  const found = new Map<string, ImportPreview['problems'][number]>()
  return {
    problem(text: string, vars?: Record<string, string | number>): string {
      const key = text + JSON.stringify(vars ?? '')
      const old = found.get(key)
      if (old) old.n++
      else found.set(key, { text, ...(vars ? { vars } : {}), n: 1 })
      return text
    },
    list: () => [...found.values()].sort((a, b) => b.n - a.n).slice(0, 12),
  }
}
