import { refresh, send, useAction } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { toast, toastError } from '../../ui/toast.tsx'
import type { PageCard, PageFull, PageLead } from '../../../shared/pages.ts'

/** Deleting a page asks nothing, because one press brings it back. It says what still leads there. */
export function useAway() {
  const at = useAt()
  const again = () => (refresh(at('/pages')), refresh(at('/counts')))
  const back = async (page: Pick<PageCard, 'id' | 'path'>) => {
    const next = await send<PageFull>('POST', at(`/pages/${page.id}/restore`))
    again()
    if (next.path !== page.path) toast(t('“{title}” is back at another address.', { title: next.title }), { note: t('Another page uses the old one now. Its new address is {path}.', { path: next.path }), tone: 'info' })
  }
  const [away] = useAction(async (page: Pick<PageCard, 'id' | 'path' | 'title' | 'version'>, done?: () => void) => {
    const { leads } = await send<{ leads: PageLead[] }>('DELETE', at(`/pages/${page.id}?version=${page.version}`))
    done?.()
    again()
    toast(t('“{title}” is deleted.', { title: page.title || t('Untitled') }), {
      note: leads.length ? tn(leads.length, '“{title}” still leads there. The overview reminds you.', '{n} approved posts and pages still lead there. The overview reminds you.', { title: leads[0].title }) : undefined,
      action: { label: t('Undo'), run: () => void back(page).catch(toastError) },
    })
  }, toastError)
  return away
}
