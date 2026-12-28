import type { PostContent } from '../../../shared/posts.ts'
import type { Platform } from '../../../shared/platforms.ts'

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
}
/** A post as people will see it on its network. Used by the review screen and the composer. */
export function PostPreview({ content }: PreviewProps) {
  return <pre style={{ whiteSpace: 'pre-wrap' }}>{content.caption}</pre>
}
