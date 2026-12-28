import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as Press, type RefObject } from 'react'
import { Button, IconButton, TextArea, cx } from '../../ui/controls.tsx'
import { Dot } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Thumb, type Upload } from '../../ui/media.tsx'
import { Popover, usePhone } from '../../ui/overlay.tsx'
import { t, tn } from '../../app/i18n.ts'
import type { MediaItem } from '../../../shared/posts.ts'

const move = <T,>(list: T[], from: number, to: number) => {
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

type Drag = { from: number; over: number; dx: number; dy: number }
/**
 * Tiles that change places under a finger or a mouse. With a mouse the tile follows at once; with a finger after a short hold, so
 * that scrolling over the tiles still works.
 */
function useSort(box: RefObject<HTMLElement | null>, onMove: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const spots = useRef<DOMRect[]>([])
  const dragged = useRef(false)
  const press = (from: number) => (event: Press<HTMLElement>) => {
    dragged.current = false
    if (event.button || !box.current) return
    const { clientX: x, clientY: y, pointerId, currentTarget: tile } = event
    const finger = event.pointerType !== 'mouse'
    let on = false
    let over = from
    const begin = () => {
      on = true
      dragged.current = true
      spots.current = [...box.current!.querySelectorAll('[data-tile]')].map((el) => el.getBoundingClientRect())
      try {
        tile.setPointerCapture(pointerId)
      } catch {}
      if (finger) navigator.vibrate?.(10)
      setDrag({ from, over, dx: 0, dy: 0 })
    }
    const timer = finger ? setTimeout(begin, 260) : 0
    const moving = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      const dx = e.clientX - x
      const dy = e.clientY - y
      if (!on) {
        if (finger) return void (Math.hypot(dx, dy) > 9 && stop())
        if (Math.hypot(dx, dy) < 6) return
        begin()
      }
      const distance = spots.current.map((r) => Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)))
      over = distance.indexOf(Math.min(...distance))
      setDrag({ from, over, dx, dy })
    }
    const still = (e: TouchEvent) => on && e.preventDefault()
    const stop = () => {
      clearTimeout(timer)
      removeEventListener('pointermove', moving)
      removeEventListener('pointerup', done)
      removeEventListener('pointercancel', cancel)
      removeEventListener('touchmove', still)
      setDrag(null)
    }
    const done = () => {
      const moved = on && over !== from
      stop()
      if (moved) onMove(from, over)
    }
    const cancel = () => stop()
    addEventListener('pointermove', moving)
    addEventListener('pointerup', done)
    addEventListener('pointercancel', cancel)
    addEventListener('touchmove', still, { passive: false })
  }
  /** Where a tile would be if the finger let go now. */
  const place = (i: number) => {
    if (!drag) return i
    if (i === drag.from) return drag.over
    return drag.from < drag.over && i > drag.from && i <= drag.over ? i - 1 : drag.over < drag.from && i >= drag.over && i < drag.from ? i + 1 : i
  }
  const style = (i: number): CSSProperties | undefined => {
    if (!drag) return undefined
    if (i === drag.from) return { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.04)`, zIndex: 3, transition: 'none' }
    const [a, b] = [spots.current[i], spots.current[place(i)]]
    return a && b ? { transform: `translate(${b.left - a.left}px, ${b.top - a.top}px)` } : undefined
  }
  return { press, place, style, sorting: drag !== null, wasDragged: () => dragged.current }
}

type Props = {
  media: MediaItem[]
  onChange: (media: MediaItem[]) => void
  uploads?: Upload[]
  onDropUpload?: (key: string) => void
  onRetry?: (key: string) => void
  onUpload?: () => void
  onLibrary?: () => void
  small?: boolean
}
/** The files of a post in their order. A press on one opens its description and the buttons to move or remove it. */
export function Files({ media, onChange, uploads = [], onDropUpload, onRetry, onUpload, onLibrary, small }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const phone = usePhone()
  const [open, setOpen] = useState<{ index: number; anchor: HTMLElement } | null>(null)
  const { press, place, style, sorting, wasDragged } = useSort(box, (from, to) => onChange(move(media, from, to)))
  const item = open && media[open.index]
  const shift = (step: number) => {
    if (!open) return
    onChange(move(media, open.index, open.index + step))
    const index = open.index + step
    requestAnimationFrame(() => {
      const anchor = box.current?.querySelectorAll<HTMLElement>('[data-tile]')[index]
      if (anchor) setOpen({ index, anchor })
    })
  }
  if (!media.length && !uploads.length && !small)
    return (
      <div className="cmp-drop">
        <Icon name="image" />
        <p>
          {phone ? t('Add photos or a video') : t('Drop photos or a video here')}
          {!phone && <small>{t('You can also paste a picture.')}</small>}
        </p>
        <div className="row wrap">
          {onUpload && <Button icon="upload" onClick={onUpload}>{phone ? t('From this phone') : t('Upload')}</Button>}
          {onLibrary && <Button icon="library" onClick={onLibrary}>{t('From the library')}</Button>}
        </div>
      </div>
    )
  return (
    <div className={cx('cmp-files', small && 'is-small', sorting && 'is-sorting')} ref={box} role="list">
      {media.map((one, i) => (
        <div key={one.assetId + media.slice(0, i).filter((other) => other.assetId === one.assetId).length} className={cx('cmp-tile', open?.index === i && 'is-open')} data-tile role="listitem" style={style(i)}>
          <button
            type="button"
            onPointerDown={press(i)}
            onContextMenu={(e) => sorting && e.preventDefault()}
            onClick={(e) => !wasDragged() && setOpen({ index: i, anchor: e.currentTarget.parentElement! })}
            aria-label={t('File {n}: {name}. Describe, move or remove it.', { n: i + 1, name: one.title })}
          >
            <Thumb media={one} durationMs={one.durationMs} />
            {media.length > 1 && <b>{place(i) + 1}</b>}
            {one.alt.trim() && one.kind === 'image' && <em>Alt</em>}
            {one.kind === 'document' && <small>{one.title}</small>}
          </button>
          <IconButton icon="close" label={t('Remove file {n}', { n: i + 1 })} small className="cmp-off" onClick={() => onChange(media.filter((_, j) => j !== i))} />
        </div>
      ))}
      {uploads.map((up) => (
        <Arriving key={up.key} upload={up} onDrop={() => onDropUpload?.(up.key)} onRetry={onRetry && (() => onRetry(up.key))} />
      ))}
      {(onUpload || onLibrary) && (
        <div className="cmp-add">
          {onUpload && (
            <button type="button" onClick={onUpload}>
              <Icon name="plus" />
              {t('Add')}
            </button>
          )}
          {onLibrary && (
            <button type="button" onClick={onLibrary}>
              <Icon name="library" />
              {t('Library')}
            </button>
          )}
        </div>
      )}
      {open && item && (
        <Popover anchor={open.anchor} close={() => setOpen(null)} label={t('File {n}', { n: open.index + 1 })}>
          <div className="cmp-file">
            <TextArea
              label={t(item.kind === 'image' ? 'What is in the picture?' : item.kind === 'video' ? 'What is in the video?' : 'What is in the file?')}
              hint={t('For people who cannot see it. It also helps people find the post.')}
              value={item.alt}
              maxLength={1000}
              rows={3}
              onChange={(alt) => onChange(media.map((m, j) => (j === open.index ? { ...m, alt } : m)))}
            />
            <div className="row tight">
              {media.length > 1 && (
                <>
                  <IconButton icon="back" label={t('Move forward')} disabled={open.index === 0} onClick={() => shift(-1)} />
                  <span className="mono faint">
                    {open.index + 1}/{media.length}
                  </span>
                  <IconButton icon="next" label={t('Move back')} disabled={open.index === media.length - 1} onClick={() => shift(1)} />
                </>
              )}
              <Button kind="danger" small icon="trash" className="push" onClick={() => (onChange(media.filter((_, j) => j !== open.index)), setOpen(null))}>
                {t('Remove')}
              </Button>
            </div>
          </div>
        </Popover>
      )}
    </div>
  )
}

/** What to do about files that did not arrive. The reason is said when the file itself is the problem. */
export function Lost({ uploads }: { uploads: Upload[] }) {
  const refused = uploads.filter((one) => one.error && one.refused)
  const others = uploads.filter((one) => one.error && !one.refused)
  if (!refused.length && !others.length) return null
  return (
    <ul className="cmp-remarks">
      {refused.map((one) => (
        <li key={one.key} className="is-block" role="alert">
          <Dot tone="red" />
          <span>
            {one.name}: {one.error}
          </span>
        </li>
      ))}
      {others.length > 0 && (
        <li className="is-block" role="alert">
          <Dot tone="red" />
          <span>{tn(others.length, 'One file did not arrive. Try it again or take it out.', '{n} files did not arrive. Try them again or take them out.')}</span>
        </li>
      )}
    </ul>
  )
}

/** A file on its way, with its own picture from the first moment. */
export function Arriving({ upload, onDrop, onRetry, className = 'cmp-tile' }: { upload: Upload; onDrop: () => void; onRetry?: () => void; className?: string }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 120)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className={cx(className, 'is-arriving', upload.error && 'is-lost')} role="listitem" aria-label={upload.name}>
      <span className="thumb">
        {upload.preview ? <img src={upload.preview} alt="" /> : !upload.error && <Icon name={upload.kind === 'video' ? 'video' : upload.kind === 'document' ? 'pages' : 'image'} />}
        {upload.error ? (
          <span className="cmp-lost">
            <strong>{upload.refused ? t('Does not work here') : t('Did not arrive')}</strong>
            {onRetry && !upload.refused && (
              <Button small onClick={onRetry}>
                {t('Again')}
              </Button>
            )}
          </span>
        ) : (
          shown && (
            <span className="cmp-progress" role="progressbar" aria-valuenow={Math.round(upload.part * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={t('Uploading {name}', { name: upload.name })}>
              <i style={{ transform: `scaleX(${Math.max(0.04, upload.part)})` }} />
            </span>
          )
        )}
      </span>
      {upload.error && <IconButton icon="close" label={t('Remove {name}', { name: upload.name })} small className="cmp-off" onClick={onDrop} />}
    </div>
  )
}
