import { isDay, type Day } from './time.ts'

/**
 * Spreadsheet files, both ways. Files that people download open correctly in an Indonesian Excel; files that they bring come from
 * many programs, so reading them guesses carefully and never turns an empty cell into a zero.
 */
export type CellValue = string | number | null | undefined

/** What is read of a table that somebody brings. No network exports more, and everybody waits while a larger one is read. */
export const MOST = { rows: 20_000, columns: 200, letters: 1000 }

/** UTF-8 with a mark, semicolons and decimal commas: what Excel expects on an Indonesian computer. */
export function toCsv(rows: CellValue[][]): string {
  const cell = (value: CellValue): string => {
    if (value == null) return ''
    if (typeof value === 'number') return Number.isFinite(value) ? String(Math.round(value * 1e6) / 1e6).replace('.', ',') : ''
    // A text that starts like a formula would run in Excel, so it gets an apostrophe in front.
    const safe = /^[=+\-@\t\r]/.test(value) && !/^-?[\d.,]+$/.test(value) ? "'" + value : value
    return /[";\r\n]/.test(safe) || /^\s|\s$/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe
  }
  return '\ufeff' + rows.map((row) => row.map(cell).join(';')).join('\r\n') + '\r\n'
}

/** Meta writes some files as UTF-16. The mark at the start of the file says so. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  const text = new TextDecoder('utf-8').decode(bytes)
  return text.includes('\ufffd') ? new TextDecoder('windows-1252').decode(bytes) : text
}

/** Splits a text into rows. Quotes may hold separators, line breaks and doubled quotes. One row more than `MOST` says that there are too many. */
export function readCsv(text: string): string[][] {
  let source = text.replace(/^\ufeff/, '')
  let separator = ''
  const stated = source.match(/^"?sep=(.)"?\r?\n/i)
  if (stated) {
    separator = stated[1]
    source = source.slice(stated[0].length)
  }
  separator ||= guessSeparator(source)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endCell = () => {
    if (row.length < MOST.columns) row.push(cell.trim().slice(0, MOST.letters))
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (row.some(Boolean)) rows.push(row)
    row = []
  }
  for (let i = 0; i < source.length && rows.length <= MOST.rows; i++) {
    const c = source[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (source[i + 1] === '"') (cell += '"'), i++
      else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === separator) endCell()
    else if (c === '\n' || c === '\r') endRow()
    // Spaces in front of a cell do not belong to it, so a quote behind them still opens it.
    else if (cell || c.trim()) cell += c
  }
  endRow()
  return rows
}

function guessSeparator(text: string): string {
  const lines = text.slice(0, 100_000).split(/\r?\n/).filter((l) => l.trim()).slice(0, 20)
  let best = ','
  let points = 0
  for (const mark of [';', '\t', ',', '|']) {
    // Counts outside quotes. A real separator appears equally often in most lines.
    const counts = lines.map((line) => line.replace(/"(?:[^"]|"")*"/g, '').split(mark).length - 1)
    const usual = counts.filter((n) => n > 0).sort((a, b) => a - b)[Math.floor(counts.filter((n) => n > 0).length / 2)] ?? 0
    const score = usual ? counts.filter((n) => n === usual).length + Math.min(usual, 5) / 10 : 0
    if (score > points) (best = mark), (points = score)
  }
  return best
}

/** No number and no date is longer. */
const LONGEST = 80
const EMPTY = /^(?:-+|–|—|n\/?a|null|nan|none|tidak ada|\.\.\.)?$/i
export const isBlank = (text: string) => EMPTY.test(text.trim())

/** Which sign splits the decimals in a column. '' when nothing in the column shows it. */
export function decimalMark(values: string[]): '.' | ',' | '' {
  let dot = 0
  let comma = 0
  for (const raw of values) {
    const text = raw.replace(/[^\d.,]/g, '')
    if (!text) continue
    const lastDot = text.lastIndexOf('.')
    const lastComma = text.lastIndexOf(',')
    if (lastDot >= 0 && lastComma >= 0) lastDot > lastComma ? dot++ : comma++
    else if (lastDot >= 0) {
      if ((text.match(/\./g) ?? []).length > 1) comma++
      else if (text.length - lastDot !== 4 || /^0\./.test(text) || lastDot > 3) dot++
    } else if (lastComma >= 0) {
      if ((text.match(/,/g) ?? []).length > 1) dot++
      else if (text.length - lastComma !== 4 || /^0,/.test(text) || lastComma > 3) comma++
    }
  }
  return dot > comma ? '.' : comma > dot ? ',' : ''
}

/** Reads '1.234', '1,234.5', '12,3%', '4,2 rb' or '1.2K'. Null when the cell holds no number: a missing number is never zero. */
export function readNumber(raw: string, mark: '.' | ',' | '' = ''): number | null {
  if (raw.length > LONGEST || isBlank(raw)) return null
  const match = raw.trim().replace(/^(?:rp|idr|usd|\$)\s*/i, '').match(/^([-+−]?)\s*([\d.,\s\u00a0]*\d)\s*(%|k|rb|ribu|m|jt|juta|b|mlr|miliar)?$/i)
  if (!match) return null
  const unit = (match[3] ?? '').toLowerCase()
  let digits = match[2].replace(/[\s\u00a0]/g, '')
  const last = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','))
  let decimal: string = mark
  if (last < 0) decimal = ''
  else if (!mark) {
    const sign = digits[last]
    const other = sign === '.' ? ',' : '.'
    const several = digits.split(sign).length > 2
    // One sign with exactly three digits behind it splits thousands: numbers of people and clicks have no decimals.
    decimal = digits.includes(other) ? sign : several || (digits.length - last === 4 && !/^0[.,]/.test(digits) && !unit) ? other : sign
  }
  const thousands = decimal === '.' ? ',' : decimal === ',' ? '.' : ''
  if (thousands) digits = digits.split(thousands).join('')
  if (decimal) digits = digits.replace(decimal, '.')
  const n = Number(digits)
  if (!Number.isFinite(n)) return null
  const scale = /^(k|rb|ribu)$/.test(unit) ? 1e3 : /^(m|jt|juta)$/.test(unit) ? 1e6 : /^(b|mlr|miliar)$/.test(unit) ? 1e9 : unit === '%' ? 0.01 : 1
  const out = Math.round(n * scale * 1e6) / 1e6
  return match[1] && match[1] !== '+' ? -out : out
}

