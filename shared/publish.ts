import { PLATFORMS, type Format, type Platform } from './platforms.ts'
import type { Account, Stamp } from './types.ts'
import { cut } from './text.ts'

/**
 * What happens to a post after its approval, in words. The server stores the code, and every screen says the same sentence for it.
 * Each sentence is also the key of its translation.
 */
export const DELIVERY_WORDS = {
  files: 'The photos and videos are on their way to Buffer.',
  preparing: 'Buffer is preparing the file.',
  busy: 'Buffer asked us to slow down. It continues by itself.',
  silent: 'Buffer does not answer. We keep trying.',
  key: 'Buffer does not accept the key any more. It needs a new one.',
  rights: 'The Buffer key may not do this. Make a new key with every permission.',
  page: 'Buffer lost its access to this account. Reconnect it in Buffer.',
  plan: 'This account is locked in Buffer, because the plan has fewer accounts.',
  full: 'The Buffer plan has no room for another scheduled post. It goes in as soon as there is room.',
  paused: 'The queue of this account is paused in Buffer. Resume it there.',
  unsure: 'Buffer did not confirm this post. We look there before anything is sent again.',
  sending: 'Buffer is publishing it now.',
  'no-link': 'Buffer sent it, but gave no link yet. Look at the account to be sure.',
  reminded: 'Buffer reminded your phone. Post it there, then mark it as posted.',
  edited: 'Somebody changed the words in Buffer. They no longer match what was approved.',
  'not-now': 'Buffer did not publish it right away. It still waits there for its time. Press Post now to try again.',
  unknown: 'Buffer gives a state that we do not know. Look in Buffer.',
  off: 'Buffer has this post, but Buffer is not connected any more.',
  recall: 'We asked Buffer to take it back and wait for the answer.',
  'auto-off': 'Auto-publish was switched off, so it stays here until somebody schedules it.',
  // From here on: it did not go out.
  post: 'Buffer refused this post.',
  limit: 'Buffer takes no more posts for this account right now.',
  network: 'The network refused this post.',
  file: 'Buffer could not use a file of this post.',
  missing: 'A file of this post is missing from the library.',
  missed: 'It did not reach Buffer in time, so it did not go out.',
  late: 'Buffer did not answer several times, so we stopped. It is not in Buffer.',
  check: 'Buffer has another post at this time, and we cannot tell if it is this one. Look in Buffer first.',
  gone: 'Somebody removed it in Buffer, so it does not go out.',
  drafted: 'Somebody turned it into a draft in Buffer, so it does not go out.',
  account: 'The account of this post is connected to something else now, so it was not sent.',
  unapproved: 'The approval no longer fits this version, so it was not sent.',
  bug: 'Buffer did not understand the request. Tell the person who looks after this dashboard.',
} as const
export type DeliveryCode = '' | keyof typeof DELIVERY_WORDS

/** The sentence for a code. Buffer’s own words stand beside it in `note`. */
export const deliveryWords = (code: string): string => (DELIVERY_WORDS as Record<string, string>)[code] ?? ''

/**
 * What networks refuse most often, with a sentence of ours that says what to do. They send words and no code, so only words that can
 * mean nothing else count. A video of the wrong size, for example, is not a video that is too long. With `edit` only a change of the
 * post helps: sent again as it is, it is refused again.
 */
const USUAL: { said: RegExp; text: string; edit?: boolean }[] = [
  { said: /\bmusic\b|\bcopyrighted (?:audio|sound|song)/i, text: '{name} does not allow the music in this video. Upload it with other music and ask for approval again.', edit: true },
  { said: /\bvideo (?:duration )?(?:is |was )?too long\b|\bexceed\w* the maximum (?:video )?duration\b/i, text: '{name} finds this video too long. Upload a shorter one and ask for approval again.', edit: true },
  { said: /\bvideo (?:duration )?(?:is |was )?too short\b|\bbelow the minimum (?:video )?duration\b/i, text: '{name} finds this video too short. Upload a longer one and ask for approval again.', edit: true },
  { said: /\b(?:token|session) (?:has |is |was |been )*(?:expired|invalid)|\bre-?(?:connect|authori[sz]e|authenticate) (?:the|your|this) /i, text: DELIVERY_WORDS.page },
]

/** What a note about a delivery says in the words of somebody else, and who that is. Null for a sentence of ours. */
export const foreignWords = (note: string, code: string, platform: Platform): { name: string; words: string } | null =>
  !note || Object.values<string>(DELIVERY_WORDS).includes(note) ? null : { name: code === 'network' ? PLATFORMS[platform].name : 'Buffer', words: note }

/**
 * Such a note as a sentence that can be translated. What we do not know stays as it is, with the name of whoever wrote it, so that a
 * sentence in another language does not look like one of ours.
 */
export function deliverySentence(note: string, code: string, platform: Platform): { text: string; vars: Record<string, string> } {
  const theirs = foreignWords(note, code, platform)
  if (!theirs) return { text: note, vars: {} }
  const usual = USUAL.find(({ said }) => said.test(note))
  return usual ? { text: usual.text, vars: { name: theirs.name } } : { text: '{name} says: “{words}”', vars: theirs }
}

