import { useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { Icon } from './icons.tsx'
import { Button, cx } from './controls.tsx'
import { filesOf, holdsFiles, useDropAnywhere } from './drop.ts'
import { ApiError, api } from '../app/api.ts'
import { freshKey } from '../app/once.ts'
import { useBrandId } from '../app/session.tsx'
import { t } from '../app/i18n.ts'
import { duration } from '../../shared/money.ts'
import type { Asset } from '../../shared/types.ts'

type Kind = 'image' | 'video' | 'document'
/** Files are private to their brand, so every address carries it. */
export const fileUrl = (brand: string, assetId: string, kind: 'file' | 'thumb' | 'poster' = 'file') => `/api/b/${brand}/assets/${assetId}/${kind}`

/** The small picture of a file. It never plays by itself. */
export function Thumb({ media, alt = '', count, durationMs, className, style, children }: { media: { assetId: string; kind: Kind; thumb: boolean } | null; alt?: string; count?: number; durationMs?: number | null; className?: string; style?: CSSProperties; children?: ReactNode }) {
  const brand = useBrandId()
  const [broken, setBroken] = useState(false)
  return (
    <span className={cx('thumb', className)} style={style}>
      {media && (media.thumb || media.kind === 'image') && !broken ? (
        <img src={fileUrl(brand, media.assetId, media.thumb ? 'thumb' : 'file')} alt={alt} loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <Icon name={!media ? 'text' : media.kind === 'video' ? 'video' : media.kind === 'document' ? 'pages' : 'image'} />
      )}
      {media?.kind === 'video' ? (
        <span className="thumb-mark">
          <Icon name="play" />
          {durationMs ? duration(durationMs) : ''}
        </span>
      ) : count && count > 1 ? (
        <span className="thumb-mark">
          <Icon name="slides" />
          {count}
        </span>
      ) : null}
      {children}
    </span>
  )
}

const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality))

