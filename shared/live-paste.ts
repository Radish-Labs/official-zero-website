import type { ResultKey } from './live.ts'

/**
 * Numbers that somebody copied out of the report of a live, for example at TikTok or Shopee. Those reports change their look all the
 * time, so this takes only clear pairs of a known name and a number. Whatever could mean two things stays out, and a person looks at
 * the filled form before anything is saved.
 */

const NAMES: [ResultKey, RegExp][] = [
  ['live_peak', /^(peak|highest|max|maximum)( live)?( concurrent)? (viewers|users)$|^most viewers at once$|^puncak penonton( serentak)?$|^(jumlah )?penonton (serentak )?(tertinggi|terbanyak)$/],
  ['live_viewers', /^(total |unique |live )?viewers$|^(total |jumlah )?penonton( live| unik)?$/],
  ['views', /^(total |live )?views$|^(total |jumlah )?(tayangan|penayangan)( live)?$/],
  ['live_minutes', /^(live )?duration$|^durasi( live)?$|^lama live$|^time on air$/],
  ['comments', /^(total )?comments$|^(total |jumlah )?komentar$/],
  ['likes', /^(total )?likes?$|^(total |jumlah )?suka$/],
  ['est_orders', /^(total |paid )?orders$|^(total |jumlah )?pesanan( dibayar| terbayar)?$/],
  ['est_sales', /^(total |live |direct |gross )?gmv$|^(total |gross )?(sales|revenue)$|^(total )?(penjualan|omzet|omset)$/],
]
const plain = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
const keyOf = (name: string): ResultKey | undefined => {
  const clean = plain(name)
  return NAMES.find(([, pattern]) => pattern.test(clean))?.[0]
}

/** 1.234 and 1,234 are both 1234, and 1,2 rb is 1200. "Rp 1,2 M" is a thousand million here and a million elsewhere, so it is not read. */
function count(text: string, money: boolean): number | null {
  const found = text.match(/^(\d[\d.,]*)\s*(k|rb|ribu|jt|juta|m)?$/i)
  if (!found) return null
  const [, digits, unit] = found
  if (unit) {
    const size = /^(k|rb|ribu)$/i.test(unit) ? 1e3 : /^(jt|juta)$/i.test(unit) || !money ? 1e6 : null
    return size && /^\d{1,3}([.,]\d{1,2})?$/.test(digits) ? Math.round(Number(digits.replace(',', '.')) * size) : null
  }
  if (/^\d{1,12}$/.test(digits)) return Number(digits)
  if (/^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(digits)) return Number(digits.replace(/[.,]/g, ''))
  if (money && /^\d{1,3}((,\d{3})*\.\d{2}|(\.\d{3})*,\d{2})$/.test(digits)) return Math.round(Number(digits.slice(0, -3).replace(/[.,]/g, '') + '.' + digits.slice(-2)))
  return null
}
/** 1:23:45, 1h 23m or 83 menit, in milliseconds. 1:23 can be hours or minutes, so it is not read. */
function time(text: string): number | null {
  const clock = text.match(/^(\d{1,2}):(\d{2}):(\d{2})$/)
  const words = text.match(/^(?:(\d+)\s*(?:h|hrs?|hours?|jam))?\s*(?:(\d+)\s*(?:m|mins?|minutes?|menit|mnt))?\s*(?:(\d+)\s*(?:s|secs?|seconds?|detik|dtk))?$/i)
  const parts = clock ?? (words && (words[1] || words[2] || words[3]) ? words : null)
  return parts ? (Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0)) * 1000 : null
}
function valueFor(key: ResultKey, name: string, text: string): number | null {
  const clean = text.replace(/\u00a0/g, ' ').trim()
  if (key === 'live_minutes') return time(clean) ?? (/\((min|mins|minutes|menit)\)/i.test(name) ? (count(clean, false) ?? NaN) * 60_000 || null : null)
  if (key !== 'est_sales') return count(clean, false)
  // An amount without a currency could be anything.
  const amount = clean.replace(/^(rp|idr)\.?\s*/i, '')
  return amount !== clean || /\((rp|idr)\)/i.test(name) ? count(amount, true) : null
}
const isValue = (text: string) => /^((rp|idr)\.?\s*)?\d[\d.,:]*\s*[a-z]{0,8}(\s*\d+\s*[a-z]{1,8}){0,2}$/i.test(text)

const columns = (line: string): string[] =>
  line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')).slice(0, -1)

export function readPaste(text: string): Partial<Record<ResultKey, number>> {
  const found = new Map<ResultKey, Set<number>>()
  const add = (key: ResultKey, name: string, value: string) => {
    const number = valueFor(key, name, value)
    if (number !== null) found.set(key, (found.get(key) ?? new Set()).add(number))
  }
  const lines = text.slice(0, 20_000).split(/\r?\n/).map((line) => line.trim()).filter((line) => line && line.length <= 500)

  // A table: one row of names and exactly one row of numbers. With several rows nobody knows which live is meant.
  const head = lines.map(columns).findIndex((row) => row.filter(keyOf).length > 1 && !row.some((cell) => isValue(cell.trim())))
  if (head >= 0) {
    const names = columns(lines[head])
    const rows = lines.slice(head + 1).map(columns).filter((row) => row.length === names.length)
    if (rows.length === 1) names.forEach((name, i) => ((key) => key && add(key, name, rows[0][i].trim()))(keyOf(name)))
  } else {
    // Otherwise names and numbers take turns. A pair can stand in one line, and the number can come before or after its name.
    const cells: string[] = []
    for (const cell of lines.flatMap((line) => line.split(/\t|;|\s\|\s/)).map((part) => part.trim()).filter(Boolean)) {
      const after = cell.match(/^([^\d]*?[^\d\s:=])\s*[:=]?\s+((?:(?:rp|idr)\.?\s*)?\d.*)$/i) ?? cell.match(/^([^\d:=]+)[:=]\s*((?:(?:rp|idr)\.?\s*)?\d.*)$/i)
      const before = cell.match(/^((?:(?:rp|idr)\.?\s*)?\d[\d.,]*(?:\s?(?:k|rb|jt|m))?)\s+([a-z][^\d]*)$/i)
      const [name, value] = after && keyOf(after[1]) ? [after[1], after[2]] : before && keyOf(before[2]) ? [before[2], before[1]] : []
      if (name && value) add(keyOf(name)!, name, value)
      else cells.push(cell)
    }
    const pairs = (step: 1 | -1) => cells.map((name, i) => ({ name, key: keyOf(name), value: cells[i + step] ?? '' })).filter((pair) => !isValue(pair.name) && isValue(pair.value))
    const [next, last] = [pairs(1), pairs(-1)]
    const known = (list: typeof next) => list.filter((pair) => pair.key).length
    const order = known(next) - known(last) || next.length - last.length
    for (const pair of order > 0 ? next : order < 0 ? last : []) if (pair.key) add(pair.key, pair.name, pair.value)
  }
  // Two different numbers for the same thing: a person decides.
  return Object.fromEntries([...found].filter(([, numbers]) => numbers.size === 1).map(([key, numbers]) => [key, [...numbers][0]]))
}
