import { useEffect, useState } from 'react'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { PostContent } from '../../../shared/posts.ts'
import { t } from '../../app/i18n.ts'
import { Fitted, Lightbox } from './parts.tsx'
import { Network } from './networks.tsx'
import './previews.css'

export { togglePlay } from './parts.tsx'

export type PreviewProps = {
  brand: string
  platform: Platform
  handle: string
  accountName?: string
  content: Pick<PostContent, 'format' | 'title' | 'caption' | 'firstComment' | 'link' | 'media'>
  /** How the network looks on a phone or on a computer. */
  device: 'phone' | 'computer'
  /** The slide that shows, and a way to change it. */
  slide?: number
  onSlide?: (slide: number) => void
  when?: number | null
  /** Makes the whole preview smaller until it fits this height. Without it, only the width of the place counts. */
  maxHeight?: number
  /** The light or dark look of the network. Follows the theme of the dashboard when it is left out. */
  look?: 'light' | 'dark'
  /** Shows where the buttons and texts of the network cover a story, reel or short video. */
  guides?: boolean
}

/** Stories, reels and short videos fill the whole screen of a phone. */
export const isFull = (platform: Platform, format: string) => ['reel', 'story', 'short'].includes(format) || platform === 'tiktok' || platform === 'shopee'
/** How many slides people swipe through in the post itself. Albums on Facebook, X and LinkedIn show their photos all at once. */
export const slidesIn = (platform: Platform, content: Pick<PostContent, 'format' | 'media'>) => (content.format === 'carousel' && ['instagram', 'tiktok', 'threads'].includes(platform) ? content.media.length : 1)

const WIDTHS: Record<Platform, number> = { instagram: 470, facebook: 590, tiktok: 480, youtube: 854, threads: 620, x: 598, linkedin: 555, shopee: 390 }

const themeNow = () => (document.documentElement.dataset.adminTheme === 'light' ? 'light' : 'dark')
export function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(themeNow)
  useEffect(() => {
    const watcher = new MutationObserver(() => setTheme(themeNow()))
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-admin-theme'] })
    return () => watcher.disconnect()
  }, [])
  return theme
}

/** A post as people will see it on its network. Used by the review screen and the composer. */
export function PostPreview({ brand, platform, handle, accountName, content, device, slide, onSlide, when = null, maxHeight, look, guides = false }: PreviewProps) {
  const theme = useTheme()
  const [own, setOwn] = useState(0)
  const [large, setLarge] = useState<number | null>(null)
  const full = isFull(platform, content.format)
  // Shopee shows videos in its app only.
  const computer = device === 'computer' && platform !== 'shopee'
  const width = !computer ? 390 : full ? (content.format === 'story' ? 396 : 480) : WIDTHS[platform]
  const count = slidesIn(platform, content)
  const at = Math.max(0, Math.min(count - 1, slide ?? own))
  const move = (next: number) => {
    setOwn(next)
    onSlide?.(next)
  }
  return (
    <>
      <Fitted width={width} maxHeight={maxHeight} least={full ? 0.4 : 0.74} about={`${platform}${content.format}${content.media.map((m) => m.assetId).join()}${content.caption.length}`}>
        <article className="pv" data-net={platform} data-look={look ?? theme} data-device={computer ? 'computer' : 'phone'} data-full={full || undefined} aria-label={t('How this looks on {platform}', { platform: PLATFORMS[platform].name })}>
          <Network s={{ brand, platform, handle, name: accountName?.trim() || handle, content, computer, at, onAt: move, zoom: setLarge, when, guides }} />
        </article>
      </Fitted>
      {large !== null && <Lightbox brand={brand} items={content.media} at={Math.min(large, content.media.length - 1)} onAt={(next) => (setLarge(next), next < count && move(next))} close={() => setLarge(null)} />}
    </>
  )
}
