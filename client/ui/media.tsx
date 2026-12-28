import { useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { Icon } from './icons.tsx'
import { Button, cx } from './controls.tsx'
import { useDropAnywhere } from './drop.ts'
import { ApiError, api } from '../app/api.ts'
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

/**
 * Sends one file in parts of 8 MB, because the host cuts requests off after two minutes. A part that fails is sent again, and the
 * server says from where. `progress` goes from 0 to 1.
 */
export async function uploadFile(brand: string, file: File, progress: (part: number) => void = () => {}, signal?: AbortSignal): Promise<Asset> {
  const base = `/api/b/${brand}/uploads`
  const opened = await api<{ id: string; part: number }>(base, { body: { name: file.name, bytes: file.size }, signal })
  let sent = 0
  let misses = 0
  while (sent < file.size) {
    try {
      const { received } = await api<{ received: number }>(`${base}/${opened.id}?from=${sent}`, {
        method: 'PUT',
        raw: file.slice(sent, sent + opened.part),
        headers: { 'Content-Type': 'application/octet-stream' },
        signal,
      })
      sent = received
      misses = 0
      progress((sent / file.size) * 0.94)
    } catch (error) {
      if ((error as Error).name === 'AbortError' || ++misses > 5) throw error
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429 && error.code !== 'wrong-part') throw error
      await new Promise((done) => setTimeout(done, misses * 1200))
      sent = (await api<{ received: number }>(`${base}/${opened.id}`, { signal })).received
    }
  }
  const small = await pictures(file)
  const asset = await api<Asset>(`${base}/${opened.id}/done`, { body: {}, signal })
  for (const name of ['thumb', 'poster'] as const) {
    const blob = small[name]
    if (blob && !asset[name]) await api(`/api/b/${brand}/assets/${asset.id}/${name}`, { raw: blob, headers: { 'Content-Type': 'image/jpeg' }, signal }).catch(() => {})
  }
  progress(1)
  return { ...asset, thumb: asset.thumb || !!small.thumb, poster: asset.poster || !!small.poster }
}

/** Why a file can never arrive, known before a single byte is sent. The server looks into the file itself and has the last word. */
function unfit({ size, type }: File): string | null {
  if (!size) return 'This file is empty.'
  const image = /^image\/(png|jpe?g|pjpeg|webp|gif)$/.test(type)
  if (type && type !== 'application/octet-stream' && !image && !/^(video\/(mp4|quicktime|x-m4v)|application\/pdf)$/.test(type)) return 'This kind of file does not work here. Use JPG, PNG, WebP, GIF, MP4, MOV or PDF.'
  if (image && size > 40 * 1024 ** 2) return 'This picture is too large. The limit is 40 MB.'
  return size > 1024 ** 3 ? 'This file is too large. The limit is 1 GB.' : null
}

/** `refused` means that the file itself is the problem, so trying again does not help. */
export type Upload = { key: string; name: string; part: number; error: string | null; refused?: boolean; preview: string | null; kind: Kind }
/** Uploads several files one after another and reports each one that arrived. */
export function useUploads(brand: string, arrived: (asset: Asset) => void) {
  const [items, setItems] = useState<Upload[]>([])
  const files = useRef(new Map<string, File>())
  const latest = useRef(arrived)
  latest.current = arrived
  const change = (key: string, patch: Partial<Upload>) => setItems((list) => list.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  const bring = async (key: string) => {
    const file = files.current.get(key)
    if (!file) return
    const hopeless = unfit(file)
    if (hopeless) return change(key, { error: t(hopeless), refused: true })
    try {
      const asset = await uploadFile(brand, file, (part) => change(key, { part }))
      files.current.delete(key)
      setItems((old) => old.filter((item) => (item.key === key && item.preview && URL.revokeObjectURL(item.preview), item.key !== key)))
      latest.current(asset)
    } catch (error) {
      change(key, { error: (error as Error).message, refused: error instanceof ApiError && [400, 403, 413, 415].includes(error.status) })
    }
  }
  const add = async (list: FileList | File[]) => {
    const fresh = [...list].map((file) => ({ file, key: crypto.randomUUID() }))
    for (const { file, key } of fresh) files.current.set(key, file)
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
    for (const { key } of fresh) await bring(key)
  }
  return {
    items,
    add,
    /** Sends a file that did not arrive once more. */
    again: (key: string) => (change(key, { error: null, part: 0 }), bring(key)),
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
    if (!event.dataTransfer.types.includes('Files')) return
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
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          setOver(false)
          onFiles([...event.dataTransfer.files])
        },
      })}
    >
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(e) => (e.target.files?.length && onFiles([...e.target.files]), (e.target.value = ''))} />
      {children}
      {label && <Button icon="upload" onClick={() => input.current?.click()}>{label}</Button>}
    </div>
  )
}
