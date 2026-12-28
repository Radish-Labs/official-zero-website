import { indonesian } from '../../../client/i18n/index.ts'
import type { Lang } from '../../../shared/time.ts'

/** Files that people download are in their language. The sentences are the same as on the screen. */
export function word(text: string, lang: Lang, vars?: Record<string, string | number>): string {
  const line = (lang === 'id' ? indonesian[text] : undefined) ?? text
  return vars ? line.replace(/\{(\w+)\}/g, (whole, key) => (vars[key] === undefined ? whole : String(vars[key]))) : line
}
