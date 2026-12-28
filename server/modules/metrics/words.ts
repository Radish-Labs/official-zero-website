import { indonesian } from '../../../client/i18n/index.ts'
import { fill } from '../../../shared/text.ts'
import type { Lang } from '../../../shared/time.ts'

/** Files that people download are in their language. The sentences are the same as on the screen. */
export function word(text: string, lang: Lang, vars?: Record<string, string | number>): string {
  const line = (lang === 'id' ? indonesian[text] : undefined) ?? text
  return vars ? fill(line, vars) : line
}
