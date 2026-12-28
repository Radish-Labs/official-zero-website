import { marksIn } from './marks.ts'
import { PLATFORMS, formatRule, lengthOn, linkPlace, showsTitle, takesComment, type Format, type Platform } from './platforms.ts'
import type { PublishOptions } from './publish.ts'
import type { Stamp } from './types.ts'

/**
 * The review status says what people decided. The delivery says what happened to it afterwards. They are separate on purpose:
 * approving a post never publishes it.
 */
export type PostStatus = 'draft' | 'review' | 'sent_back' | 'hold' | 'approved'
export type Delivery = 'none' | 'waiting' | 'sending' | 'unsure' | 'scheduled' | 'live' | 'failed'

/** The one status that every list shows. Its words and colours are in client/ui/status.ts. */
export const BOARD = ['review', 'sent_back', 'hold', 'approved', 'scheduled', 'live', 'draft', 'failed'] as const
export type BoardStatus = (typeof BOARD)[number]

export function boardStatus(post: { status: PostStatus; delivery: Delivery }): BoardStatus {
  if (post.delivery === 'live') return 'live'
  if (post.status !== 'approved') return post.status
  if (post.delivery === 'failed') return 'failed'
  if (post.delivery !== 'none') return 'scheduled'
  return 'approved'
}

/**
 * The approval stands, also while the post waits on hold: it counts again when the post comes back. So only an approver moves it to
 * another time or deletes it, and everybody else suggests.
 */
export const stands = (post: { status: PostStatus; heldFrom?: PostStatus | null }) => post.status === 'approved' || (post.status === 'hold' && post.heldFrom === 'approved')

/** The number beside the calendar: the posts that wait for this person. Approvers decide, writers go on with what came back or did not go out. */
export const waitingFor = (counts: Record<'review' | 'sent_back' | 'failed', number>, can: (need: 'approve' | 'create') => boolean) => (can('approve') ? counts.review : can('create') ? counts.sent_back + counts.failed : 0)

/** A post changed after a reviewer last decided on it. */
export const isChanged = (post: { revision: number; seenRevision: number; status: PostStatus }) =>
  post.seenRevision > 0 && post.revision > post.seenRevision && post.status !== 'approved'

/** What an approver decides about a post, as it stands in its history. */
export const DECISIONS = ['approved', 'sent_back', 'held', 'released']
/**
 * An approver sent this post back, and since then nobody changed it: not what people see, nor its time, its campaign or its working
 * title. That stays true when somebody sends it for review again as it is, so that the approver sees it too. A hold in between changes
 * nothing, and neither does a new time that the approver chose, because that is not what the note asks for.
 */
export function isUntouched(post: { events: Pick<PostEvent, 'kind' | 'by'>[] }): boolean {
  let undone = 0
  const movers: string[] = []
  for (const { kind, by } of post.events) {
    if (kind === 'undone') undone++
    // A decision that somebody took back never happened.
    else if (DECISIONS.includes(kind) && undone) undone--
    else if (['moved', 'filed', 'named'].includes(kind)) movers.push(by.id)
    else if (kind === 'sent_back') return movers.every((id) => id === by.id)
    else if (kind === 'approved' || kind === 'revised') return false
  }
  return false
}

export type Media = { assetId: string; alt: string }

/** Everything that the public sees. An approval is for exactly this. The time is not part of it. */
export type Material = {
  accountId: string
  platform: Platform
  format: Format
  /** Only where the title is public. */
  title?: string
  caption: string
  firstComment: string
  link: string
  options: PublishOptions
  media: { sha256: string; alt: string }[]
}

export type PostCard = {
  id: string
  setId: string
  accountId: string
  platform: Platform
  handle: string
  format: Format
  title: string
  excerpt: string
  scheduledAt: number | null
  liveAt: number | null
  status: PostStatus
  /** On hold: what it was before. It returns to that. */
  heldFrom: PostStatus | null
  delivery: Delivery
  deliveryCode: string
  board: BoardStatus
  changed: boolean
  revision: number
  cover: { assetId: string; kind: 'image' | 'video' | 'document'; thumb: boolean; durationMs?: number | null } | null
  mediaCount: number
  campaign: { id: string; code: string; name: string } | null
  proposal: { at: number; by: Stamp; note: string } | null
  liveUrl: string
  noted: boolean
  /** Why it waits, in a few words: the note of the reviewer, or what the network said when it was not sent. */
  remark?: string
  updatedAt: number
  /** Send it back with every change. The server refuses a change to something that moved on in the meantime. */
  version: number
}

