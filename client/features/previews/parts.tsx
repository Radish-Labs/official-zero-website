import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../ui/icons.tsx'
import { cx } from '../../ui/controls.tsx'
import { fileUrl } from '../../ui/media.tsx'
import { useLayer } from '../../ui/overlay.tsx'
import { t } from '../../app/i18n.ts'
import { duration } from '../../../shared/money.ts'
import type { MediaItem } from '../../../shared/posts.ts'
import type { Platform } from '../../../shared/platforms.ts'

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/* ---- Size ---- */

/** Somebody opened the whole caption. From then on the preview may get longer, but never smaller. */
const Hold = createContext<{ current: boolean }>({ current: false })

/** Draws a preview at the width that the network really uses, and makes the whole drawing smaller when there is less room. */
export function Fitted({ width, maxHeight, least = 0.5, about, children }: { width: number; maxHeight?: number; least?: number; about: string; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const held = useRef(false)
  const [size, setSize] = useState({ scale: 1, height: 0 })
  useLayoutEffect(() => {
    held.current = false
  }, [about, width])
  useLayoutEffect(() => {
    const measure = () => {
      const room = outer.current!.clientWidth
      const height = inner.current!.offsetHeight
      if (!room || !height) return
      setSize((old) => {
        let scale = Math.min(1, room / width)
        if (held.current) scale = Math.min(scale, old.scale)
        else if (maxHeight) scale = Math.min(scale, Math.max(least, maxHeight / height))
        return old.scale === scale && old.height === height ? old : { scale, height }
      })
    }
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(outer.current!)
    watcher.observe(inner.current!)
    return () => watcher.disconnect()
  }, [width, maxHeight, least, about])
  return (
    <Hold.Provider value={held}>
      <div ref={outer} className="pv-fit" style={{ height: size.height ? size.height * size.scale : undefined }}>
        <div ref={inner} style={{ width, marginLeft: -width / 2, transform: `scale(${size.scale})` }}>
          {children}
        </div>
      </div>
    </Hold.Provider>
  )
}

/* ---- Words ---- */

const TOKEN =
  /(https?:\/\/[^\s]*[^\s.,;:!?)"'\]]|(?<![\p{L}\p{N}_./@-])(?:[a-z0-9-]+\.)+(?:com|co|id|net|org|io|shop|store|me|link)(?![\p{L}\p{N}])(?:\/[^\s]*[^\s.,;:!?)"'\]])?|(?<![\p{L}\p{N}_&/])#[\p{L}\p{N}_]+|(?<![\p{L}\p{N}_./])@[a-z0-9_](?:[a-z0-9_.]*[a-z0-9_])?)/giu
const PLAIN_LINKS: Platform[] = ['instagram', 'tiktok', 'shopee']

/** Hashtags, mentions and links in the colour of the network. Nothing in a preview can be opened by accident. */
export function rich(text: string, platform: Platform): ReactNode[] {
  return text.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return part
    const link = !/^[#@]/.test(part)
    if (link && PLAIN_LINKS.includes(platform)) return part
    if (link && platform === 'x') {
      const bare = part.replace(/^https?:\/\/(www\.)?/, '')
      return <em key={i}>{bare.length > 28 ? bare.slice(0, 27) + '…' : bare}</em>
    }
    return <em key={i}>{part}</em>
  })
}

/** Shows as many lines as the network does, and the rest after a tap on “more”. */
export function Fold({ text, lines, more, before, platform, className }: { text: string; lines: number; more: string; before?: ReactNode; platform: Platform; className?: string }) {
  const box = useRef<HTMLParagraphElement>(null)
  const probe = useRef<HTMLSpanElement>(null)
  const held = useContext(Hold)
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState<number | null>(null)
  useEffect(() => setOpen(false), [text])
  useLayoutEffect(() => {
    // Without any text there is nothing on the screen to measure.
    if (open || !box.current) return
    const measure = () => {
      const line = probe.current
      if (!box.current || !line) return
      const tail = line.nextElementSibling as HTMLElement
      const most = lines * parseFloat(getComputedStyle(box.current).lineHeight) + 3
      const fits = (value: string) => {
        line.textContent = value
        tail.hidden = value === text
        return line.parentElement!.offsetHeight <= most
      }
      if (fits(text)) return setCut(null)
      let low = 0
      let high = text.length
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (fits(text.slice(0, middle).trimEnd())) low = middle
        else high = middle - 1
      }
      // Never through the middle of an emoji, and through a word only when it is a very long one.
      if (/[\uD800-\uDBFF]/.test(text[low - 1] ?? '')) low--
      const word = /\S/.test(text[low] ?? ' ') ? (/\S+$/.exec(text.slice(0, low))?.[0].length ?? 0) : 0
      setCut(word && word < 24 ? low - word : low)
    }
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(box.current)
    void document.fonts?.ready.then(measure)
    return () => watcher.disconnect()
  }, [text, lines, more, open])
  if (!text.trim() && !before) return null
  const short = !open && cut !== null
  return (
    <p ref={box} className={cx('pv-words', className)}>
      {!open && (
        <span className="pv-probe" aria-hidden="true">
          {before}
          <span ref={probe} />
          <span className="pv-more">{more}</span>
        </span>
      )}
      {before}
      {rich(short ? text.slice(0, cut).replace(more.startsWith('…') ? /[\s.,…]+$/ : /\s+$/, '') : text, platform)}
      {short && (
        <button type="button" className="pv-more" onClick={() => ((held.current = true), setOpen(true))}>
          {more}
        </button>
      )}
    </p>
  )
}

