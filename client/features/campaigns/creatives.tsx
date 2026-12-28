import { useDeferredValue, useState } from 'react'
import { t, tn } from '../../app/i18n.ts'
import { useAt, useGo } from '../../app/session.tsx'
import { useApi } from '../../app/api.ts'
import { Button, Search, cx } from '../../ui/controls.tsx'
import { Empty, Ready } from '../../ui/data.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import type { Asset } from '../../../shared/types.ts'

export type Creative = { id: string; title: string; kind: Asset['kind']; thumb: boolean }
export const mediaOf = (file: Creative) => ({ assetId: file.id, kind: file.kind, thumb: file.thumb })

/** Photos and videos from the library. One link for each, so that results show which one worked. */
export function CreativeDialog({ chosen, single, onDone, close }: { chosen: Creative[]; single?: boolean; onDone: (files: Creative[]) => void; close: () => void }) {
  const go = useGo()
  const [q, setQ] = useState('')
  const words = useDeferredValue(q.trim())
  const files = useApi<{ items: Asset[]; more: boolean }>(useAt()(`/assets${words ? `?q=${encodeURIComponent(words)}` : ''}`), { keep: true })
  const [list, setList] = useState(chosen)
  const press = (file: Asset) => {
    const picked = { id: file.id, title: file.title, kind: file.kind, thumb: file.thumb }
    if (single) return onDone([picked]), close()
    setList((old) => (old.some((one) => one.id === file.id) ? old.filter((one) => one.id !== file.id) : [...old, picked]))
  }
  return (
    <Dialog
      size="wide"
      title={t('Choose a photo or video')}
      note={single ? undefined : t('Each one gets its own link, so you can see later which one worked.')}
      close={close}
      footer={
        single ? (
          chosen.length > 0 && <Button onClick={() => (onDone([]), close())}>{t('Use none')}</Button>
        ) : (
          <>
            {list.length > 0 && <Button onClick={() => setList([])}>{t('Clear')}</Button>}
            <Button kind="main" onClick={() => (onDone(list), close())}>{list.length ? tn(list.length, 'Use 1 file', 'Use {n} files') : t('Use none')}</Button>
          </>
        )
      }
    >
      <Search value={q} onChange={setQ} placeholder={t('Search the library')} />
      <Ready of={files}>
        {(data) =>
          data.items.length ? (
            <ul className="cp-files">
              {data.items.filter((file) => file.kind !== 'document').map((file) => {
                const at = list.findIndex((one) => one.id === file.id)
                return (
                  <li key={file.id}>
                    <button type="button" className={cx('cp-file', at >= 0 && 'is-on')} aria-pressed={at >= 0} onClick={() => press(file)}>
                      <Thumb media={mediaOf(file)} alt="" durationMs={file.durationMs}>
                        {at >= 0 && <span className="cp-tick"><Icon name="check" /></span>}
                      </Thumb>
                      <span className="clip">{file.title}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <Empty small icon="library" title={words ? t('Nothing found') : t('The library is empty')} note={words ? undefined : t('You can make the link now and add the photo later.')}>
              {!words && <Button small to={go('/library')}>{t('Open the library')}</Button>}
            </Empty>
          )
        }
      </Ready>
    </Dialog>
  )
}