export type MediaItem = {
  assetId: string
  alt: string
  kind: 'image' | 'video' | 'document'
  mime: string
  width: number | null
  height: number | null
  durationMs: number | null
  bytes: number
  /** How a video is stored, for example 'avc1'. Older versions of a post do not know it. */
  codec?: string | null
  thumb: boolean
  poster: boolean
  title: string
}

export type PostContent = {
  accountId: string
  format: Format
  title: string
  caption: string
  firstComment: string
  link: string
  options: PublishOptions
  media: MediaItem[]
}

export type PostEvent = { id: number; kind: string; revision: number; by: Stamp; note: string; data: Record<string, unknown> | null; at: number }

export type PostFull = PostCard &
  Omit<PostContent, 'accountId' | 'format' | 'title'> & {
    linkId: string | null
    trackingUrl: string | null
    seenRevision: number
    note: { text: string; by: Stamp | null; at: number | null } | null
    reply: { text: string; by: Stamp | null; at: number | null } | null
    approved: { revision: number; by: Stamp; at: number } | null
    createdBy: Stamp
    createdAt: number
    deliveryNote: string
    /** The version that the last reviewer decided on, to compare with. */
    before: (PostContent & { revision: number }) | null
    revisions: { revision: number; by: Stamp; at: number; note: string }[]
    events: PostEvent[]
    siblings: { id: string; platform: Platform; handle: string; format: Format; board: BoardStatus; scheduledAt: number | null }[]
    issues: Issue[]
    canPublish: { ok: boolean; why: string }
    /** A person took it back. It stays here until a person schedules it, also on an account that publishes by itself. */
    takenBack: boolean
  }

export type Issue = { level: 'block' | 'warn'; message: string; vars?: Record<string, string | number> }

