import { useEffect, useState } from 'react'
import { api, type ApiError } from '../../app/api.ts'
import { useAt, useBrandId } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, IconButton, Search, TextField, cx } from '../../ui/controls.tsx'
import { Alert, Empty, Worm } from '../../ui/data.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { DropZone, Thumb, useUploads } from '../../ui/media.tsx'
import type { Asset } from '../../../shared/types.ts'
import type { Picture } from '../../../shared/pages.ts'
import { useDesk } from './desk.ts'

const IMAGES = 'image/png,image/jpeg,image/webp,image/gif'

/** The pictures of this brand's library, with a place to add new ones. */
export function PicturePicker({ many, most = 1, done, close }: { many?: boolean; most?: number; done: (pictures: Picture[]) => void; close: () => void }) {
  const at = useAt()
  const brand = useBrandId()
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Asset[] | null>(null)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [chosen, setChosen] = useState<Asset[]>([])
  const load = (before?: number) =>
    api<{ items: Asset[]; more: boolean }>(at(`/assets?kind=image&limit=40&q=${encodeURIComponent(q.trim())}${before ? `&before=${before}` : ''}`)).then(
      (found) => {
        setItems((old) => (before && old ? [...old, ...found.items] : found.items))
        setMore(found.more)
        setError(null)
      },
      (problem) => setError(problem),
    )
  useEffect(() => {
    const timer = setTimeout(() => void load(), q ? 250 : 0)
    return () => clearTimeout(timer)
  }, [q])
  const finish = (list: Asset[]) => {
    done(list.map((a) => ({ assetId: a.id, alt: a.alt })))
    close()
  }
  const uploads = useUploads(brand, (asset) => {
    // The library may have had this very picture before.
    const others = (list: Asset[]) => list.filter((one) => one.id !== asset.id)
    setItems((old) => [asset, ...others(old ?? [])])
    if (asset.kind === 'image') setChosen((old) => (many ? [...others(old), asset].slice(0, most) : [asset]))
  })
  const press = (asset: Asset) => {
    if (!many) return finish([asset])
    setChosen((old) => (old.some((a) => a.id === asset.id) ? old.filter((a) => a.id !== asset.id) : [...old, asset].slice(-most)))
  }
  return (
    <Dialog
      size="huge"
      className="pg-picker"
      title={many ? t('Choose pictures') : t('Choose a picture')}
      close={close}
      footer={
        (many || chosen.length > 0) && (
          <>
            <Button onClick={close}>{t('Cancel')}</Button>
            <Button kind="main" disabled={!chosen.length} onClick={() => finish(chosen)}>
              {!many ? t('Use this picture') : chosen.length > 1 ? t('Add {n} pictures', { n: chosen.length }) : t('Add')}
            </Button>
          </>
        )
      }
    >
      <DropZone onFiles={(files) => void uploads.add(files.filter((f) => f.type.startsWith('image/')))} accept={IMAGES} className="pg-drop">
        <PickBar q={q} setQ={setQ} onFiles={(files) => void uploads.add(files)} />
        {uploads.items.map((u) => (
          <div key={u.key} className="pg-upload">
            {u.preview && <img src={u.preview} alt="" />}
            <span className="clip">{u.name}</span>
            {u.error ? (
              <>
                <span className="t-red">{u.error}</span>
                <IconButton icon="close" label={t('Close')} bare small onClick={() => uploads.drop(u.key)} />
              </>
            ) : (
              <span className="mono faint">{Math.round(u.part * 100)}%</span>
            )}
          </div>
        ))}
        {error ? (
          <Alert tone="red" title={error.message} action={<Button small onClick={() => void load()}>{t('Try again')}</Button>} />
        ) : !items ? (
          <Worm />
        ) : !items.length ? (
          <Empty icon="image" title={q ? t('No picture fits this search.') : t('No pictures in the library yet')} note={q ? undefined : t('Drop files here, or press “Upload”.')} small />
        ) : (
          <>
            <div className="pg-grid">
              {items.map((a) => (
                <button key={a.id} type="button" aria-pressed={chosen.some((c) => c.id === a.id)} onClick={() => press(a)} title={a.title}>
                  <Thumb media={{ assetId: a.id, kind: a.kind, thumb: a.thumb }} alt={a.alt || a.title} />
                  <span className="clip">{a.title}</span>
                  {chosen.some((c) => c.id === a.id) && <i>{many ? chosen.findIndex((c) => c.id === a.id) + 1 : <Icon name="check" />}</i>}
                </button>
              ))}
            </div>
            {more && (
              <Button small className="pg-more" onClick={() => void load(items.at(-1)!.createdAt)}>
                {t('Show more')}
              </Button>
            )}
          </>
        )}
      </DropZone>
    </Dialog>
  )
}