/** '0:12', '1:02:03', '12.5s' or '1h 3m' as milliseconds. A bare number uses `unit`. */
export function readDuration(raw: string, unit: 'ms' | 's' | 'min' | 'h' = 's', mark: '.' | ',' | '' = ''): number | null {
  if (raw.length > LONGEST || isBlank(raw)) return null
  const text = raw.trim().toLowerCase()
  const clock = text.match(/^(?:(\d+):)?(\d{1,3}):(\d{2})(?:[.,]\d+)?$/)
  if (clock) return ((Number(clock[1] ?? 0) * 60 + Number(clock[2])) * 60 + Number(clock[3])) * 1000
  const words = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(h|jam|m(?:in)?|menit|s(?:ec)?|dtk|detik)\b/g)]
  if (words.length && !words.map((w) => w[0]).reduce((rest, w) => rest.replace(w, ''), text).trim())
    return Math.round(words.reduce((sum, [, n, u]) => sum + Number(n.replace(',', '.')) * (/^(h|jam)$/.test(u) ? 3600_000 : /^m/.test(u) ? 60_000 : 1000), 0))
  const n = readNumber(raw, mark)
  return n === null ? null : Math.round(n * { ms: 1, s: 1000, min: 60_000, h: 3600_000 }[unit])
}

/* ---- Dates ---- */

export type DateOrder = 'dmy' | 'mdy' | 'ymd'
const MONTHS: Record<string, number> = {}
;[
  ['jan', 'january', 'januari'], ['feb', 'february', 'februari'], ['mar', 'march', 'maret'], ['apr', 'april'], ['may', 'mei'], ['jun', 'june', 'juni'],
  ['jul', 'july', 'juli'], ['aug', 'august', 'agu', 'ags', 'agustus'], ['sep', 'sept', 'september'], ['oct', 'october', 'okt', 'oktober'], ['nov', 'november'], ['dec', 'december', 'des', 'desember'],
].forEach((names, i) => names.forEach((name) => (MONTHS[name] = i + 1)))

export type ReadDate = { day: Day; clock: string | null; zone: number | null }
const pad = (n: number, size = 2) => String(n).padStart(size, '0')

/**
 * Reads one date, with a time and an offset when they are there. `order` only matters for dates such as 03/04/2026. TikTok writes
 * "December 1" without a year: with `today`, that is the last such day that is not in the future.
 */
