import { Dialog } from '../../ui/overlay.tsx'
import { t } from '../../app/i18n.ts'

export type ComposerProps = {
  close: () => void
  /** Start on this day (YYYY-MM-DD) or moment. */
  day?: string
  at?: number
  /** Change this post instead of writing a new one. */
  postId?: string
  /** Start with these files from the library. */
  assetIds?: string[]
  campaignId?: string
  accountId?: string
  onSaved?: (postIds: string[]) => void
}
/** Writes one piece of content for one or more accounts, or changes an existing post. Opens over any page. */
export function Composer({ close }: ComposerProps) {
  return (
    <Dialog title={t('New post')} close={close}>
      {null}
    </Dialog>
  )
}
