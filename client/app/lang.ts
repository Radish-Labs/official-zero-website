import type { Lang } from '../../shared/time.ts'
import { keepLang } from './i18n.ts'

const listeners = new Set<() => void>()
/** The whole page is drawn again in the other language. Nothing that people typed is lost, because only the words change. */
export function changeLang(next: Lang) {
  keepLang(next)
  listeners.forEach((listener) => listener())
  void fetch('/api/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-ZFM': '1' }, body: JSON.stringify({ lang: next }) }).catch(() => {})
}
export const onLang = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
