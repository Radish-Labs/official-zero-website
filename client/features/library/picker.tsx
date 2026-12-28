import { useEffect, useRef, useState } from 'react'
import { Button, Search, Segmented } from '../../ui/controls.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { Empty, Worm } from '../../ui/data.tsx'
import { t, tn } from '../../app/i18n.ts'
import type { Asset } from '../../../shared/types.ts'
import { AssetTile } from './tile.tsx'
import { useLibrary, type Kinds } from './data.ts'
import './library.css'

/** Choose files that are already here. They come back in the order in which somebody pressed them. */
export function LibraryPicker({ close, onPick, have = [], single, kind: only }: { close: () => void; onPick: (assets: Asset[]) => void; have?: string[]; single?: boolean; kind?: 'image' | 'video' }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Kinds>(only ?? 'all')
  const [picked, setPicked] = useState<Asset[]>([])
  const library = useLibrary({ q, kind, tag: '' })
  const items = library.items.filter((asset) => !have.includes(asset.id))
  const press = (asset: Asset) => {
    if (single) return (onPick([asset]), close())
    setPicked((list) => (list.some((one) => one.id === asset.id) ? list.filter((one) => one.id !== asset.id) : [...list, asset]))
  }
  return (
    <Dialog
      title={t('From the library')}
      close={close}
      size="wide"
      className="lib-picker"
      footer={
        single ? undefined : (
          <>
            <Button onClick={close}>{t('Cancel')}</Button>
            <Button kind="main" disabled={!picked.length} onClick={() => (onPick(picked), close())}>
              {picked.length ? tn(picked.length, 'Add {n} file', 'Add {n} files') : t('Add')}
            </Button>
          </>
        )
      }
    >
      <div className="row wrap">
        <Search value={q} onChange={setQ} placeholder={t('Search by name or tag')} className="grow" />
        {!only && (
          <Segmented
            label={t('Kind of file')}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: t('All') },
              { value: 'image', label: t('Photos') },
              { value: 'video', label: t('Videos') },
            ]}
          />
        )}
      </div>
      <div className="lib-picker-body">
        {!library.ready ? (
          <Worm />
        ) : !items.length ? (
          <Empty small icon="search" title={q ? t('Nothing found for “{q}”.', { q }) : t('Nothing else is in the library yet.')} />
        ) : (
          <div className="lib-grid is-small">
            {items.map((asset) => {
              const n = picked.findIndex((one) => one.id === asset.id)
              return <AssetTile key={asset.id} asset={asset} choosing={!single} chosen={n >= 0} number={n + 1} onPress={() => press(asset)} />
            })}
          </div>
        )}
        <More show={library.more} next={library.next} />
      </div>
    </Dialog>
  )
}

/** Loads the next page shortly before somebody reaches the end. */
export function More({ show, next }: { show: boolean; next: () => void }) {
  const mark = useRef<HTMLDivElement>(null)
  const latest = useRef(next)
  latest.current = next
  useEffect(() => {
    if (!show || !mark.current) return
    const watcher = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && latest.current(), { rootMargin: '500px' })
    watcher.observe(mark.current)
    return () => watcher.disconnect()
  }, [show])
  return show ? <div ref={mark} style={{ height: 1 }} /> : null
}