export const hashtagsIn = (text: string) => text.match(/(?<![\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu) ?? []

/**
 * What would go wrong if this went out now. The composer shows it while writing, the review screen before approving,
 * and the server refuses to approve while something blocks.
 */
export function issuesOf(
  platform: Platform,
  content: Pick<PostContent, 'format' | 'title' | 'caption' | 'firstComment' | 'link'> & {
    media: Pick<MediaItem, 'kind' | 'width' | 'height' | 'durationMs' | 'bytes' | 'codec'>[]
  },
): Issue[] {
  const out: Issue[] = []
  const rule = PLATFORMS[platform]
  const format = formatRule(platform, content.format)
  const block = (message: string, vars?: Record<string, string | number>) => out.push({ level: 'block', message, vars })
  const warn = (message: string, vars?: Record<string, string | number>) => out.push({ level: 'warn', message, vars })
  if (!format) {
    block('{platform} has no such format. Choose another one.', { platform: rule.name })
    return out
  }
  const [min, max] = format.media
  const count = content.media.length
  if (count < min) block(min === 1 ? 'Add a photo or video.' : 'Add at least {n} photos.', { n: min })
  if (count > max) block(max === 0 ? 'This format has no photos or videos.' : 'Only {n} fit in this format.', { n: max })
  const length = lengthOn(platform, content.caption)
  if (length > rule.caption) block('The caption is {n} characters too long for {platform}.', { n: length - rule.caption, platform: rule.name })
  if (!count && !content.caption.trim()) block('Write a caption.')
  if (count && !content.caption.trim() && content.format !== 'story') warn('There is no caption yet.')
  if (showsTitle(platform, content.media)) {
    const size = lengthOn(platform, content.title.trim())
    if (!size) block('Add a title. {platform} shows it in public.', { platform: rule.name })
    if (rule.title && size > rule.title) block('The title is {n} characters too long for {platform}.', { n: size - rule.title, platform: rule.name })
  }
  if (platform === 'youtube') {
    if (/[<>]/.test(content.title)) block('YouTube takes no < or > in the title.')
    if (/[<>]/.test(content.caption)) block('YouTube takes no < or > in the text.')
  }
  // Somebody may mean them, so nothing takes them out in silence. Claude and ChatGPT hear about their own.
  const marks = (text: string) => marksIn(text).map((mark) => `“${mark}”`).join(', ')
  const [caption, title, comment] = [content.caption, content.title, takesComment(platform, content.format) ? content.firstComment : ''].map(marks)
  if (caption) warn('People would see the formatting marks {marks} in the caption.', { marks: caption })
  if (title && showsTitle(platform, content.media)) warn('People would see the formatting marks {marks} in the title.', { marks: title })
  else if (title) warn('The title has the formatting marks {marks}. Only your team reads it.', { marks: title })
  if (comment) warn('People would see the formatting marks {marks} in the first comment.', { marks: comment })
  const tags = hashtagsIn(content.caption + ' ' + content.firstComment).length
  if (rule.hashtags && tags > rule.hashtags) block('{platform} allows {max} hashtags. This has {n}.', { platform: rule.name, max: rule.hashtags, n: tags })
  if (content.firstComment.trim()) {
    const size = lengthOn(platform, content.firstComment)
    if (!rule.firstComment) warn('{platform} has no first comment, so it is left out.', { platform: rule.name })
    else if (!takesComment(platform, content.format)) warn('{platform} has no first comment for this format, so it is left out.', { platform: rule.name })
    else if (size > rule.firstComment) block('The first comment is {n} characters too long for {platform}.', { n: size - rule.firstComment, platform: rule.name })
  }
  const place = linkPlace({ platform, format: content.format, media: content.media })
  if (place === 'bio' && /https?:\/\/\S+/.test(content.caption)) warn('Links in {platform} captions cannot be tapped. Use the link in bio.', { platform: rule.name })
  if (content.link.trim() && (place === 'bio' || place === 'none')) warn('The link does not go out with this post. Put it in the bio, where people can tap it.')
  content.media.forEach((item, i) => {
    const n = i + 1
    if (!format.kinds.includes(item.kind)) {
      block(item.kind === 'video' ? 'File {n} is a video, and this format needs photos.' : 'File {n} does not fit this format.', { n })
      return
    }
    if (item.width && item.height && format.ratio) {
      const ratio = item.width / item.height
      const tall = ratio < format.ratio[0] - 0.01
      const wide = ratio > format.ratio[1] + 0.01
      const vars = { n, platform: rule.name }
      if (format.exact && item.kind === 'image') {
        if (tall) block('Photo {n} is too tall for {platform}. Crop it to 4:5.', vars)
        if (wide) block('Photo {n} is too wide for {platform}. Crop it to 1.91:1.', vars)
      } else {
        if (tall) warn('File {n} is taller than {platform} shows, so the edges are cut.', vars)
        if (wide) warn('File {n} is wider than {platform} shows, so the edges are cut.', vars)
      }
    }
    if (item.kind === 'video' && format.seconds && item.durationMs != null) {
      const seconds = item.durationMs / 1000
      if (seconds < format.seconds[0] - 0.5) block('Video {n} is too short. It needs {min} seconds.', { n, min: format.seconds[0] })
      if (seconds > format.seconds[1] + 0.5) block('Video {n} is too long. {max} seconds is the limit.', { n, max: format.seconds[1] })
    }
    if (/^(hvc|hev|dvh)/.test(item.codec ?? '')) warn('Video {n} is saved as HEVC, like iPhones do, and that often fails. Export it as H.264 to be sure.', { n })
    const cap = format.maxBytes?.[item.kind]
    if (cap && item.bytes > cap) block('File {n} is too large for {platform}. The limit is {mb} MB.', { n, platform: rule.name, mb: Math.round(cap / 1048576) })
    if (item.kind === 'image' && item.width && item.height && Math.min(item.width, item.height) < 600) warn('Photo {n} is small and may look blurry.', { n })
  })
  if (content.format === 'carousel' && platform === 'instagram' && count > 1) {
    const ratios = content.media.filter((m) => m.width && m.height).map((m) => m.width! / m.height!)
    if (ratios.some((r) => Math.abs(r - ratios[0]) > 0.02)) warn('The slides have different shapes. Instagram cuts them all to the shape of the first one.')
  }
  return out
}

export const blocks = (issues: Issue[]) => issues.filter((i) => i.level === 'block')