/** The host has no tools for pictures, so the browser that uploads a file also draws its small version. */
async function drawSmall(source: CanvasImageSource, w: number, h: number, longest: number): Promise<Blob | null> {
  const scale = Math.min(1, longest / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const context = canvas.getContext('2d')!
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvasBlob(canvas, 'image/jpeg', 0.82)
}

async function pictures(file: File): Promise<{ thumb: Blob | null; poster: Blob | null }> {
  const nothing = { thumb: null, poster: null }
  try {
    if (file.type.startsWith('image/')) {
      const bitmap = await createImageBitmap(file)
      const thumb = await drawSmall(bitmap, bitmap.width, bitmap.height, 640)
      bitmap.close()
      return { thumb, poster: null }
    }
    if (file.type.startsWith('video/')) {
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.src = URL.createObjectURL(file)
      try {
        await new Promise<void>((done, fail) => {
          const timer = setTimeout(() => fail(new Error('slow')), 15_000)
          video.onloadeddata = () => (clearTimeout(timer), done())
          video.onerror = () => (clearTimeout(timer), fail(new Error('unreadable')))
        })
        const middle = Math.min(1, (video.duration || 2) / 3)
        await new Promise<void>((done) => {
          video.onseeked = () => done()
          video.currentTime = middle
          setTimeout(done, 3000)
        })
        return { thumb: await drawSmall(video, video.videoWidth, video.videoHeight, 640), poster: await drawSmall(video, video.videoWidth, video.videoHeight, 1280) }
      } finally {
        URL.revokeObjectURL(video.src)
      }
    }
  } catch {}
  return nothing
}

/** Asking again would get the same answer. A part that does not fit and too many requests at once are no such case. */
const settled = (error: unknown) => error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429 && error.code !== 'wrong-part'
/** Does what the line broke off up to five times more, and waits longer each time. */
async function patient<T>(work: (misses: number) => Promise<T>): Promise<T> {
  for (let misses = 0; ; ) {
    try {
      return await work(misses)
    } catch (error) {
      if (settled(error) || ++misses > 5) throw error
      await new Promise((done) => setTimeout(done, misses * 1200))
    }
  }
}

/** The upload that a file already has on the server, so that a further try goes on from there. */
type Begun = { id?: string }

/**
 * Sends one file in parts of 8 MB, because the host cuts requests off after two minutes. After a break only the server knows how much
 * arrived, so it says from where to go on, also when somebody tries it again later with the same `begun`. `progress` goes from 0 to 1.
 */
export async function uploadFile(brand: string, file: File, progress: (part: number) => void = () => {}, begun: Begun = {}): Promise<Asset> {
  const hopeless = unfit(file)
  if (hopeless) throw new ApiError(t(hopeless), 415)
  const base = `/api/b/${brand}/uploads`
  type Held = { id: string; part: number; received: number }
  const ask = () => api<Held>(`${base}/${begun.id}`)
  try {
    const before = begun.id && (await ask().catch((error: ApiError) => (error.code === 'missing' ? null : Promise.reject(error))))
    const { id, part, received } = before || (await api<Held>(base, { body: { name: file.name, bytes: file.size } }))
    begun.id = id
    for (let sent = received; sent < file.size; ) {
      progress((sent / file.size) * 0.94)
      sent = await patient(async (misses) => {
        const from = misses ? (await ask()).received : sent
        if (from === file.size) return from
        // Read first, so that a file that went away is not taken for a line that is gone.
        const raw = await file.slice(from, from + part).arrayBuffer().catch(() => Promise.reject(new ApiError(t('This file cannot be read any more. Choose it again.'), 400)))
        return (await api<Held>(`${base}/${id}?from=${from}`, { method: 'PUT', raw, headers: { 'Content-Type': 'application/octet-stream' } })).received
      })
    }
    progress(0.94)
    const small = await pictures(file)
    const asset = await patient(() => api<Asset>(`${base}/${id}/done`, { body: {} }))
    for (const name of ['thumb', 'poster'] as const) {
      const raw = small[name]
      // Without its small picture the file is still of use.
      if (raw && !asset[name]) asset[name] = await patient(() => api(`/api/b/${brand}/assets/${asset.id}/${name}`, { raw, headers: { 'Content-Type': 'image/jpeg' } })).then(() => true, () => false)
    }
    progress(1)
    return asset
  } catch (error) {
    // Nothing is left there to go on from.
    if (['missing', 'restart'].includes((error as ApiError).code)) delete begun.id
    throw error
  }
}

/** Why a file can never arrive, known before a single byte is sent. The server looks into the file itself and has the last word. */
function unfit({ name, size, type: given }: File): string | null {
  if (!size) return 'This file is empty.'
  const type = given === 'application/octet-stream' ? '' : given
  // Not every computer knows the photos of an iPhone, so the name counts as well.
  if (/^image\/(hei[cf]|avif)/.test(type) || (!type && /\.(hei[cf]|hif|avif)$/i.test(name))) return 'This kind of photo does not work here. Save or send it as JPG. On an iPhone: Settings, Camera, Formats, Most Compatible.'
  const image = /^image\/(png|jpe?g|pjpeg|webp|gif)$/.test(type)
  if (type && !image && !/^(video\/(mp4|quicktime|x-m4v)|application\/pdf)$/.test(type)) return 'This kind of file does not work here. Use JPG, PNG, WebP, GIF, MP4, MOV or PDF.'
  if (image && size > 40 * 1024 ** 2) return 'This picture is too large. The limit is 40 MB.'
  return size > 1024 ** 3 ? 'This file is too large. The limit is 1 GB.' : null
}

/** `refused` means that the file itself is the problem, so trying again does not help. */
export type Upload = { key: string; name: string; part: number; error: string | null; refused?: boolean; preview: string | null; kind: Kind }
/** Uploads several files one after another and reports each one that arrived. */
export function useUploads(brand: string, arrived: (asset: Asset) => void) {
  const [items, setItems] = useState<Upload[]>([])
  const files = useRef(new Map<string, { file: File; begun: Begun }>())
  const latest = useRef(arrived)
  latest.current = arrived
  const change = (key: string, patch: Partial<Upload>) => setItems((list) => list.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  const bring = async (key: string) => {
    const one = files.current.get(key)
    if (!one) return
    try {
      const asset = await uploadFile(brand, one.file, (part) => change(key, { part }), one.begun)
      files.current.delete(key)
      setItems((old) => old.filter((item) => (item.key === key && item.preview && URL.revokeObjectURL(item.preview), item.key !== key)))
      latest.current(asset)
    } catch (error) {
      change(key, { error: (error as Error).message, refused: error instanceof ApiError && [400, 403, 413, 415].includes(error.status) })
    }
  }
  const add = async (list: FileList | File[]) => {
    const fresh = [...list].map((file) => ({ file, key: freshKey() }))
    for (const { file, key } of fresh) files.current.set(key, { file, begun: {} })
    setItems((old) => [
      ...old,
      ...fresh.map(({ file, key }) => ({
        key,
        name: file.name,
        part: 0,
        error: null,
        preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        kind: (file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : 'document') as Kind,
      })),
    ])
    // What can never arrive says so at once, and not after the others.
    for (const { file, key } of fresh) if (unfit(file)) void bring(key)
    for (const { file, key } of fresh) if (!unfit(file)) await bring(key)
  }
  return {
    items,
    add,
    /** Goes on with a file that did not arrive. */
    again: (key: string) => (change(key, { error: null }), bring(key)),
    drop: (key: string) => (files.current.delete(key), setItems((old) => old.filter((item) => item.key !== key))),
  }
}

/** Lies over the page while somebody holds files above it that it can take. */
export const DropHint = ({ children }: { children: ReactNode }) => (
  <div className="drop-hint">
    <div>
      <Icon name="upload" />
      {children}
    </div>
  </div>
)

/** Choose files with a click, or drop them here. With `anywhere` they may also fall beside it, on any other part of the page or the dialog. */
export function DropZone({ onFiles, children, className, accept = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime,application/pdf', multiple = true, label, anywhere = false }: { onFiles: (files: File[]) => void; children?: ReactNode; className?: string; accept?: string; multiple?: boolean; label?: string; anywhere?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const above = useDropAnywhere(anywhere, onFiles, undefined, input) !== null
  const drag = (event: DragEvent) => {
    if (!holdsFiles(event)) return
    event.preventDefault()
    setOver(true)
  }
  return (
    <div
      className={cx(className, (over || above) && 'is-over')}
      {...(!anywhere && {
        onDragOver: drag,
        onDragLeave: (event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false),
        onDrop: (event) => {
          if (!holdsFiles(event)) return
          event.preventDefault()
          setOver(false)
          const files = filesOf(event.dataTransfer)
          if (files.length) onFiles(files)
        },
      })}
    >
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(e) => (e.target.files?.length && onFiles([...e.target.files]), (e.target.value = ''))} />
      {children}
      {label && <Button icon="upload" onClick={() => input.current?.click()}>{label}</Button>}
    </div>
  )
}