/** It failed for a reason that trying again does not change. Only another video, picture or text helps, and that is a new version. */
export const needsEdit = (note: string, code: string): boolean => code === 'missing' || USUAL.some(({ said, edit }) => edit && said.test(note))

/** Codes for which somebody has to do something, although the post is not lost. */
export const NEEDS_PERSON = ['key', 'rights', 'page', 'plan', 'full', 'paused', 'reminded', 'edited', 'not-now', 'no-link', 'unknown', 'off']

/** What the history of a post says for each step of its delivery. */
export const DELIVERY_EVENTS: Record<string, string> = {
  queued: 'Waits for Buffer',
  scheduled: 'Buffer has it',
  reminded: 'Buffer sent a reminder',
  live: 'Published',
  failed: 'Not published',
  taken_back: 'Taken back from Buffer',
}

/** What the activity list says for the actions of this part, by the name in the log. */
export const PUBLISH_ACTIONS: Record<string, string> = {
  'post.schedule-asked': 'Scheduled a post',
  'post.publish-asked': 'Published a post now',
  'post.auto-scheduled': 'Scheduled a post by itself',
  'post.taken-back': 'Took a post back from Buffer',
  'post.marked-posted': 'Marked a post as posted',
  'post.mark-removed': 'Said that a post is not online after all',
  'post.words-seen': 'Saw that a post went out with other words',
  'post.published': 'A post went live',
  'post.not-published': 'A post was not published',
  'connection.added': 'Connected Buffer',
  'connection.changed': 'Changed the Buffer connection',
  'connection.key-replaced': 'Added a new Buffer key',
  'connection.removed': 'Disconnected Buffer',
  'account.linked': 'Connected an account to Buffer',
  'account.unlinked': 'Disconnected an account from Buffer',
}

/** The networks that Buffer can post to, by the name that Buffer uses. Shopee is not one of them. */
export const BUFFER_SERVICE: Partial<Record<Platform, string>> = {
  instagram: 'instagram',
  tiktok: 'tiktok',
  facebook: 'facebook',
  youtube: 'youtube',
  threads: 'threads',
  x: 'twitter',
  linkedin: 'linkedin',
}
export const platformOfService = (service: string) => (Object.keys(BUFFER_SERVICE) as Platform[]).find((p) => BUFFER_SERVICE[p] === service) ?? null

/** Buffer cannot post to these by itself. It sends a reminder to a phone, and a person posts. */
export const remindsOnly = (service: string, type: string) =>
  (service === 'instagram' && type.toLowerCase() === 'profile') || (service === 'facebook' && type.toLowerCase() === 'group')

/**
 * What `options` of a post may say. Everything is optional, and without it a post gets the careful choice in brackets. Nothing else
 * in `options` reaches Buffer.
 */
export type PublishOptions = {
  /** Instagram, TikTok, YouTube, X: made with AI (no). */
  aiGenerated?: boolean
  /** TikTok: somebody paid for this post (no), or it promotes the own business (no). */
  paidPartnership?: boolean
  ownBusiness?: boolean
  /** Instagram: a Reel is in the grid as well (yes). */
  shareToFeed?: boolean
  /** Instagram and TikTok: the moment of the video that is its cover (the start). */
  coverMs?: number
  /** YouTube: who can see it (public), its category as a number (26, how-to and style), made for children (no), tell subscribers (yes). */
  privacy?: 'public' | 'unlisted' | 'private'
  category?: string
  madeForKids?: boolean
  notifySubscribers?: boolean
  /** Threads: its topic. */
  topic?: string
}

export type OptionName = keyof PublishOptions
type Shape = { platform: Platform; format: Format; media: { kind: string; durationMs?: number | null }[] }

/** What a person can choose for this post besides text and files. Nothing else in `options` is kept. */
export function optionsOf({ platform, format, media }: Shape): OptionName[] {
  const cover: OptionName[] = media.length === 1 && media[0].kind === 'video' && format !== 'story' ? ['coverMs'] : []
  switch (platform) {
    case 'instagram':
      return format === 'reel' ? [...cover, 'shareToFeed', 'aiGenerated'] : [...cover, 'aiGenerated']
    case 'tiktok':
      return [...cover, 'paidPartnership', 'ownBusiness', 'aiGenerated']
    case 'youtube':
      return ['privacy', 'category', 'notifySubscribers', 'madeForKids', 'aiGenerated']
    case 'threads':
      return ['topic']
    case 'x':
      return ['aiGenerated']
    default:
      return []
  }
}
/** The categories of YouTube that fit food and drinks. 26 is what a video gets when nobody chooses. */
export const CATEGORIES: Record<string, string> = { '26': 'How-to and style', '22': 'People and blogs', '24': 'Entertainment', '27': 'Education', '17': 'Sports', '19': 'Travel and events', '28': 'Science and technology', '23': 'Comedy' }
export const USUAL_CATEGORY = '26'