/** A quick drag here is ours. Otherwise the browser takes it for the start of a glide, and the next tap would only stop that. */
const ownDrag = (el: HTMLElement | null) => el?.addEventListener('touchmove', keepDrag, { passive: false })
const keepDrag = (event: TouchEvent) => event.cancelable && event.preventDefault()

/* ---- Slides ---- */

/** A row that people swipe, with arrows for a mouse. Fast presses count from the slide that the row is on its way to. */
export function Slides({ at, onAt, count, children, className }: { at: number; onAt: (at: number) => void; count: number; children: ReactNode; className?: string }) {
  const row = useRef<HTMLDivElement>(null)
  const goal = useRef(0)
  const quiet = useRef(0)
  const first = useRef(true)
  useLayoutEffect(() => {
    const el = row.current!
    const now = Math.round(el.scrollLeft / Math.max(1, el.clientWidth))
    const jump = first.current || calm() || Math.abs(now - at) > 1
    first.current = false
    goal.current = at
    if (now === at) return
    quiet.current = jump ? 0 : Date.now() + 700
    el.scrollTo({ left: at * el.clientWidth, behavior: jump ? 'instant' : 'smooth' })
  }, [at, count])
  return (
    <div className={cx('pv-slides', className)}>
      <div
        ref={row}
        className="pv-row"
        role="group"
        aria-label={t('{n} slides', { n: count })}
        onScroll={(event) => {
          const el = event.currentTarget
          const now = Math.round(el.scrollLeft / Math.max(1, el.clientWidth))
          if (now === goal.current) quiet.current = 0
          else if (Date.now() > quiet.current) onAt((goal.current = Math.max(0, Math.min(count - 1, now))))
        }}
      >
        {children}
      </div>
      {at > 0 && (
        <button type="button" className="pv-turn is-back" aria-label={t('Previous slide')} onClick={(e) => (e.stopPropagation(), onAt(at - 1))}>
          <Icon name="back" />
        </button>
      )}
      {at < count - 1 && (
        <button type="button" className="pv-turn" aria-label={t('Next slide')} onClick={(e) => (e.stopPropagation(), onAt(at + 1))}>
          <Icon name="next" />
        </button>
      )}
    </div>
  )
}

export const Dots = ({ at, count, most = 7 }: { at: number; count: number; most?: number }) => {
  if (count < 2) return null
  // Long rows show a few dots that move along, as the networks do.
  const from = Math.max(0, Math.min(at - Math.floor(most / 2), count - most))
  return (
    <span className="pv-dots" aria-label={t('Slide {n} of {count}', { n: at + 1, count })}>
      {Array.from({ length: Math.min(most, count) }, (_, i) => (
        <i key={i} className={cx(from + i === at && 'is-on', count > most && (i === 0 || i === most - 1) && 'is-small')} />
      ))}
    </span>
  )
}

/* ---- Photos, videos and documents ---- */

/** Once somebody turns the sound on, the next videos have it too. */
let loud = false

