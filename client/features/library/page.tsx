import { useEffect, useRef, useState } from 'react'
import { Page, Tool } from '../../app/shell.tsx'
import type { PlaceProps } from '../../app/app.tsx'
import { useAt, useBrand, useCan } from '../../app/session.tsx'
import { refresh, send } from '../../app/api.ts'
import { t, tn } from '../../app/i18n.ts'
import { Button, Chip, IconButton, Search, Segmented } from '../../ui/controls.tsx'
import { Bone, Empty } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { DropZone, fileUrl, useUploads } from '../../ui/media.tsx'
import { Menu, layerOpen, usePhone } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import type { Asset } from '../../../shared/types.ts'
import { Composer } from '../composer/composer.tsx'
import { Arriving } from '../composer/files.tsx'
import { AssetTile, remember } from './tile.tsx'
import { useLibrary, useTags, type Kinds } from './data.ts'
import { More } from './picker.tsx'
import { Details } from './details.tsx'
import './library.css'

export default function Library({ rest }: PlaceProps) {
  const at = useAt()
  const can = useCan()
  const brand = useBrand()
  const phone = usePhone()
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Kinds>('all')
  const [tag, setTag] = useState('')
  const [open, setOpen] = useState<string | null>(rest[0] ?? null)
  const [choosing, setChoosing] = useState(false)
  const [chosen, setChosen] = useState<Asset[]>([])
  const [writing, setWriting] = useState<string[] | null>(null)
  const [tagMenu, setTagMenu] = useState<HTMLElement | null>(null)
  const library = useLibrary({ q, kind, tag })
  const tags = useTags()
  const zone = useRef<HTMLDivElement>(null)
  const mayWrite = can('create')
  const uploads = useUploads(brand.id, (asset) => {
    remember([asset])
    // Nothing new appears for a file that is here already, so the page shows which one it is.
    if (asset.already) toast(t('“{title}” is already in the library', { title: asset.title }), { tone: 'info', picture: asset.thumb ? fileUrl(brand.id, asset.id, 'thumb') : undefined, action: { label: t('Open'), run: () => setOpen(asset.id) } })
    else if (kind !== 'archived' && !q && !tag) library.put(asset)
    refresh(at('/assets'))
  })
  const addFiles = (files: File[]) => {
    if (kind === 'archived') setKind('all')
    void uploads.add(files)
  }
  const pick = () => zone.current?.querySelector<HTMLInputElement>('input[type=file]')?.click()
  const over = useDropAnywhere(mayWrite, addFiles)

  const archive = async (assets: Asset[]) => {
    const gone: Asset[] = []
    for (const asset of assets) {
      try {
        await send('PATCH', at(`/assets/${asset.id}`), { archived: true })
        gone.push(asset)
        library.patch(asset.id, null)
      } catch (error) {
        toastError(error as Error)
      }
    }
    if (!gone.length) return
    const back = async () => {
      await Promise.all(gone.map((asset) => send('PATCH', at(`/assets/${asset.id}`), { archived: false }))).catch(toastError)
      refresh(at('/assets'))
    }
    toast(tn(gone.length, 'Archived', '{n} files archived'), { action: { label: t('Undo'), run: () => void back() } })
    refresh(at('/assets'))
  }
  const restore = async (asset: Asset) => {
    try {
      await send('PATCH', at(`/assets/${asset.id}`), { archived: false })
      library.patch(asset.id, null)
      toast(t('It is back in the library'))
      refresh(at('/assets'))
    } catch (error) {
      toastError(error as Error)
    }
  }
  const stop = () => (setChoosing(false), setChosen([]))
  const press = (asset: Asset) => {
    if (!choosing) return setOpen(asset.id)
    setChosen((list) => (list.some((one) => one.id === asset.id) ? list.filter((one) => one.id !== asset.id) : [...list, asset]))
  }
  useEffect(() => {
    if (!choosing) return
    const keys = (event: KeyboardEvent) => event.key === 'Escape' && !layerOpen() && stop()
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  }, [choosing])

  const index = library.items.findIndex((one) => one.id === open)
  const filtered = !!q || kind !== 'all' || !!tag
  const empty = library.ready && !library.items.length && !uploads.items.length
  const top = tags.slice(0, phone ? 0 : 4)
  const shownTags = tag && !top.some((one) => one.tag === tag) ? [{ tag, n: 0 }, ...top.slice(0, 3)] : top
  return (
    <Page
      title={t('Library')}
      note={t('Every photo and video of {brand}, ready for a post', { brand: brand.name })}
      actions={
        <>
          {mayWrite && !empty && <Tool icon="check" label={choosing ? t('Done choosing') : t('Choose several')} only={phone} onClick={() => (choosing ? stop() : setChoosing(true))} />}
          {mayWrite && <Tool icon="upload" label={t('Upload')} main onClick={pick} />}
        </>
      }
    >
      <div className="lib-page" ref={zone}>
        <DropZone onFiles={addFiles} />
        <div className="lib-bar">
          <Search small value={q} onChange={setQ} placeholder={phone ? t('Search') : t('Search by name or tag')} />
          <Segmented
            label={t('Show')}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: t('All') },
              { value: 'image', label: t('Photos') },
              { value: 'video', label: t('Videos') },
              { value: 'unused', label: t('Not used yet') },
              { value: 'archived', label: t('Archived') },
            ]}
          />
          {tags.length > 0 && kind !== 'archived' && (
            <div className="lib-tags">
              {shownTags.map((one) => (
                <Chip key={one.tag} pressed={one.tag === tag} onClick={() => setTag(one.tag === tag ? '' : one.tag)}>
                  {one.tag}
                </Chip>
              ))}
              {tags.length > shownTags.length && (
                <button type="button" className="chip" aria-haspopup="menu" aria-pressed={phone && !!tag} onClick={(event) => setTagMenu(event.currentTarget)}>
                  <Icon name="tag" />
                  {phone && tag ? tag : t('Tags')}
                </button>
              )}
            </div>
          )}
        </div>
        {library.error ? (
          <Empty icon="cloud" title={library.error.message}>
            <Button icon="refresh" onClick={() => void library.reload()}>{t('Try again')}</Button>
          </Empty>
        ) : empty ? (
          filtered ? (
            <Empty icon={kind === 'archived' ? 'library' : 'search'} title={kind === 'archived' && !q ? t('Nothing is archived.') : kind === 'unused' && !q && !tag ? t('Every file has been used at least once.') : t('Nothing found.')}>
              {(!!q || !!tag) && <Button onClick={() => (setQ(''), setTag(''))}>{t('Show everything')}</Button>}
            </Empty>
          ) : (
            <Empty icon="library" title={t('Your photos and videos live here.')} note={mayWrite ? (phone ? t('Upload once, and use them for every account.') : t('Drop them anywhere on this page. Upload once, and use them for every account.')) : undefined}>
              {mayWrite && <Button kind="main" icon="upload" onClick={pick}>{t('Upload')}</Button>}
            </Empty>
          )
        ) : (
          <div className="lib-grid" role="list" aria-busy={!library.ready}>
            {uploads.items.map((one) => (
              <div key={one.key}>
                <Arriving upload={one} className="lib-tile" onDrop={() => uploads.drop(one.key)} onRetry={() => void uploads.again(one.key)} />
                <div className="lib-words">
                  <strong className="clip">{one.name}</strong>
                  <small className={one.error ? 'is-long t-red' : undefined}>{one.error ?? (one.part ? `${Math.round(one.part * 100)}%` : t('Waiting'))}</small>
                </div>
              </div>
            ))}
            {!library.ready
              ? Array.from({ length: 12 }, (_, i) => <Bone key={i} height="auto" aspectRatio="1" borderRadius={18} />)
              : library.items.map((asset) => {
                  const n = chosen.findIndex((one) => one.id === asset.id)
                  return <AssetTile key={asset.id} asset={asset} choosing={choosing} chosen={n >= 0} number={n + 1} onPress={() => press(asset)} />
                })}
          </div>
        )}
        <More show={library.more} next={() => void library.next()} />
        {choosing && (
          <div className="lib-choice" role="toolbar" aria-label={t('Chosen files')}>
            <strong>{chosen.length ? t('{n} chosen', { n: chosen.length }) : t('Press the files')}</strong>
            {kind !== 'archived' && (
              <Button small icon="library" disabled={!chosen.length} onClick={() => void archive(chosen).then(stop)}>
                {t('Archive')}
              </Button>
            )}
            {kind !== 'archived' && (
              <Button small kind="main" disabled={!chosen.length} onClick={() => setWriting(chosen.map((one) => one.id))}>
                {chosen.length > 1 && chosen.every((one) => one.kind === 'image') ? t('New carousel') : t('New post')}
              </Button>
            )}
            <IconButton icon="close" label={t('Stop choosing')} small bare onClick={stop} />
          </div>
        )}
      </div>
      {over && (
        <div className="lib-over">
          <div>
            <Icon name="upload" />
            {t('Drop to upload')}
          </div>
        </div>
      )}
      {tagMenu && <Menu anchor={tagMenu} align="start" close={() => setTagMenu(null)} label={t('Tags')} items={[tag ? { label: t('All tags'), icon: 'close', onClick: () => setTag('') } : null, ...tags.map((one) => ({ label: one.tag, note: tn(one.n, '{n} file', '{n} files'), icon: (one.tag === tag ? 'check' : 'tag') as 'check' | 'tag', onClick: () => setTag(one.tag) }))]} />}
      {open && (
        <Details
          key={open}
          id={open}
          first={library.items[index]}
          close={() => setOpen(null)}
          before={index > 0 ? () => setOpen(library.items[index - 1].id) : undefined}
          after={index >= 0 && index < library.items.length - 1 ? () => setOpen(library.items[index + 1].id) : undefined}
          onChange={(asset) => library.patch(asset.id, asset)}
          onArchive={(asset) => (setOpen(null), void archive([asset]))}
          onRestore={(asset) => (setOpen(null), void restore(asset))}
          onWrite={(asset) => (setOpen(null), setWriting([asset.id]))}
          tags={tags.map((one) => one.tag)}
        />
      )}
      {writing && <Composer assetIds={writing} close={() => setWriting(null)} onSaved={stop} />}
    </Page>
  )
}

/** Files may land anywhere on the page, but not on a window above it, which takes them itself. */
function useDropAnywhere(active: boolean, onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false)
  const latest = useRef(onFiles)
  latest.current = onFiles
  useEffect(() => {
    if (!active) return
    let timer: ReturnType<typeof setTimeout>
    const carries = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files') && !layerOpen()
    const moving = (event: DragEvent) => {
      if (!carries(event)) return
      event.preventDefault()
      setOver(true)
      clearTimeout(timer)
      // Some browsers tell only three times a second that files are still above the page.
      timer = setTimeout(() => setOver(false), 800)
    }
    const gone = (event: DragEvent) => event.relatedTarget === null && setOver(false)
    const drop = (event: DragEvent) => {
      if (!carries(event)) return
      event.preventDefault()
      setOver(false)
      latest.current([...event.dataTransfer!.files])
    }
    addEventListener('dragover', moving)
    addEventListener('dragleave', gone)
    addEventListener('drop', drop)
    return () => {
      clearTimeout(timer)
      removeEventListener('dragover', moving)
      removeEventListener('dragleave', gone)
      removeEventListener('drop', drop)
    }
  }, [active])
  return over
}