function PickBar({ q, setQ, onFiles }: { q: string; setQ: (q: string) => void; onFiles: (files: File[]) => void }) {
  return (
    <div className="pg-pickbar">
      <Search value={q} onChange={setQ} placeholder={t('Search the library')} />
      <DropZone onFiles={onFiles} accept={IMAGES} label={t('Upload')} />
    </div>
  )
}

const ALT = () => t('Say what can be seen, for people who cannot see it and for Google.')

export function PictureField({ label, value, onChange, wrong }: { label: string; value: Picture | null; onChange: (value: Picture | null, typing?: boolean) => void; wrong?: string | null }) {
  const desk = useDesk()
  const [picking, setPicking] = useState(false)
  const shown = value ? desk.media[value.assetId] : undefined
  return (
    <div className="field">
      <span className="label">{label}</span>
      {value ? (
        <div className="pg-picture">
          <button type="button" className="pg-shot" onClick={() => setPicking(true)} aria-label={t('Change the picture')}>
            {shown ? <img src={shown.src} alt="" draggable={false} /> : <Thumb media={{ assetId: value.assetId, kind: 'image', thumb: true }} />}
          </button>
          <div>
            <TextField label={t('What can be seen?')} value={value.alt} maxLength={300} placeholder="Segelas kopi susu di meja kayu" onChange={(alt) => onChange({ ...value, alt }, true)} wrong={wrong} hint={value.alt ? undefined : ALT()} />
            <div className="row tight">
              <Button small onClick={() => setPicking(true)}>{t('Change')}</Button>
              <Button small kind="plain" onClick={() => onChange(null)}>{t('Take out')}</Button>
            </div>
          </div>
        </div>
      ) : (
        <button type="button" className="pg-add-picture" onClick={() => setPicking(true)}>
          <Icon name="image" />
          {t('Choose a picture')}
        </button>
      )}
      {picking && (
        <PicturePicker
          close={() => setPicking(false)}
          done={([picture]) => {
            void desk.learn([picture.assetId])
            onChange({ ...picture, alt: picture.alt || (value?.assetId === picture.assetId ? value.alt : '') })
          }}
        />
      )}
    </div>
  )
}

export function PicturesField({ label, max, value, onChange }: { label: string; max: number; value: Picture[]; onChange: (value: Picture[], typing?: boolean) => void }) {
  const desk = useDesk()
  const [picking, setPicking] = useState(false)
  const move = (from: number, to: number) => {
    const next = [...value]
    next.splice(to, 0, ...next.splice(from, 1))
    onChange(next)
  }
  return (
    <div className="field">
      <span className="label">
        {label}
        <em>{`${value.length} / ${max}`}</em>
      </span>
      {value.map((p, i) => {
        const shown = desk.media[p.assetId]
        return (
          <div className="pg-picture is-row" key={`${p.assetId}-${i}`}>
            <span className="pg-shot">{shown ? <img src={shown.src} alt="" draggable={false} /> : <Thumb media={{ assetId: p.assetId, kind: 'image', thumb: true }} />}</span>
            <input className="input is-small" value={p.alt} maxLength={300} aria-label={t('What can be seen?')} placeholder={t('What can be seen?')} onChange={(e) => onChange(value.map((x, n) => (n === i ? { ...x, alt: e.target.value } : x)), true)} />
            <IconButton icon="up" label={t('Move up')} bare small disabled={!i} onClick={() => move(i, i - 1)} />
            <IconButton icon="down" label={t('Move down')} bare small disabled={i === value.length - 1} onClick={() => move(i, i + 1)} />
            <IconButton icon="close" label={t('Take out')} bare small onClick={() => onChange(value.filter((_, n) => n !== i))} />
          </div>
        )
      })}
      {value.length < max && (
        <button type="button" className={cx('pg-add-picture', value.length > 0 && 'is-low')} onClick={() => setPicking(true)}>
          <Icon name="image" />
          {value.length ? t('Add more pictures') : t('Choose pictures')}
        </button>
      )}
      {picking && (
        <PicturePicker
          many
          most={max - value.length}
          close={() => setPicking(false)}
          done={(list) => {
            void desk.learn(list.map((p) => p.assetId))
            onChange([...value, ...list].slice(0, max))
          }}
        />
      )}
    </div>
  )
}
