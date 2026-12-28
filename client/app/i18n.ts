import { indonesian } from '../i18n/index.ts'
import { dayLabel, dayOf, isDay, type Lang } from '../../shared/time.ts'

/**
 * English sentences are the keys, so the source reads as what people see. `t('{n} posts to review', { n: 4 })`.
 * A sentence without a translation shows in English and is reported by the test in tests/unit/i18n.test.ts.
 */
export const lang = (): Lang => (document.documentElement.lang === 'id' ? 'id' : 'en')

export type Vars = Record<string, string | number>

/** The server sends a day as 2026-12-25, because it does not know who reads it. */
const word = (value: string | number) => (typeof value === 'string' && isDay(value) ? dayLabel(value, lang(), dayOf(Date.now())) : String(value))

export function t(text: string, vars?: Vars): string {
  const found = lang() === 'id' ? indonesian[text] : undefined
  const line = found ?? text
  return vars ? line.replace(/\{(\w+)\}/g, (whole, key) => (vars[key] === undefined ? whole : word(vars[key]))) : line
}

/** English needs a separate word for one; Indonesian does not. */
export const tn = (n: number, one: string, many: string, vars: Vars = {}) => t(n === 1 ? one : many, { n, ...vars })

export function keepLang(next: Lang) {
  try {
    localStorage.setItem('zfm-lang', next)
  } catch {}
  document.documentElement.lang = next
}
export const langChosen = () => {
  try {
    return localStorage.getItem('zfm-lang') !== null
  } catch {
    return true
  }
}
