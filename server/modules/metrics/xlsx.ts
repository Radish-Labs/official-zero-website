import { inflateRawSync } from 'node:zlib'
import { MOST } from '../../../shared/csv.ts'
import { check, fail } from '../../core/errors.ts'

/**
 * Reads the cells of an Excel file: names of the sheets, and every sheet as rows of text. Only what an import needs. Dates stay the
 * day numbers that Excel uses; the date reader knows them.
 *
 * Everybody waits while a file is read, and a small zip can hold a very large one. So all that is read of one file shares two
 * limits: how much it unpacks to, and how many rows, cells and texts are looked at, the empty ones too.
 */
type Left = { bytes: number; parts: number }
const LIMITS: Left = { bytes: 40 * 1024 * 1024, parts: 1_500_000 }
const TOO_LARGE = 'This file is too large. Export a shorter period.'

export const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4
const broken = () => fail(400, 'This Excel file cannot be read. Save it again as .xlsx or as CSV.')

function entries(file: Buffer, left: Left): Map<string, () => Buffer> {
  const out = new Map<string, () => Buffer>()
  let end = -1
  for (let i = file.length - 22; i >= Math.max(0, file.length - 65_557); i--) if (file.readUInt32LE(i) === 0x06054b50) { end = i; break }
  if (end < 0) broken()
  const count = file.readUInt16LE(end + 10)
  let at = file.readUInt32LE(end + 16)
  for (let i = 0; i < count; i++) {
    if (at + 46 > file.length || file.readUInt32LE(at) !== 0x02014b50) broken()
    const method = file.readUInt16LE(at + 10)
    const packed = file.readUInt32LE(at + 20)
    const size = file.readUInt32LE(at + 24)
    const nameLength = file.readUInt16LE(at + 28)
    const local = file.readUInt32LE(at + 42)
    const name = file.toString('utf8', at + 46, at + 46 + nameLength)
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32)
    out.set(name.replace(/\\/g, '/'), () => {
      check(size <= left.bytes, TOO_LARGE, 413)
      if (local + 30 > file.length || file.readUInt32LE(local) !== 0x04034b50) broken()
      const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28)
      const data = file.subarray(start, start + packed)
      if (method !== 0 && method !== 8) broken()
      const whole = method === 0 ? data : unpack(data, left.bytes)
      left.bytes -= whole.length
      return whole
    })
  }
  return out
}
function unpack(data: Buffer, most: number): Buffer {
  try {
    return inflateRawSync(data, { maxOutputLength: most })
  } catch {
    return broken()
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code] ?? whole
    const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
  })

/** Walks over all elements with this name, without a pattern that could run away on a broken file. */
function* elements(xml: string, name: string, left: Left): Generator<{ head: string; body: string }> {
  const [open, shut] = ['<' + name, `</${name}>`]
  let at = 0
  while ((at = xml.indexOf(open, at)) >= 0) {
    check(left.parts-- > 0, TOO_LARGE, 413)
    const next = xml[at + open.length]
    if (next !== ' ' && next !== '>' && next !== '/' && next !== '\n' && next !== '\r' && next !== '\t') {
      at += open.length
      continue
    }
    const close = xml.indexOf('>', at)
    if (close < 0) return
    const head = xml.slice(at + open.length, close)
    if (head.endsWith('/')) {
      yield { head, body: '' }
      at = close + 1
      continue
    }
    const end = xml.indexOf(shut, close)
    if (end < 0) return
    yield { head, body: xml.slice(close + 1, end) }
    at = end + shut.length
  }
}
const attribute = (name: string) => {
  const pattern = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`)
  return (head: string) => {
    const found = pattern.exec(head)
    return found ? plain(found[1] ?? found[2]) : ''
  }
}
const [idOf, targetOf, nameOf, linkOf, placeOf, typeOf] = ['Id', 'Target', 'name', 'r:id', 'r', 't'].map(attribute)

export type Workbook = { sheets: string[]; read(name: string): string[][] }
export function readXlsx(file: Buffer): Workbook {
  const left = { ...LIMITS }
  const zip = entries(file, left)
  const text = (name: string) => zip.get(name)?.().toString('utf8') ?? ''
  const all = (xml: string, name: string) => [...elements(xml, name, left)]
  const words = (xml: string) => all(xml, 't').map((t) => plain(t.body)).join('').trim().slice(0, MOST.letters)
  const links = new Map(all(text('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [idOf(r.head), targetOf(r.head)]))
  const sheets = all(text('xl/workbook.xml'), 'sheet').map((s) => ({ name: nameOf(s.head), target: links.get(linkOf(s.head)) ?? '' })).filter((s) => s.target)
  if (!sheets.length) broken()
  let shared: string[] | null = null
  const done = new Map<string, string[][]>()
  return {
    sheets: sheets.map((s) => s.name),
    read(name) {
      const sheet = sheets.find((s) => s.name === name) ?? sheets[0]
      const known = done.get(sheet.name)
      if (known) return known
      shared ??= all(text('xl/sharedStrings.xml'), 'si').map((s) => words(s.body))
      const xml = text(sheet.target.startsWith('/') ? sheet.target.slice(1) : 'xl/' + sheet.target.replace(/^\.\//, ''))
      const rows: string[][] = []
      for (const row of elements(xml, 'row', left)) {
        const cells: string[] = []
        let next = 0
        for (const cell of elements(row.body, 'c', left)) {
          const place = columnOf(placeOf(cell.head)) ?? next
          next = place + 1
          if (!cell.body || place >= MOST.columns) continue
          const type = typeOf(cell.head)
          const value = type === 'inlineStr' ? words(cell.body) : (all(cell.body, 'v')[0]?.body ?? '')
          while (cells.length < place) cells.push('')
          cells[place] = type === 's' ? (shared[Number(value)] ?? '') : type === 'inlineStr' ? value : type === 'e' ? '' : plain(value).trim().slice(0, MOST.letters)
        }
        // One row more than is allowed is enough to know that there are too many.
        if (cells.some(Boolean) && rows.push(cells) > MOST.rows) break
      }
      done.set(sheet.name, rows)
      return rows
    },
  }
}
function columnOf(ref: string): number | null {
  const letters = ref.match(/^[A-Z]{1,3}/)?.[0]
  return letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : null
}