type ShotProps = { brand: string; item: MediaItem; /** What people read above a PDF. What it is called in the library stays here. */ title?: string; fit?: 'cover' | 'contain'; /** What fills the room around a file that is not cut. */ blur?: boolean; active?: boolean; onZoom?: () => void; className?: string; style?: CSSProperties; bar?: boolean }
export function Shot({ brand, item, title = '', fit = 'cover', blur = false, active = true, onZoom, className, style, bar = true }: ShotProps) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [item.assetId])
  if (item.kind === 'document')
    return (
      <div className={cx('pv-shot is-paper', className)} style={style}>
        <Icon name="pages" />
        {title.trim() ? <strong>{title}</strong> : <span className="pv-hint">{t('There is no title yet.')}</span>}
        <a href={fileUrl(brand, item.assetId)} target="_blank" rel="noreferrer">
          {t('Open the file')}
        </a>
      </div>
    )
  if (item.kind === 'video') return <Film {...{ brand, item, fit, blur, active, className, style, bar }} />
  return (
    <div className={cx('pv-shot', className)} style={style}>
      {blur && fit === 'contain' && !broken && <img className="pv-blur" src={fileUrl(brand, item.assetId, item.thumb ? 'thumb' : 'file')} alt="" aria-hidden="true" />}
      {broken ? (
        <span className="pv-broken">
          <Icon name="image" />
          {t('This photo could not be loaded.')}
        </span>
      ) : (
        <img src={fileUrl(brand, item.assetId)} alt={item.alt} style={{ objectFit: fit }} draggable={false} onError={() => setBroken(true)} />
      )}
      {onZoom && !broken && <button type="button" className="pv-zoom" aria-label={t('Show it large')} onClick={onZoom} />}
    </div>
  )
}

function Film({ brand, item, fit, blur, active, className, style, bar }: ShotProps) {
  const video = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<{ playing: boolean; muted: boolean; at: number; total: number; broken: boolean }>({ playing: false, muted: !loud, at: 0, total: (item.durationMs ?? 0) / 1000, broken: false })
  const change = (part: Partial<typeof state>) => setState((old) => ({ ...old, ...part }))
  useEffect(() => {
    const el = video.current
    if (!el) return
    el.muted = !loud
    change({ muted: !loud })
    if (!active) return void el.pause()
    if (calm()) return
    el.play().catch((error: Error) => {
      // Browsers only start with sound after somebody has touched the page. A pause before the file is there also ends up here,
      // and then it has to stay paused.
      if (error.name !== 'NotAllowedError' || el.muted) return
      el.muted = true
      change({ muted: true })
      el.play().catch(() => {})
    })
  }, [active, item.assetId])
  const seek = (event: React.PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const el = video.current
    if (!el || !Number.isFinite(el.duration)) return
    el.currentTime = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * el.duration
  }
  return (
    <div className={cx('pv-shot is-film', !state.playing && 'is-paused', className)} style={style}>
      {blur && fit === 'contain' && item.poster && <img className="pv-blur" src={fileUrl(brand, item.assetId, 'poster')} alt="" aria-hidden="true" />}
      <video
        ref={video}
        key={item.assetId}
        src={fileUrl(brand, item.assetId)}
        poster={item.poster ? fileUrl(brand, item.assetId, 'poster') : item.thumb ? fileUrl(brand, item.assetId, 'thumb') : undefined}
        style={{ objectFit: fit }}
        aria-label={item.alt || item.title}
        loop
        muted
        playsInline
        preload="metadata"
        onPlay={() => change({ playing: true })}
        onPause={() => change({ playing: false })}
        onTimeUpdate={(e) => change({ at: e.currentTarget.currentTime })}
        onLoadedMetadata={(e) => change({ total: e.currentTarget.duration })}
        onError={() => change({ broken: true, playing: false })}
      />
      {state.broken ? (
        <span className="pv-broken is-note">
          {t('This browser cannot play the video.')}
          <a href={fileUrl(brand, item.assetId) + '?download'}>{t('Download it')}</a>
        </span>
      ) : (
        <button type="button" className="pv-play" aria-label={state.playing ? t('Pause') : t('Play')} onClick={() => toggle(video.current)}>
          <span>
            <Icon name="play" />
          </span>
        </button>
      )}
      {!state.broken && (
        <button
          type="button"
          className="pv-sound"
          aria-label={state.muted ? t('Sound on') : t('Sound off')}
          title={state.muted ? t('Sound on') : t('Sound off')}
          onClick={(event) => {
            event.stopPropagation()
            const el = video.current!
            loud = el.muted
            el.muted = !el.muted
            change({ muted: el.muted })
            if (loud && el.paused) void el.play().catch(() => {})
          }}
        >
          <Icon name={state.muted ? 'mute' : 'sound'} />
        </button>
      )}
      {bar && !state.broken && !!state.total && (
        <span
          ref={ownDrag}
          className="pv-bar"
          role="slider"
          tabIndex={0}
          aria-label={t('Position in the video')}
          aria-valuemin={0}
          aria-valuemax={Math.round(state.total)}
          aria-valuenow={Math.round(state.at)}
          onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), seek(e))}
          onPointerMove={(e) => e.buttons > 0 && seek(e)}
          onKeyDown={(e) => {
            const by = { ArrowLeft: -2, ArrowRight: 2 }[e.key]
            if (!by || !video.current) return
            e.preventDefault()
            e.stopPropagation()
            video.current.currentTime = Math.max(0, Math.min(state.total, video.current.currentTime + by))
          }}
        >
          <i style={{ width: `${(state.at / state.total) * 100}%` }} />
          <b>
            {duration(state.at * 1000)} / {duration(state.total * 1000)}
          </b>
        </span>
      )}
    </div>
  )
}