/** Says something other than what the network does by itself. */
const TELLS: { [K in OptionName]-?: (value: unknown) => boolean } = {
  aiGenerated: (v) => v === true,
  paidPartnership: (v) => v === true,
  ownBusiness: (v) => v === true,
  shareToFeed: (v) => v === false,
  coverMs: (v) => Number.isInteger(v) && (v as number) > 0 && (v as number) < 86_400_000,
  privacy: (v) => v === 'unlisted' || v === 'private',
  category: (v) => typeof v === 'string' && v in CATEGORIES && v !== USUAL_CATEGORY,
  madeForKids: (v) => v === true,
  notifySubscribers: (v) => v === false,
  topic: (v) => typeof v === 'string' && !!v.trim(),
}
/** Only the choices that this post can have and that change something, always in the same order. So an approval sees every real change and no other. */
export function tidyOptions(shape: Shape, options: Record<string, unknown>): PublishOptions {
  const out: Record<string, unknown> = {}
  for (const name of optionsOf(shape)) if (TELLS[name](options[name])) out[name] = name === 'topic' ? cut(String(options.topic).replace(/\s+/g, ' ').trim(), 50) : options[name]
  if (out.paidPartnership) delete out.ownBusiness
  // Another video can be shorter than the one the cover came from.
  const length = shape.media[0]?.durationMs
  if (length && Number(out.coverMs) >= length) delete out.coverMs
  return out as PublishOptions
}

/** '0:03' for the moment of a cover. */
const minutes = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
/** The choices as short sentences for people: English texts that are also the translation keys. */
export function optionWords(options: PublishOptions): [text: string, vars?: Record<string, string>][] {
  const words: [string, Record<string, string>?][] = []
  if (options.privacy === 'unlisted') words.push(['Only people with the link can see it'])
  if (options.privacy === 'private') words.push(['Nobody else can see it'])
  if (options.paidPartnership) words.push(['Marked as a paid partnership'])
  if (options.ownBusiness) words.push(['Marked as advertising for ourselves'])
  if (options.aiGenerated) words.push(['Marked as made with AI'])
  if (options.coverMs) words.push(['Cover from {time}', { time: minutes(options.coverMs) }])
  if (options.shareToFeed === false) words.push(['Only among the Reels, not in the grid'])
  if (options.category) words.push(['Category: {name}', { name: CATEGORIES[options.category] }])
  if (options.notifySubscribers === false) words.push(['Subscribers get no message'])
  if (options.madeForKids) words.push(['Made for children'])
  if (options.topic) words.push(['Topic: {topic}', { topic: options.topic }])
  return words
}

export type Channel = {
  id: string
  organizationId: string
  service: string
  type: string
  /** The handle. */
  name: string
  title: string
  link: string
  disconnected: boolean
  locked: boolean
  paused: boolean
  /** Somebody has the Buffer app, so a reminder can arrive. */
  phone: boolean
}

/** One Buffer key as a page may show it. The key itself never leaves the server. */
export type ConnectionView = {
  id: string
  label: string
  /** The Buffer account behind the key. */
  owner: string
  /** Works for several brands, so only the owner of the dashboard may change it. */
  shared: boolean
  /** This person may change it. */
  mine: boolean
  state: 'ok' | 'trouble'
  trouble: string
  checkedAt: number | null
  expiresOn: string | null
  daysLeft: number | null
  by: Stamp | null
  /** Only for people who may change it. `usedBy` is the name of the brand that has it, or of the account in this brand. */
  channels: (Channel & { platform: Platform | null; accountId: string | null; elsewhere: string | null })[]
}

export type AccountView = Account & {
  mode: 'connected' | 'reminder' | 'planning' | 'attention'
  /** What to do, when something is wrong. */
  why: string
  /** Buffer cannot reach this network at all. */
  byHand: boolean
  waiting: number
  /** Approved posts with a time ahead that nobody scheduled. */
  ready: number
  /** Posts that did not go out yet, drafts too, and how many of them are approved. */
  open: number
  approved: number
  last: { postId: string; title: string; at: number; url: string } | null
}

export type DeliveryStep = { id: 'queued' | 'files' | 'scheduled' | 'live'; state: 'done' | 'now' | 'ahead' | 'wrong'; at: number | null }
export type DeliveryView = {
  id: string
  postId: string
  title: string
  version: number
  /** Waits for a person, goes out next, or is published. */
  part: 'person' | 'next' | 'done'
  platform: Platform
  handle: string
  cover: { assetId: string; kind: 'image' | 'video' | 'document'; thumb: boolean } | null
  mode: 'time' | 'now'
  dueAt: number
  state: 'waiting' | 'sending' | 'unsure' | 'handed' | 'sent' | 'failed' | 'recalled'
  code: string
  /** Buffer’s or the network’s own words, or a sentence of ours about the cause. */
  said: string
  liveAt: number | null
  liveUrl: string
  by: Stamp
  steps: DeliveryStep[]
  updatedAt: number
}

export type ConnectionsPage = {
  connections: ConnectionView[]
  accounts: AccountView[]
  deliveries: DeliveryView[]
  /** May add a Buffer key for this brand. */
  mayConnect: boolean
  /** May share a key between the brands. */
  owner: boolean
}
