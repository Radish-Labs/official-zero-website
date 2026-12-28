/** The networks that the teams use, and what fits on each. One place for the composer, the review checks and the server. */
export type Platform = 'instagram' | 'tiktok' | 'facebook' | 'youtube' | 'threads' | 'x' | 'linkedin' | 'shopee'
export type Format = 'feed' | 'carousel' | 'reel' | 'story' | 'short' | 'video' | 'text'

export type FormatRule = {
  id: Format
  label: string
  media: [min: number, max: number]
  kinds: ('image' | 'video' | 'document')[]
  /** Width divided by height, widest and narrowest. */
  ratio?: [min: number, max: number]
  best: number
  seconds?: [min: number, max: number]
  maxBytes?: { image?: number; video?: number }
}

export type PlatformRule = {
  id: Platform
  name: string
  formats: FormatRule[]
  caption: number
  /** YouTube shows the title in public, so it is part of what gets approved. */
  title?: number
  hashtags?: number
  firstComment: boolean
  /** Where a link in the caption can be tapped. */
  links: 'caption' | 'bio' | 'field'
  live: 'api' | 'app' | 'none'
}

const MB = 1024 * 1024
const image = { image: 8 * MB }

export const PLATFORMS: Record<Platform, PlatformRule> = {
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    caption: 2200,
    hashtags: 30,
    firstComment: true,
    links: 'bio',
    live: 'app',
    formats: [
      { id: 'feed', label: 'Post', media: [1, 1], kinds: ['image'], ratio: [0.75, 1.91], best: 0.8, maxBytes: image },
      { id: 'carousel', label: 'Carousel', media: [2, 10], kinds: ['image', 'video'], ratio: [0.75, 1.91], best: 0.8, maxBytes: image, seconds: [3, 60] },
      { id: 'reel', label: 'Reel', media: [1, 1], kinds: ['video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 900] },
      { id: 'story', label: 'Story', media: [1, 1], kinds: ['image', 'video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 60], maxBytes: image },
    ],
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    caption: 2200,
    firstComment: false,
    links: 'bio',
    live: 'app',
    formats: [
      { id: 'video', label: 'Video', media: [1, 1], kinds: ['video'], ratio: [0.5, 1.8], best: 9 / 16, seconds: [3, 600] },
      { id: 'carousel', label: 'Photos', media: [1, 35], kinds: ['image'], ratio: [0.5, 1.8], best: 9 / 16, maxBytes: { image: 20 * MB } },
    ],
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook',
    caption: 63206,
    firstComment: true,
    links: 'caption',
    live: 'api',
    formats: [
      { id: 'feed', label: 'Post', media: [1, 1], kinds: ['image', 'video'], ratio: [0.5, 1.91], best: 0.8, maxBytes: { image: 10 * MB } },
      { id: 'carousel', label: 'Album', media: [2, 10], kinds: ['image'], ratio: [0.5, 1.91], best: 1, maxBytes: { image: 10 * MB } },
      { id: 'reel', label: 'Reel', media: [1, 1], kinds: ['video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 90] },
      { id: 'story', label: 'Story', media: [1, 1], kinds: ['image', 'video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 60], maxBytes: { image: 10 * MB } },
      { id: 'text', label: 'Text', media: [0, 0], kinds: [], best: 1 },
    ],
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    caption: 5000,
    title: 100,
    firstComment: false,
    links: 'caption',
    live: 'api',
    formats: [
      { id: 'short', label: 'Short', media: [1, 1], kinds: ['video'], ratio: [0.5, 1], best: 9 / 16, seconds: [1, 180] },
      { id: 'video', label: 'Video', media: [1, 1], kinds: ['video'], ratio: [1, 2.4], best: 16 / 9, seconds: [1, 43200] },
    ],
  },
  threads: {
    id: 'threads',
    name: 'Threads',
    caption: 500,
    firstComment: false,
    links: 'caption',
    live: 'none',
    formats: [
      { id: 'text', label: 'Text', media: [0, 0], kinds: [], best: 1 },
      { id: 'feed', label: 'Post', media: [1, 1], kinds: ['image', 'video'], ratio: [0.1, 10], best: 0.8, seconds: [1, 300], maxBytes: image },
      { id: 'carousel', label: 'Carousel', media: [2, 20], kinds: ['image', 'video'], ratio: [0.1, 10], best: 0.8, seconds: [1, 300], maxBytes: image },
    ],
  },
  x: {
    id: 'x',
    name: 'X',
    caption: 280,
    firstComment: false,
    links: 'caption',
    live: 'none',
    formats: [
      { id: 'text', label: 'Text', media: [0, 0], kinds: [], best: 1 },
      { id: 'feed', label: 'Post', media: [1, 4], kinds: ['image', 'video'], ratio: [0.33, 3], best: 16 / 9, seconds: [1, 140], maxBytes: { image: 5 * MB } },
    ],
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    caption: 3000,
    firstComment: true,
    links: 'caption',
    live: 'none',
    formats: [
      { id: 'text', label: 'Text', media: [0, 0], kinds: [], best: 1 },
      { id: 'feed', label: 'Post', media: [1, 1], kinds: ['image', 'video', 'document'], ratio: [0.4, 2.4], best: 1, seconds: [3, 600], maxBytes: image },
      { id: 'carousel', label: 'Photos', media: [2, 9], kinds: ['image'], ratio: [0.4, 2.4], best: 1, maxBytes: image },
    ],
  },
  shopee: {
    id: 'shopee',
    name: 'Shopee',
    caption: 150,
    firstComment: false,
    links: 'field',
    live: 'app',
    formats: [{ id: 'video', label: 'Video', media: [1, 1], kinds: ['video'], ratio: [0.5, 1], best: 9 / 16, seconds: [10, 60] }],
  },
}

export const PLATFORM_IDS = Object.keys(PLATFORMS) as Platform[]
export const isPlatform = (value: unknown): value is Platform => typeof value === 'string' && Object.hasOwn(PLATFORMS, value)
export const formatRule = (platform: Platform, format: string) => PLATFORMS[platform]?.formats.find((f) => f.id === format)
/** Whether everybody can read the title: always on YouTube, and as the name of a PDF. Elsewhere it is only what the team calls the post. */
export const showsTitle = (platform: Platform, media: { kind: string }[]) => !!PLATFORMS[platform].title || media.some((m) => m.kind === 'document')
