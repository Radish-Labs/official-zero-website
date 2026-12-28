import { t } from '../../app/i18n.ts'
import { dayLabel, dayOf } from '../../../shared/time.ts'
import { lang } from '../../app/i18n.ts'
import { useSession } from '../../app/session.tsx'
import { today } from '../../ui/dates.tsx'
import { STATUS, type Mark } from '../../ui/status.ts'
import type { PageBoard, PageCard } from '../../../shared/pages.ts'

type Seen = Pick<PageCard, 'online' | 'check' | 'wasOnline'>

/** What we know about the website itself. “Live” is only said after the check has read the page there. */
export function liveState(page: Seen): (Mark & { label: string; note: string }) | null {
  if (!page.online) {
    if (page.check === 'still') return { label: t('Offline, but still on the website'), note: t('It should be gone in a minute or two. If not, tell whoever looks after the website.'), tone: 'red' }
    return page.wasOnline ? { label: t('Offline'), note: page.check === 'gone' ? t('We checked: the website no longer shows it.') : t('Visitors read that this page is no longer available.'), ring: true } : null
  }
  switch (page.check) {
    case 'ok':
      return { label: t('Live'), note: t('We checked: the website shows this version.') }
    case 'old':
      return { label: t('Website shows an older version'), note: t('It was published, but the website still shows the version before.'), tone: 'amber' }
    case 'missing':
      return { label: t('Not on the website'), note: t('It was published, but the website says that there is no such page.'), tone: 'red' }
    case 'silent':
      return { label: t('Website does not answer'), note: t('It was published, but the website could not be reached to check.'), tone: 'amber' }
    default:
      return { label: t('Not checked yet'), note: t('It is published. Nobody has seen it on the website yet, so this does not say “Live”.'), ring: true }
  }
}

/** A page is published first. It is “Live” when the check has seen it on the website. */
export const BOARD: Record<PageBoard, Mark & { label: string }> = { ...STATUS, live: { ...STATUS.live, label: 'Published' } }

export const shortDay = (ms: number) => dayLabel(dayOf(ms), lang(), today())

/** Where a page can be seen. The real website does not have the invented pages of the demo, so there our own drawing of the page opens. */
export function useSeePage() {
  const demo = useSession().mode === 'demo'
  return (id: string, address: string, look: 'online' | 'newest' = 'online') => (demo ? `/api/pages/frame/${id}?look=${look}` : address)
}
