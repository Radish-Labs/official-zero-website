/**
 * The networks that the teams use, and what fits on each. One place for the composer, the review checks and the server. Most posts
 * travel through Buffer, so each number is the strictest one of the network and of Buffer. Anything above it would only fail later.
 */
export type Platform = 'instagram' | 'tiktok' | 'facebook' | 'youtube' | 'threads' | 'x' | 'linkedin' | 'shopee'
export type Format = 'feed' | 'carousel' | 'reel' | 'story' | 'short' | 'video' | 'text'

export type FormatRule = {
  id: Format
  label: string
  media: [min: number, max: number]
  kinds: ('image' | 'video' | 'document')[]
  /** Width divided by height, narrowest and widest. */
  ratio?: [min: number, max: number]
  /** Photos of another shape are refused there, not cut. */
  exact?: true
  best: number
  seconds?: [min: number, max: number]
  maxBytes?: { image?: number; video?: number; document?: number }
}

export type PlatformRule = {
  id: Platform
  name: string
  formats: FormatRule[]
  caption: number
  /** YouTube shows the title in public, so it is part of what gets approved. */
  title?: number
  hashtags?: number
  /** How long it can be. 0 where there is none. */
  firstComment: number
  /** Where a link in the caption can be tapped. */
  links: 'caption' | 'bio' | 'field'
  live: 'api' | 'app' | 'none'
}

const MB = 1024 * 1024
const image = { image: 8 * MB }
/** More than this Buffer does not store. */
const stored = { image: 10 * MB, document: 100 * MB }

export const PLATFORMS: Record<Platform, PlatformRule> = {
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    caption: 2196,
    hashtags: 30,
    firstComment: 2200,
    links: 'bio',
    live: 'app',
    formats: [
      { id: 'feed', label: 'Post', media: [1, 1], kinds: ['image'], ratio: [0.8, 1.91], exact: true, best: 0.8, maxBytes: image },
      { id: 'carousel', label: 'Carousel', media: [2, 10], kinds: ['image', 'video'], ratio: [0.8, 1.91], exact: true, best: 0.8, maxBytes: { ...image, video: 300 * MB }, seconds: [3, 60] },
      { id: 'reel', label: 'Reel', media: [1, 1], kinds: ['video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 900], maxBytes: { video: 300 * MB } },
      { id: 'story', label: 'Story', media: [1, 1], kinds: ['image', 'video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 60], maxBytes: { ...image, video: 300 * MB } },
    ],
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    caption: 2200,
    firstComment: 0,
    links: 'bio',
    live: 'app',
    formats: [
      { id: 'video', label: 'Video', media: [1, 1], kinds: ['video'], ratio: [0.5, 1.8], best: 9 / 16, seconds: [3, 600] },
      { id: 'carousel', label: 'Photos', media: [1, 10], kinds: ['image'], ratio: [0.5, 1.8], best: 9 / 16, maxBytes: stored },
    ],
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook',
    caption: 5000,
    firstComment: 5000,
    links: 'caption',
    live: 'api',
    formats: [
      { id: 'feed', label: 'Post', media: [1, 1], kinds: ['image', 'video'], ratio: [0.5, 1.91], best: 0.8, maxBytes: stored },
      { id: 'carousel', label: 'Album', media: [2, 10], kinds: ['image'], ratio: [0.5, 1.91], best: 1, maxBytes: stored },
      { id: 'reel', label: 'Reel', media: [1, 1], kinds: ['video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 90] },
      { id: 'story', label: 'Story', media: [1, 1], kinds: ['image', 'video'], ratio: [0.5, 1], best: 9 / 16, seconds: [3, 60], maxBytes: stored },
      { id: 'text', label: 'Text', media: [0, 0], kinds: [], best: 1 },
    ],
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    caption: 5000,
    title: 100,
    firstComment: 0,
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
    firstComment: 0,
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
    firstComment: 0,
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
    firstComment: 1248,
    links: 'caption',
    live: 'none',
    formats: [
      { id: 'text', label: 'Text', media: [0, 0], kinds: [], best: 1 },
      { id: 'feed', label: 'Post', media: [1, 1], kinds: ['image', 'video', 'document'], ratio: [0.4, 2.4], best: 1, seconds: [3, 600], maxBytes: { ...stored, ...image } },
      { id: 'carousel', label: 'Photos', media: [2, 9], kinds: ['image'], ratio: [0.4, 2.4], best: 1, maxBytes: image },
    ],
  },
  shopee: {
    id: 'shopee',
    name: 'Shopee',
    caption: 150,
    firstComment: 0,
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

/** Reels and stories take no first comment on Facebook, and stories take none anywhere. */
export const takesComment = (platform: Platform, format: Format) => PLATFORMS[platform].firstComment > 0 && format !== 'story' && !(platform === 'facebook' && format === 'reel')

export type LinkPlace = 'caption' | 'card' | 'product' | 'bio' | 'none'
/**
 * Where people can tap the link of a post. Networks make a card out of it only when there are no files, so with files it has to stand
 * in the caption. Captions on Instagram and TikTok, and the text under a short, have no links that work.
 */
export function linkPlace({ platform, format, media }: { platform: Platform; format: Format; media: unknown[] }): LinkPlace {
  const { links } = PLATFORMS[platform]
  if (format === 'story') return 'none'
  if (links === 'field') return 'product'
  if (links === 'bio' || format === 'short') return 'bio'
  return media.length || platform === 'x' ? 'caption' : 'card'
}

const LINKS = /https?:\/\/\S+/g
const EMOJI = /\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*/gu
/** How long a text is there. Each network counts in its own way, and the text would be refused by that count. */
export function lengthOn(platform: Platform, text: string): number {
  switch (platform) {
    case 'instagram':
      return text.length + text.split('\n').length - 1
    case 'threads':
      return new TextEncoder().encode(text).length
    case 'linkedin':
      return text.replace(LINKS, 'x'.repeat(24)).length
    case 'x':
      return text.replace(LINKS, 'x'.repeat(23)).replace(EMOJI, 'xx').length
    default:
      return text.length
  }
}
