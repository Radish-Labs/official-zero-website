import { inflateRawSync } from 'node:zlib'
import { check, fail } from '../../core/errors.ts'

/**
 * Reads the cells of an Excel file: names of the sheets, and every sheet as rows of text. Only what an import needs. Dates stay the
 * day numbers that Excel uses; the date reader knows them. Sizes are limited, because a small zip can hold a very large file.
 */
const MOST_BYTES = 40 * 1024 * 1024
const MOST_ROWS = 50_000
const MOST_COLUMNS = 200

export const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4
const broken = () => fail(400, 'This Excel file cannot be read. Save it again as .xlsx or as CSV.')

function entries(file: Buffer): Map<string, () => Buffer> {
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
      check(size <= MOST_BYTES, 'This file is too large. Export a shorter period.', 413)
      if (local + 30 > file.length || file.readUInt32LE(local) !== 0x04034b50) broken()
      const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28)
      const data = file.subarray(start, start + packed)
      if (method === 0) return data
      if (method !== 8) broken()
      try {
        return inflateRawSync(data, { maxOutputLength: MOST_BYTES })
      } catch {
        return broken()
      }
    })
  }
  return out
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code] ?? whole
    const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
  })

/** Walks over all elements with this name, without a pattern that could run away on a broken file. */
function* elements(xml: string, name: string): Generator<{ head: string; body: string }> {
  let at = 0
  while ((at = xml.indexOf('<' + name, at)) >= 0) {
    const next = xml[at + name.length + 1]
    if (next !== ' ' && next !== '>' && next !== '/' && next !== '\n' && next !== '\r' && next !== '\t') {
      at += name.length + 1
      continue
    }
    const close = xml.indexOf('>', at)
    if (close < 0) return
    const head = xml.slice(at + name.length + 1, close)
    if (head.endsWith('/')) {
      yield { head, body: '' }
      at = close + 1
      continue
    }
    const end = xml.indexOf(`</${name}>`, close)
    if (end < 0) return
    yield { head, body: xml.slice(close + 1, end) }
    at = end + name.length + 3
  }
}
const attribute = (head: string, name: string) => {
  const at = head.search(new RegExp(`(?:^|\\s)${name}=["']`))
  if (at < 0) return ''
  const start = head.indexOf('=', at) + 2
  return plain(head.slice(start, head.indexOf(head[start - 1], start)))
}
const words = (xml: string) => [...elements(xml, 't')].map((t) => plain(t.body)).join('')

export type Workbook = { sheets: string[]; read(name: string): string[][] }
export function readXlsx(file: Buffer): Workbook {
  const zip = entries(file)
  const text = (name: string) => zip.get(name)?.().toString('utf8') ?? ''
  const book = text('xl/workbook.xml')
  const links = new Map([...elements(text('xl/_rels/workbook.xml.rels'), 'Relationship')].map((r) => [attribute(r.head, 'Id'), attribute(r.head, 'Target')]))
  const sheets = [...elements(book, 'sheet')].map((s) => ({ name: attribute(s.head, 'name'), target: links.get(attribute(s.head, 'r:id')) ?? '' })).filter((s) => s.target)
  if (!sheets.length) broken()
  let shared: string[] | null = null
  return {
    sheets: sheets.map((s) => s.name),
    read(name) {
      const sheet = sheets.find((s) => s.name === name) ?? sheets[0]
      shared ??= [...elements(text('xl/sharedStrings.xml'), 'si')].map((s) => words(s.body))
      const xml = text(sheet.target.startsWith('/') ? sheet.target.slice(1) : 'xl/' + sheet.target.replace(/^\.\//, ''))
      const rows: string[][] = []
      for (const row of elements(xml, 'row')) {
        const cells: string[] = []
        for (const cell of elements(row.body, 'c')) {
          const place = columnOf(attribute(cell.head, 'r')) ?? cells.length
          if (place >= MOST_COLUMNS) continue
          const type = attribute(cell.head, 't')
          const value = [...elements(cell.body, 'v')][0]?.body ?? ''
          while (cells.length < place) cells.push('')
          cells[place] = (type === 's' ? (shared[Number(value)] ?? '') : type === 'inlineStr' ? words(cell.body) : type === 'e' ? '' : plain(value)).trim()
        }
        if (cells.some(Boolean)) rows.push(cells)
        check(rows.length <= MOST_ROWS, 'This file is too large. Export a shorter period.', 413)
      }
      return rows
    },
  }
}
function columnOf(ref: string): number | null {
  const letters = ref.match(/^[A-Z]{1,3}/)?.[0]
  return letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : null
}