export function readDate(raw: string, order: DateOrder = 'dmy', today: Day | '' = ''): ReadDate | null {
  const text = raw.trim().replace(/\s+/g, ' ')
  if (!text || text.length > LONGEST) return null
  let y = 0
  let m = 0
  let d = 0
  let rest = ''
  let found: RegExpMatchArray | null
  if ((found = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/))) [y, m, d, rest] = [+found[1], +found[2], +found[3], found[4]]
  else if ((found = text.match(/^(\d{4})(\d{2})(\d{2})$/))) [y, m, d] = [+found[1], +found[2], +found[3]]
  else if ((found = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(.*)$/))) {
    const [a, b] = [+found[1], +found[2]]
    ;[d, m] = order === 'mdy' ? [b, a] : [a, b]
    y = found[3].length === 2 ? 2000 + +found[3] : +found[3]
    rest = found[4]
  } else if ((found = text.match(/^(?:[a-z]+,? )?(\d{1,2})[ -]([a-z]+)\.?,?[ -](\d{4})(.*)$/i)) && MONTHS[found[2].toLowerCase()]) [d, m, y, rest] = [+found[1], MONTHS[found[2].toLowerCase()], +found[3], found[4]]
  else if ((found = text.match(/^(?:[a-z]+,? )?([a-z]+)\.? (\d{1,2}),? (\d{4})(.*)$/i)) && MONTHS[found[1].toLowerCase()]) [m, d, y, rest] = [MONTHS[found[1].toLowerCase()], +found[2], +found[3], found[4]]
  else if (/^\d{5}(?:[.,]\d+)?$/.test(text)) {
    // Excel keeps dates as days since 1900.
    const serial = Number(text.replace(',', '.'))
    const moment = new Date(Math.round((serial - 25569) * 86_400_000))
    const day = moment.toISOString()
    return serial > 36_526 && serial < 73_050 ? { day: day.slice(0, 10), clock: serial % 1 ? day.slice(11, 16) : null, zone: null } : null
  } else if (today && (found = text.match(/^(?:([a-z]+)\.? (\d{1,2})|(\d{1,2}) ([a-z]+)\.?)$/i)) && MONTHS[(found[1] ?? found[4]).toLowerCase()]) {
    ;[m, d, y] = [MONTHS[(found[1] ?? found[4]).toLowerCase()], +(found[2] ?? found[3]), +today.slice(0, 4)]
    if (`${pad(m)}-${pad(d)}` > today.slice(5)) y--
  } else return null
  const day = `${pad(y, 4)}-${pad(m)}-${pad(d)}`
  if (!isDay(day)) return null
  const time = rest.match(/^(?:,? |T)(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:\.\d+)?)? ?(am|pm)?(?: ?(Z|UTC|GMT|WIB|[+-]\d{2}:?\d{2}))?/i)
  if (!time) return { day, clock: null, zone: null }
  let hour = +time[1]
  if (/pm/i.test(time[4] ?? '') && hour < 12) hour += 12
  if (/am/i.test(time[4] ?? '') && hour === 12) hour = 0
  if (hour > 23 || +time[2] > 59) return { day, clock: null, zone: null }
  const mark = time[5]?.toUpperCase()
  const zone = !mark ? null : mark === 'WIB' ? 420 : /^[Z,U,G]/.test(mark) ? 0 : (mark[0] === '-' ? -1 : 1) * (Number(mark.slice(1, 3)) * 60 + Number(mark.slice(-2)))
  return { day, clock: `${pad(hour)}:${time[2]}`, zone }
}

/**
 * 03/04/2026 can be April or March. A number above twelve settles it; otherwise the order in which more dates follow each other
 * day by day is the right one. `sure` is false when nothing in the file tells.
 */
export function dateOrder(values: string[]): { order: DateOrder; sure: boolean } {
  const parts = values.map((v) => v.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](?:\d{4}|\d{2})\b/)).filter((p): p is RegExpMatchArray => !!p)
  if (!parts.length) return { order: 'dmy', sure: true }
  if (parts.some((p) => +p[1] > 12)) return { order: 'dmy', sure: true }
  if (parts.some((p) => +p[2] > 12)) return { order: 'mdy', sure: true }
  const steps = (order: DateOrder) => {
    const days = values.map((v) => readDate(v, order)?.day).filter((d): d is Day => !!d).map((d) => Date.parse(d) / 86_400_000)
    return days.slice(1).filter((d, i) => Math.abs(d - days[i]) === 1).length
  }
  const [dmy, mdy] = [steps('dmy'), steps('mdy')]
  return dmy === mdy ? { order: 'dmy', sure: false } : { order: dmy > mdy ? 'dmy' : 'mdy', sure: true }
}

export type Zone = 'Asia/Jakarta' | 'UTC' | 'America/Los_Angeles'
/** The moment at which a clock in this place shows this day and time. */
export function momentIn(zone: Zone, day: Day, clock: string, offset: number | null = null): number {
  const plain = Date.parse(`${day}T${clock}:00Z`)
  if (offset !== null) return plain - offset * 60_000
  if (zone === 'UTC') return plain
  if (zone === 'Asia/Jakarta') return plain - 7 * 3600_000
  // The offset of Los Angeles changes twice a year, so ask what the clock there says and correct by the difference.
  let guess = plain + 8 * 3600_000
  for (let i = 0; i < 2; i++) guess += plain - wallClock(zone, guess)
  return guess
}
/** Making a clock takes much longer than reading it, and a file asks for every row. */
const CLOCKS = new Map<Zone, Intl.DateTimeFormat>()
function wallClock(zone: Zone, moment: number): number {
  if (!CLOCKS.has(zone)) CLOCKS.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }))
  const parts = Object.fromEntries(CLOCKS.get(zone)!.formatToParts(moment).map((p) => [p.type, p.value]))
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
}
/** The calendar day of a moment in another place. */
export const dayIn = (zone: Zone, moment: number): Day => new Date(wallClock(zone, moment)).toISOString().slice(0, 10)
