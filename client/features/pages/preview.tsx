import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import letters from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'
import { t } from '../../app/i18n.ts'
import { cx } from '../../ui/controls.tsx'
import { TOPICS, articleHead, hasTopics, renderPage, siteOf, type PageChoices, type PageDoc, type PageKind, type PageMedia, type RenderEnv } from '../../../shared/pages.ts'
import type { BrandId } from '../../../shared/brands.ts'

export type Device = 'phone' | 'computer'
export type Pick = { id: string; scroll: boolean }
const WIDTH: Record<Device, number> = { phone: 390, computer: 1280 }

/** The websites load their fonts from the internet; the preview borrows the one that the dashboard already has. */
let font: Promise<ArrayBuffer | null> | null = null
const fontBytes = () => (font ??= fetch(new URL(letters, import.meta.url)).then((r) => (r.ok ? r.arrayBuffer() : null), () => null))

type Props = {
  id: string
  brand: BrandId
  kind: PageKind
  doc: PageDoc
  media: PageMedia
  choices: PageChoices | undefined
  device: Device
  picked: Pick | null
  onPick: (block: string) => void
  onKey: (key: string, shift: boolean) => void
  /** For whoever writes: pale examples where something is still empty. Without them it is exactly what goes online. */
  examples?: boolean
  /** For reading only: blocks have no frames. */
  quiet?: boolean
  bare?: boolean
}

/**
 * The page as visitors will see it. It is drawn in a closed frame that cannot reach the dashboard; this side sends the finished HTML
 * and hears which block somebody pressed.
 */
export function Preview({ id, brand, kind, doc, media, choices, device, picked, onPick, onKey, examples, quiet, bare }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [ready, setReady] = useState(0)
  const env = useMemo<RenderEnv>(
    () => ({
      site: siteOf(brand),
      kind,
      picture: (asset) => media[asset] ?? null,
      page: (page) => choices?.pages.find((p) => p.id === page)?.path ?? (choices ? null : '/'),
      link: (link) => {
        const found = choices?.links.find((l) => l.id === link)
        return found ? { code: found.code, kind: found.kind, url: found.url } : choices ? null : { code: '-', kind: 'url', url: '' }
      },
      preview: true,
      examples,
    }),
    [brand, kind, media, choices, examples],
  )
  const html = useMemo(() => renderPage(doc, env), [doc, env])
  const topic = hasTopics(brand) ? (TOPICS.find((x) => x.id === doc.topic)?.name ?? '') : doc.topic
  const head = useMemo(() => (kind === 'article' ? articleHead(doc, env, topic) : ''), [kind, doc, env, topic])

  const handlers = useRef({ onPick, onKey })
  handlers.current = { onPick, onKey }
  const post = (message: object) => frame.current?.contentWindow?.postMessage(message, '*')
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || !event.data || typeof event.data !== 'object') return
      const { type } = event.data
      if (type === 'ready') {
        setReady((n) => n + 1)
        void fontBytes().then((bytes) => bytes && post({ type: 'font', bytes }))
      }
      if (type === 'pick' && typeof event.data.id === 'string') handlers.current.onPick(event.data.id)
      if (type === 'key' && typeof event.data.key === 'string') handlers.current.onKey(event.data.key, !!event.data.shift)
    }
    window.addEventListener('message', hear)
    return () => window.removeEventListener('message', hear)
  }, [])
  const empty = t('This page is still empty.')
  useEffect(() => {
    if (ready) post({ type: 'page', html, head, empty, quiet: !!quiet })
  }, [ready, html, head, empty, quiet])
  useEffect(() => {
    if (ready) post({ type: 'pick', id: quiet ? '' : (picked?.id ?? ''), scroll: !!picked?.scroll })
  }, [ready, picked, quiet])

  useLayoutEffect(() => {
    const box = stage.current!
    const measure = () => setSize({ w: box.clientWidth, h: box.clientHeight })
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(box)
    return () => watcher.disconnect()
  }, [])
  const gap = bare ? 0 : 20
  const width = WIDTH[device]
  const scale = Math.min(1, Math.max(0.1, (size.w - gap * 2) / width))
  const room = Math.max(200, size.h - gap * 2)
  const height = device === 'phone' && !bare ? Math.min(844, room / scale) : room / scale
  return (
    <div className={cx('pg-stage', bare && 'is-bare')} ref={stage}>
      <div className="pg-screen" data-device={device} style={{ width: width * scale, height: height * scale }}>
        <iframe
          ref={frame}
          key={id}
          src={`/api/pages/frame/${id}`}
          sandbox="allow-scripts"
          title={t('Preview of the page')}
          tabIndex={-1}
          style={{ width, height, transform: scale === 1 ? undefined : `scale(${scale})` }}
        />
      </div>
    </div>
  )
}
