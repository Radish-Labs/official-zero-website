/**
 * Every reader is in Indonesia, so numbers always use a dot for thousands and a comma for decimals,
 * in both interface languages. A missing number is a dash, never a zero.
 */
const whole = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })
const one = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
const two = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 })
const little = new Intl.NumberFormat('id-ID', { maximumSignificantDigits: 2 })
export const MISSING = '–'

const clean = (n: number) => (Object.is(n, -0) ? 0 : n)
/**
 * A number that would be rounded to nothing keeps two digits that say something: six saves per thousand views is 0,0064 per view, and
 * 0 would say that nobody saved anything. Below a billionth it is only what is left over from calculating.
 */
const format = (n: number, usual: Intl.NumberFormat, step: number) => (Math.abs(n) < step && Math.abs(n) > 1e-9 ? little : usual).format(clean(n))

export function idr(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return MISSING
  // Less than one rupiah is never an amount, only a rate such as ad spend per view.
  const n = Math.abs(value) < 1 && Math.abs(value) > 1e-9 ? value : clean(Math.round(value))
  return (n < 0 ? '-Rp' : 'Rp') + format(Math.abs(n), whole, 1)
}

/** Rp12,4 jt · Rp1,2 mlr. The same short words in both languages, because 'M' means billion in Indonesian. */
export function idrShort(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return MISSING
  const sign = value < 0 ? '-Rp' : 'Rp'
  const n = Math.abs(value)
  if (n >= 999_950_000) return sign + one.format(n / 1e9) + ' mlr'
  if (n >= 999_950) return sign + one.format(n / 1e6) + ' jt'
  if (n >= 10_000) return sign + one.format(n / 1e3) + ' rb'
  return sign + format(n, whole, 1)
}

export function num(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return MISSING
  return whole.format(clean(Math.round(value)))
}

export function numShort(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return MISSING
  const n = Math.abs(value)
  const sign = value < 0 ? '-' : ''
  if (n >= 999_950) return sign + one.format(n / 1e6) + ' jt'
  if (n >= 10_000) return sign + one.format(n / 1e3) + ' rb'
  return sign + plain(n)
}

export function decimal(value: number | null | undefined, digits: 1 | 2 = 1): string {
  if (value == null || !Number.isFinite(value)) return MISSING
  return digits === 1 ? format(value, one, 0.1) : format(value, two, 0.01)
}
/** A number without a unit: whole when it is large, with a decimal when that says something. */
export const plain = (value: number) => (!Number.isInteger(value) && Math.abs(value) < 100 ? decimal(value) : num(value))

/** Takes a ratio: 0.123 becomes 12,3%. */
export function percent(value: number | null | undefined, digits: 1 | 2 = 1): string {
  if (value == null || !Number.isFinite(value)) return MISSING
  return decimal(value * 100, digits) + '%'
}

/** 1,8× */
export const times = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? MISSING : decimal(value, 2) + '×')

/** 0:45, 12:30, 1:02:05 */
export function duration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return MISSING
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

export function bytes(value: number): string {
  if (value >= 1e9) return one.format(value / 1e9) + ' GB'
  if (value >= 1e6) return one.format(value / 1e6) + ' MB'
  if (value >= 1e3) return whole.format(value / 1e3) + ' KB'
  return whole.format(value) + ' B'
}

/** Reads what a person types: '1.250.000', 'Rp 50.000', '75rb', '1,5 jt'. Returns null when it is not an amount. */
export function readIdr(text: string): number | null {
  const raw = text.toLowerCase().replace(/rp|idr|\s/g, '')
  const match = raw.match(/^(-?)([\d.,]+)(rb|ribu|k|jt|juta|m|mlr|miliar)?$/)
  if (!match) return null
  const unit = match[3]
  const scale = !unit ? 1 : /^(rb|ribu|k)$/.test(unit) ? 1e3 : /^(jt|juta)$/.test(unit) ? 1e6 : 1e9
  let digits = match[2]
  if (unit) {
    // With a unit, the last separator is a decimal: 1,5 jt or 1.5 jt.
    digits = digits.replace(/[.,](?=.*[.,])/g, '').replace(',', '.')
  } else {
    if (!/^\d{1,3}([.,]\d{3})*$|^\d+$/.test(digits)) return null
    digits = digits.replace(/[.,]/g, '')
  }
  const n = Number(digits) * scale
  return Number.isFinite(n) ? Math.round(match[1] ? -n : n) : null
}