const toggle = (video: HTMLVideoElement | null) => {
  if (!video) return false
  if (video.paused) void video.play().catch(() => {})
  else video.pause()
  return true
}
/** Plays or pauses the video that is in view inside this box. False when there is none. */
export function togglePlay(box: HTMLElement | null): boolean {
  const middle = box && box.getBoundingClientRect()
  const all = [...(box?.querySelectorAll<HTMLVideoElement>('.pv video') ?? [])]
  return toggle(
    all.find((video) => {
      const at = video.getBoundingClientRect()
      const x = at.left + at.width / 2
      return !!middle && x > middle.left && x < middle.right
    }) ?? all[0] ?? null,
  )
}

/* ---- The whole picture ---- */

/** One file as large as the window allows. A tap on a photo shows its real pixels, for reading small print. */
export function Lightbox({ brand, items, at, onAt, close }: { brand: string; items: MediaItem[]; at: number; onAt: (at: number) => void; close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [real, setReal] = useState(false)
  const finger = useRef<number | null>(null)
  const item = items[at]
  useLayer(box, close)
  useEffect(() => setReal(false), [at])
  const step = (by: number) => items[at + by] && onAt(at + by)
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      if (!by) return
      event.preventDefault()
      event.stopPropagation()
      step(by)
    }
    document.addEventListener('keydown', keys, true)
    return () => document.removeEventListener('keydown', keys, true)
  })
  if (!item) return null
  return createPortal(
    <div
      ref={box}
      className={cx('pv-large', real && 'is-real')}
      role="dialog"
      aria-modal="true"
      aria-label={t('Large view')}
      tabIndex={-1}
      onClick={(e) => e.target === e.currentTarget && close()}
      onTouchStart={(e) => (finger.current = e.touches.length > 1 || real ? null : e.touches[0].clientX)}
      onTouchEnd={(e) => {
        const by = finger.current === null ? 0 : finger.current - e.changedTouches[0].clientX
        if (Math.abs(by) > 48) step(Math.sign(by))
      }}
    >
      {item.kind === 'video' ? (
        <video key={item.assetId} src={fileUrl(brand, item.assetId)} poster={item.poster ? fileUrl(brand, item.assetId, 'poster') : undefined} controls autoPlay playsInline loop />
      ) : (
        <img key={item.assetId} src={fileUrl(brand, item.assetId)} alt={item.alt} onClick={() => setReal(!real)} title={real ? t('Fit in the window') : t('Real size')} />
      )}
      <button type="button" className="pv-large-close" aria-label={t('Close')} onClick={close}>
        <Icon name="close" />
      </button>
      {items.length > 1 && (
        <>
          <button type="button" className="pv-large-turn is-back" aria-label={t('Previous slide')} disabled={!at} onClick={() => step(-1)}>
            <Icon name="back" />
          </button>
          <button type="button" className="pv-large-turn" aria-label={t('Next slide')} disabled={at === items.length - 1} onClick={() => step(1)}>
            <Icon name="next" />
          </button>
        </>
      )}
      <p>
        {items.length > 1 && <b>{t('{n} of {count}', { n: at + 1, count: items.length })}</b>}
        {item.width && item.height ? <span className="mono">{`${item.width} × ${item.height}`}</span> : null}
        {item.alt && <span>{item.alt}</span>}
      </p>
    </div>,
    document.body,
  )
}
