import { t } from '../../app/i18n.ts'
import { dayLabel, dayOf } from '../../../shared/time.ts'
import { lang } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import type { PageBoard, PageCard } from '../../../shared/pages.ts'

export type Tone = 'red' | 'amber' | 'mint' | 'cyan' | undefined
type Seen = Pick<PageCard, 'online' | 'check' | 'wasOnline'>

/** What we know about the website itself. “Live” is only said after the check has read the page there. */
export function liveState(page: Seen): { label: string; note: string; tone: Tone; ring?: boolean } | null {
  if (!page.online) {
    if (page.check === 'still') return { label: t('Offline, but still on the website'), note: t('It should be gone in a minute or two. If not, tell whoever looks after the website.'), tone: 'red' }
    return page.wasOnline ? { label: t('Offline'), note: page.check === 'gone' ? t('We checked: the website no longer shows it.') : t('Visitors read that this page is no longer available.'), tone: undefined, ring: true } : null
  }
  switch (page.check) {
    case 'ok':
      return { label: t('Live'), note: t('We checked: the website shows this version.'), tone: 'mint' }
    case 'old':
      return { label: t('Website shows an older version'), note: t('It was published, but the website still shows the version before.'), tone: 'amber' }
    case 'missing':
      return { label: t('Not on the website'), note: t('It was published, but the website says that there is no such page.'), tone: 'red' }
    case 'silent':
      return { label: t('Website does not answer'), note: t('It was published, but the website could not be reached to check.'), tone: 'amber' }
    default:
      return { label: t('Not checked yet'), note: t('It is published. Nobody has seen it on the website yet, so this does not say “Live”.'), tone: undefined, ring: true }
  }
}

export const BOARD: Record<PageBoard, { label: string; tone: Tone; ring?: boolean }> = {
  review: { label: 'In review', tone: 'amber' },
  sent_back: { label: 'Sent back', tone: 'red' },
  approved: { label: 'Approved', tone: 'cyan' },
  draft: { label: 'Draft', tone: undefined, ring: true },
  live: { label: 'Published', tone: 'mint' },
}

export const shortDay = (ms: number) => dayLabel(dayOf(ms), lang(), today())
