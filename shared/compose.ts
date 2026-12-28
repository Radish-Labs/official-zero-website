import { tidyOptions, type PublishOptions } from './publish.ts'
import { PLATFORMS, formatRule, lengthOn, linkPlace, showsTitle, takesComment, type Format, type FormatRule, type Platform } from './platforms.ts'
import { hashtagsIn, issuesOf, stands, type Issue, type Media, type MediaItem, type PostFull } from './posts.ts'
import { withoutMarks } from './marks.ts'
import { DAY, MINUTE, addDays, at, dayOf, type Day } from './time.ts'
import type { TrackLink } from './campaigns.ts'
import type { Asset } from './types.ts'
import { cut } from './text.ts'

/**
 * Writing once for several accounts. Everything is shared until somebody adapts an account, and then only the adapted parts are its
 * own. The composer draws what is decided here.
 */
export type Target = { id: string; platform: Platform; slots: string[] }

export type Parts = {
  media: MediaItem[]
  caption: string
  firstComment: string
  /** Only YouTube shows it, and LinkedIn as the name of a PDF. */
  title: string
  link: string
  /** The tracking link that `link` came from. */
  linkId: string | null
  when: number | null
}
/** A part that is missing here is shared. The options of a network are never shared, because every network has others. */
export type Own = Partial<Parts> & { format?: Format; options?: PublishOptions }
export type Draft = {
  shared: Parts
  accountIds: string[]
  own: Record<string, Own>
  campaignId: string | null
  /** Each account goes out at its own usual time on the chosen day. */
  usual: boolean
}
/** What one account gets in the end. */
export type Version = Parts & { accountId: string; platform: Platform; format: Format; options: PublishOptions }

export const emptyDraft = (): Draft => ({
  shared: { media: [], caption: '', firstComment: '', title: '', link: '', linkId: null, when: null },
  accountIds: [],
  own: {},
  campaignId: null,
  usual: false,
})

/* ---- The right format ---- */

type Shape = Pick<MediaItem, 'kind' | 'width' | 'height' | 'durationMs'>
const fitsCount = (f: FormatRule, media: Shape[]) => media.length >= f.media[0] && media.length <= f.media[1]
const fitsKinds = (f: FormatRule, media: Shape[]) => media.every((m) => f.kinds.includes(m.kind))
const fitsLength = (f: FormatRule, media: Shape[]) => media.every((m) => m.kind !== 'video' || !f.seconds || m.durationMs == null || m.durationMs / 1000 <= f.seconds[1] + 0.5)

/**
 * One photo is a post, several are a carousel, an upright video is a reel or short, a wide one a video. When nothing fits, the
 * closest format is chosen, so that the message says what is really wrong. A story is never chosen by itself.
 */
export function chooseFormat(platform: Platform, media: Shape[]): Format {
  const first = media[0]
  const upright = (first?.width ?? 9) <= (first?.height ?? 16)
  const wish: Format[] = first?.kind !== 'video' ? ['feed', 'carousel', 'text'] : upright ? ['reel', 'short', 'video', 'feed'] : ['video', 'feed', 'reel', 'short']
  const place = (f: FormatRule) => (wish.includes(f.id) ? wish.indexOf(f.id) : wish.length)
  const formats = PLATFORMS[platform].formats.filter((f) => f.id !== 'story').sort((a, b) => place(a) - place(b))
  const fits = formats.filter((f) => fitsCount(f, media) && fitsKinds(f, media))
  const best = fits.find((f) => fitsLength(f, media)) ?? fits[0]
  if (best) return best.id
  const off = (f: FormatRule) =>
    (media.length && !f.media[1] ? 100 : 0) + media.filter((m) => !f.kinds.includes(m.kind)).length * 2 + Math.max(0, media.length - f.media[1]) + Math.max(0, f.media[0] - media.length)
  return formats.reduce((a, b) => (off(b) < off(a) ? b : a)).id
}

const takes = (platform: Platform, kind: MediaItem['kind']) => PLATFORMS[platform].formats.some((f) => f.id !== 'story' && f.kinds.includes(kind))
/** False when a network has no place at all for one of these files, for example a photo on YouTube. */
export const canTake = (platform: Platform, media: Pick<MediaItem, 'kind'>[]) => media.every((m) => takes(platform, m.kind))

export type FormatChoice = { id: Format; label: string; fits: boolean; needs: '' | 'video' | 'photo' | 'several' | 'one' | 'none' }
/** Every format of a network, and what the files would have to be for the ones that do not fit. */
export function formatChoices(platform: Platform, media: Shape[]): FormatChoice[] {
  return PLATFORMS[platform].formats.map((f) => {
    const fits = !media.length || (fitsCount(f, media) && fitsKinds(f, media))
    const needs = fits
      ? ''
      : !f.media[1]
        ? 'none'
        : media.length > f.media[1] && f.media[1] === 1
          ? 'one'
          : media.length < f.media[0]
            ? 'several'
            : f.kinds.includes('image')
              ? 'photo'
              : 'video'
    return { id: f.id, label: f.label, fits, needs }
  })
}

/* ---- Time ---- */

/** The usual times of these accounts, each once, in order. */
export const slotsOf = (targets: Target[]) => [...new Set(targets.flatMap((t) => t.slots))].sort()

const EARLIEST = 7 * 60
const LATEST = 21 * 60
/** Nobody can prepare something that goes out in the next minutes. */
export const SOON = 10 * MINUTE

/**
 * The moment on a day that fits best: the time that the post wants, or the nearest one with room between it and the other posts of the
 * same account. First with two hours in between, then one, then half an hour, always between seven in the morning and nine at night.
 */
export function slotOn(day: Day, wanted: string, taken: number[], now: number): number | null {
  const [hours, minutes] = wanted.split(':').map(Number)
  const start = hours * 60 + minutes
  const near = taken.filter((moment) => Math.abs(moment - at(day, wanted)) < 2 * DAY)
  for (const room of [120, 60, 30]) {
    for (let by = 0; by <= LATEST; by += 30) {
      for (const minute of by ? [start + by, start - by] : [start]) {
        if (by && (minute < EARLIEST || minute > LATEST)) continue
        const moment = at(day) + minute * MINUTE
        if (moment < now + SOON) continue
        if (near.every((other) => Math.abs(other - moment) >= room * MINUTE)) return moment
      }
    }
  }
  return null
}

/** A usual time on this day that has not passed: the one closest to `near`, or the first one that nothing else uses. */
export function usualMoment(day: Day, slots: string[], now: number, { near, busy = [] }: { near?: number | null; busy?: number[] } = {}): number | null {
  const times = slots.map((slot) => at(day, slot)).filter((moment) => moment > now)
  if (!times.length) return null
  if (near != null) return times.reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a))
  return times.find((moment) => !busy.includes(moment)) ?? null
}

/** The time that a new post starts with when somebody only chose a day. A day that has passed gives no date. */
export function startMoment(day: Day, targets: Target[], now: number, busy: number[] = []): number | null {
  if (day < dayOf(now)) return null
  const slots = targets.find((t) => t.slots.length)?.slots ?? ['19:00']
  const usual = usualMoment(day, slots, now, { busy }) ?? (busy.length ? slotOn(day, slots.find((slot) => at(day, slot) > now) ?? slots[0], busy, now) : null)
  if (usual !== null) return usual
  // Every usual time of today has passed: the next half hour, or tomorrow when the day is nearly over.
  const soon = Math.ceil((now + 15 * MINUTE) / (30 * MINUTE)) * 30 * MINUTE
  return dayOf(soon) === day ? soon : startMoment(addDays(day, 1), targets, now, busy)
}

const sharedWhen = (draft: Draft, target: Target, now: number) => {
  const { when } = draft.shared
  return when === null || !draft.usual ? when : (usualMoment(dayOf(when), target.slots, now, { near: when }) ?? when)
}

/* ---- Shared and own ---- */

export type Part = 'caption' | 'media' | 'format' | 'title' | 'firstComment' | 'link' | 'when'
export const sameMedia = (a: Media[], b: Media[]) => a.length === b.length && a.every((m, i) => m.assetId === b[i].assetId && m.alt.trim() === b[i].alt.trim())

export function versionOf(draft: Draft, target: Target, now: number): Version {
  const own = draft.own[target.id] ?? {}
  const media = own.media ?? draft.shared.media
  const format = own.format && formatRule(target.platform, own.format) ? own.format : chooseFormat(target.platform, media)
  const link = own.link === undefined ? draft.shared : { link: own.link, linkId: own.linkId ?? null }
  return {
    accountId: target.id,
    platform: target.platform,
    format,
    media,
    caption: own.caption ?? draft.shared.caption,
    title: showsTitle(target.platform, media) ? (own.title ?? draft.shared.title) : '',
    firstComment: takesComment(target.platform, format) ? (own.firstComment ?? draft.shared.firstComment) : '',
    link: link.link,
    linkId: link.linkId,
    when: own.when === undefined ? sharedWhen(draft, target, now) : own.when,
    options: tidyOptions({ platform: target.platform, format, media }, own.options ?? {}),
  }
}

/** Gives one account its own version of some parts. A part that ends up the same as the shared one is shared again. */
export function adapt(draft: Draft, target: Target, patch: Own, now: number): Draft {
  const own: Own = { ...draft.own[target.id], ...patch }
  const { shared } = draft
  if (own.caption === shared.caption) delete own.caption
  if (own.firstComment === shared.firstComment) delete own.firstComment
  if (own.title === shared.title) delete own.title
  if (own.link !== undefined && own.link === shared.link) {
    delete own.link
    delete own.linkId
  }
  if (own.media && sameMedia(own.media, shared.media)) delete own.media
  if (own.format === chooseFormat(target.platform, own.media ?? shared.media)) delete own.format
  if (own.when !== undefined && own.when === sharedWhen(draft, target, now)) delete own.when
  if (own.options && !Object.keys(own.options).length) delete own.options
  for (const key of Object.keys(own) as (keyof Own)[]) if (own[key] === undefined) delete own[key]
  return withOwn(draft, target.id, own)
}

/** Back to what everybody has: one part, or everything. A tracking link and the options of a network belong to one account and stay. */
export function shareAgain(draft: Draft, accountId: string, part?: Part): Draft {
  const own = { ...draft.own[accountId] }
  if (!part) return withOwn(draft, accountId, { ...(own.linkId ? { link: own.link, linkId: own.linkId } : {}), ...(own.options ? { options: own.options } : {}) })
  delete own[part]
  if (part === 'link') delete own.linkId
  return withOwn(draft, accountId, own)
}

function withOwn(draft: Draft, accountId: string, own: Own): Draft {
  const all = { ...draft.own, [accountId]: own }
  if (!Object.keys(own).length) delete all[accountId]
  return { ...draft, own: all }
}

const PART_ORDER: Part[] = ['caption', 'media', 'format', 'title', 'firstComment', 'link', 'when']
/** What this account has for itself, in the order of the form. Its tracking link is no difference that anybody chose. */
export const ownParts = (draft: Draft, accountId: string): Part[] =>
  PART_ORDER.filter((part) => draft.own[accountId]?.[part] !== undefined && !(part === 'link' && draft.own[accountId].linkId))

/** Changing the files can make a format impossible that somebody chose for the old ones. Those go back to the automatic one. */
export function setMedia(draft: Draft, media: MediaItem[], targets: Target[]): Draft {
  let next: Draft = { ...draft, shared: { ...draft.shared, media } }
  for (const target of targets) {
    const own = next.own[target.id]
    if (own?.format && !own.media && !formatChoices(target.platform, media).find((f) => f.id === own.format)?.fits) next = shareAgain(next, target.id, 'format')
  }
  return next
}

/** Accounts in the order somebody uses them: the last ones first, the others as the brand sorted them. */
export function byLastUse<T extends { id: string }>(accounts: T[], lastUsed: string[]): T[] {
  const place = (id: string) => (lastUsed.includes(id) ? lastUsed.indexOf(id) : lastUsed.length)
  return accounts.map((account, i) => ({ account, i })).sort((a, b) => place(a.account.id) - place(b.account.id) || a.i - b.i).map(({ account }) => account)
}

/* ---- Checks, next to the field they belong to ---- */

export type Spot = 'media' | 'caption' | 'title' | 'firstComment' | 'format' | 'link' | 'when'
export const PAST = 'This time has passed. Choose a later one.'
export const BAD_LINK = 'This link does not look right. Start it with https://'
export const isLink = (text: string) => /^https:\/\/[^\s/]+\.\S+$/.test(text.trim())
const SPOTS: Record<string, Spot> = {
  '{platform} has no such format. Choose another one.': 'format',
  'The caption is {n} characters too long for {platform}.': 'caption',
  'Write a caption.': 'caption',
  'There is no caption yet.': 'caption',
  'Add a title. {platform} shows it in public.': 'title',
  'The title is {n} characters too long for {platform}.': 'title',
  'YouTube takes no < or > in the title.': 'title',
  'YouTube takes no < or > in the text.': 'caption',
  '{platform} allows {max} hashtags. This has {n}.': 'caption',
  '{platform} has no first comment, so it is left out.': 'firstComment',
  '{platform} has no first comment for this format, so it is left out.': 'firstComment',
  'The first comment is {n} characters too long for {platform}.': 'firstComment',
  'Links in {platform} captions cannot be tapped. Use the link in bio.': 'caption',
  'The link does not go out with this post. Put it in the bio, where people can tap it.': 'link',
  'People would see the formatting marks {marks} in the caption.': 'caption',
  'People would see the formatting marks {marks} in the title.': 'title',
  'The title has the formatting marks {marks}. Only your team reads it.': 'title',
  'People would see the formatting marks {marks} in the first comment.': 'firstComment',
  [PAST]: 'when',
  [BAD_LINK]: 'link',
}
export const ONLY_VIDEOS = '{platform} only takes videos.'
export const NO_PDF = '{platform} takes no PDF files.'
export const spotOf = (issue: Issue): Spot => SPOTS[issue.message] ?? 'media'

/** Not even a draft can be saved with one of these. */
export const isHard = (issue: Issue) => issue.message === PAST || issue.message === BAD_LINK

/** Nothing is wrong yet, something is only not there yet. The composer stays quiet about it until somebody wants to send the post. */
const NOT_YET = new Set(['Add a photo or video.', 'Add at least {n} photos.', 'Write a caption.', 'There is no caption yet.', 'Add a title. {platform} shows it in public.', BAD_LINK])
export const isMissing = (issue: Issue, version: Version) => NOT_YET.has(issue.message) && !(issue.message === 'Add at least {n} photos.' && version.media.length > 0)

export type Checked = { target: Target; version: Version; issues: Issue[] }
export function checkAll(draft: Draft, targets: Target[], now: number): Checked[] {
  return targets.map((target) => {
    const version = versionOf(draft, target, now)
    let issues = issuesOf(target.platform, asRead(version))
    // Files that this network never takes are one remark, not one for every file and rule.
    const strange = version.media.find((m) => !takes(target.platform, m.kind))
    if (strange) issues = [{ level: 'block', message: strange.kind === 'document' ? NO_PDF : ONLY_VIDEOS, vars: { platform: PLATFORMS[target.platform].name } }, ...issues.filter((i) => spotOf(i) !== 'media')]
    if (version.link.trim() && !isLink(version.link)) issues.push({ level: 'block', message: BAD_LINK })
    if (version.when !== null && version.when <= now) issues.push({ level: 'block', message: PAST })
    return { target, version, issues }
  })
}

export type Gathered = { issue: Issue; targets: Target[] }
/** The same remark for several accounts is one remark. */
export function gather(checked: Checked[], spot: Spot, quiet = false): Gathered[] {
  const found = new Map<string, Gathered>()
  for (const { target, version, issues } of checked)
    for (const issue of issues) {
      if (spotOf(issue) !== spot || (quiet && isMissing(issue, version))) continue
      const key = issue.level + issue.message + JSON.stringify(issue.vars ?? {})
      const known = found.get(key)
      if (known) known.targets.push(target)
      else found.set(key, { issue, targets: [target] })
    }
  return [...found.values()].sort((a, b) => Number(b.issue.level === 'block') - Number(a.issue.level === 'block'))
}

/** One press that solves it for this account: another format, fewer files, no post there at all, or a text without formatting marks. */
export type Fix = { label: string; vars?: Record<string, string | number>; own?: Own; leave?: true; unmark?: 'caption' | 'title' | 'firstComment' }
export function fixFor(issue: Issue, version: Version): Fix | null {
  if (issue.vars?.marks) return { label: 'Take them out', unmark: spotOf(issue) as Fix['unmark'] }
  if (spotOf(issue) !== 'media' || issue.level !== 'block') return null
  if (issue.message === ONLY_VIDEOS || issue.message === NO_PDF) {
    const media = version.media.filter((m) => takes(version.platform, m.kind))
    if (!media.length) return { label: 'Leave out {platform}', vars: issue.vars, leave: true }
    return { label: issue.message === NO_PDF ? 'Leave out the PDF' : media.length > 1 ? 'Use only the videos' : 'Use only the video', own: { media } }
  }
  const automatic = chooseFormat(version.platform, version.media)
  if (automatic !== version.format && !issuesOf(version.platform, { ...version, format: automatic }).some((i) => i.level === 'block' && spotOf(i) === 'media'))
    return { label: 'Use {format} instead', vars: { format: formatRule(version.platform, automatic)!.label }, own: { format: undefined } }
  const n = Number(issue.vars?.n)
  if (issue.message === 'Only {n} fit in this format.' && n < version.media.length) return { label: n === 1 ? 'Use only the first one' : 'Use the first {n}', vars: { n }, own: { media: version.media.slice(0, n) } }
  if (version.media.length > 1 && /^(File|Video|Photo) \{n\}/.test(issue.message) && version.media[n - 1]) return { label: 'Leave out file {n}', vars: { n }, own: { media: version.media.filter((_, i) => i !== n - 1) } }
  return null
}

/**
 * Solves a problem that these accounts have. When it is about files, and every account that shares them has it, the shared files change;
 * otherwise only these accounts get something of their own.
 */
export function solved(draft: Draft, all: Target[], hit: Target[], fix: Fix, now: number): Draft {
  const ids = hit.map((one) => one.id)
  if (fix.unmark) {
    const part = fix.unmark
    const clean = <T extends Own>(one: T): T => ({ ...one, [part]: withoutMarks(one[part]!) })
    const mine = ids.filter((id) => draft.own[id]?.[part] !== undefined)
    return { ...draft, shared: mine.length < ids.length ? clean(draft.shared) : draft.shared, own: { ...draft.own, ...Object.fromEntries(mine.map((id) => [id, clean(draft.own[id])])) } }
  }
  if (fix.leave || !fix.own) return { ...draft, accountIds: draft.accountIds.filter((id) => !ids.includes(id)) }
  const sharing = all.filter((one) => !draft.own[one.id]?.media)
  const together = !!fix.own.media && sharing.length > 0 && sharing.every((one) => ids.includes(one.id))
  const rest = together ? hit.filter((one) => draft.own[one.id]?.media) : hit
  return rest.reduce((old, target) => adapt(old, target, fix.own!, now), together ? setMedia(draft, fix.own.media!, all) : draft)
}

/** How full a caption is on its network, together with a link that stands under it. */
export function countOf(version: Version) {
  const rule = PLATFORMS[version.platform]
  const { caption, firstComment } = asRead(version)
  return { length: lengthOn(version.platform, caption), max: rule.caption, tags: hashtagsIn(caption + ' ' + firstComment).length, maxTags: rule.hashtags ?? null }
}

/** A title that everybody sees, out of the first line, without hashtags and never cut in the middle of a word. */
export function titleFrom(caption: string, max = PLATFORMS.youtube.title!): string {
  const line = (withoutMarks(caption).split('\n').find((l) => l.replace(/#[\p{L}\p{N}_]+/gu, '').trim()) ?? '').replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\s+/g, ' ').trim()
  const letters = [...line]
  if (letters.length <= max) return line
  const cut = letters.slice(0, max).join('')
  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).trim()
}

/* ---- Links ---- */

/** A version as people read it: the link stands under the caption where it belongs there. It is checked, shown and saved like this. */
export function asRead<T extends Pick<Version, 'platform' | 'format' | 'caption' | 'link'> & { media: unknown[] }>(version: T): T {
  const link = version.link.trim()
  if (!link || linkPlace(version) !== 'caption' || version.caption.includes(link)) return version
  return { ...version, caption: [version.caption.trimEnd(), link].filter(Boolean).join('\n\n') }
}
/** The caption as somebody typed it, without the link that `asRead` put under it. */
export function asTyped(version: Pick<Version, 'platform' | 'format' | 'caption' | 'link'> & { media: unknown[] }): string {
  const { caption, link } = version
  const text = caption.trimEnd()
  if (!link || linkPlace(version) !== 'caption' || !text.endsWith(link)) return caption
  const rest = text.slice(0, -link.length)
  return !rest || /\n\s*$/.test(rest) ? rest.trimEnd() : caption
}

/** The campaign link that was made for this account, or at least for its network. */
export function linkFor(version: Pick<Version, 'accountId' | 'platform' | 'format'>, links: TrackLink[]): TrackLink | null {
  const wanted = placementFor(version)
  const score = (l: TrackLink) => (l.accountId === version.accountId ? 8 : 0) + (l.platform === version.platform ? 4 : 0) + (l.placement === wanted ? 2 : l.placement === 'bio' || l.placement === 'post' ? 1 : 0)
  const fits = links.filter((l) => l.active && (l.accountId ? l.accountId === version.accountId : l.platform === version.platform))
  return fits.sort((a, b) => score(b) - score(a))[0] ?? null
}
/** Where people tap the link of a post on this network. */
export const placementFor = ({ platform, format }: Pick<Version, 'platform' | 'format'>) => (format === 'story' ? 'story' : PLATFORMS[platform].links === 'bio' ? 'bio' : 'post')

/* ---- Saving ---- */

/** The name for the calendar when there is no text, for example a story: what the file is called. */
const nameOf = (version: Version) => version.title.trim() || (version.caption.trim() ? '' : (version.media[0]?.title ?? ''))

export type PostBody = { accountId: string; format: Format; title?: string; caption: string; firstComment: string; link: string; media: Media[]; scheduledAt: number | null; options?: PublishOptions }
export const bodyOf = (version: Version): PostBody => ({
  accountId: version.accountId,
  format: version.format,
  ...(nameOf(version) ? { title: nameOf(version) } : {}),
  caption: asRead(version).caption,
  firstComment: version.firstComment,
  link: version.link.trim(),
  media: version.media.map(({ assetId, alt }) => ({ assetId, alt })),
  scheduledAt: version.when,
  ...(Object.keys(version.options).length ? { options: version.options } : {}),
})

/* ---- Changing a post that exists ---- */

/** A post as a draft with one account, so writing and changing work the same way. */
export function draftOf(post: PostFull): Draft {
  return {
    shared: { media: post.media, caption: asTyped(post), firstComment: post.firstComment, title: post.title, link: post.link, linkId: post.linkId, when: post.scheduledAt },
    accountIds: [post.accountId],
    own: ownOf(post.accountId, post.platform, post.media, post.format, post.options),
    campaignId: post.campaign?.id ?? null,
    usual: false,
  }
}

/** What the only account of a post has beyond the text: a format that is not the automatic one, and the options of its network. */
function ownOf(accountId: string, platform: Platform, media: Shape[], format: Format, options: PublishOptions): Draft['own'] {
  const own: Own = { ...(format === chooseFormat(platform, media) ? {} : { format }), ...(Object.keys(options).length ? { options } : {}) }
  return Object.keys(own).length ? { [accountId]: own } : {}
}

/** Everything about one post that can change, in one flat piece. */
export type Shot = Version & { campaignId: string | null }
export type Change = Exclude<keyof Shot, 'platform' | 'linkId'>
const CHANGES: Change[] = ['accountId', 'media', 'caption', 'format', 'title', 'firstComment', 'link', 'when', 'campaignId', 'options']
/** As the server keeps a text, so that nobody reads about a change that only it made: letters in one piece, and a title without extra spaces. */
const settled = (part: Change, value: string) => (part === 'title' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : value.normalize('NFC').trimEnd())
const same = (part: Change, a: Shot, b: Shot) => {
  if (part === 'media') return sameMedia(a.media, b.media)
  if (part === 'options') return JSON.stringify(a.options) === JSON.stringify(b.options)
  const [x, y] = [a[part], b[part]]
  return typeof x === 'string' && typeof y === 'string' ? settled(part, x) === settled(part, y) : x === y
}
export const changesOf = (before: Shot, now: Shot): Change[] => CHANGES.filter((part) => !same(part, before, now))
/** The date and the campaign are not part of what a reviewer approved. */
export const isMaterial = (changes: Change[]) => changes.some((part) => part !== 'when' && part !== 'campaignId')

/** The name that a new post gets when nobody chose one. */
export const autoName = (caption: string) => cut(withoutMarks(caption).split('\n')[0], 80)

/**
 * Only what changed travels to the server, so nothing that somebody else touched is overwritten. `name` is what the post is called in
 * the calendar now: a name that came from the first line of the text follows it, and any other loses its formatting marks with the text,
 * because this form has no field for it.
 */
export function patchOf(before: Shot, now: Shot, name = '') {
  const body = bodyOf(now)
  const patch: Partial<PostBody> & { campaignId?: string | null } = {}
  for (const part of changesOf(before, now)) {
    if (part === 'when') patch.scheduledAt = now.when
    else if (part === 'campaignId') patch.campaignId = now.campaignId
    else if (part === 'title') patch.title = now.title.trim()
    else if (part === 'options') patch.options = now.options
    else Object.assign(patch, { [part]: body[part] })
  }
  // Another link, or files that came or went, also changes what stands under the caption.
  if (body.caption.trimEnd() !== asRead(before).caption.trimEnd()) patch.caption = body.caption
  if (patch.caption && name && !showsTitle(now.platform, now.media)) {
    const called = name === autoName(asRead(before).caption) ? autoName(patch.caption) : withoutMarks(name)
    if (called !== name) patch.title = called
  }
  return patch
}

export type Outcome = {
  /** The approval was for the old version, so it goes away. */
  losesApproval: boolean
  /** Buffer already has the old version. It has to come back first. */
  takesBack: boolean
  /** Buffer has the post and only gets a new time. */
  movesThere: boolean
  /** This person may not move an approved post, only suggest another time. */
  suggests: boolean
}
const AT_PROVIDER = ['waiting', 'sending', 'unsure', 'scheduled']
/** What saving would do to the post, so the composer can say it before it happens. */
export function outcomeOf(post: Pick<PostFull, 'status' | 'delivery' | 'approved'> & Partial<Pick<PostFull, 'heldFrom'>>, changes: Change[], mayApprove: boolean): Outcome {
  const material = isMaterial(changes)
  const moved = changes.includes('when')
  const there = AT_PROVIDER.includes(post.delivery)
  return {
    losesApproval: material && !!post.approved && stands(post),
    takesBack: material && there,
    movesThere: !material && moved && there && mayApprove,
    suggests: !material && moved && stands(post) && !mayApprove,
  }
}

/**
 * Two people changed the same post. What only the other person touched is taken over, what only I touched stays, and where both did
 * something, mine stays on screen and `clashes` says what to look at. `sent` is what I sent before without hearing that it arrived: when
 * it comes back like this, nobody else wrote it.
 */
export function mergeTheirs(base: Shot, mine: Shot, theirs: Shot, sent: Shot[] = []): { merged: Shot; taken: Change[]; clashes: Change[] } {
  const merged = { ...mine }
  const taken: Change[] = []
  const clashes: Change[] = []
  for (const part of CHANGES) {
    if ([base, mine, ...sent].some((one) => same(part, one, theirs))) continue
    if (same(part, base, mine)) {
      Object.assign(merged, { [part]: theirs[part] }, part === 'link' ? { linkId: theirs.linkId } : {}, part === 'accountId' ? { platform: theirs.platform } : {})
      taken.push(part)
    } else clashes.push(part)
  }
  return { merged, taken, clashes }
}

/** The other way round: a flat version as a draft with one account again. */
export function draftFrom(shot: Shot): Draft {
  const { accountId, platform, format, campaignId, options, ...shared } = shot
  return { shared, accountIds: [accountId], own: ownOf(accountId, platform, shared.media, format, options), campaignId, usual: false }
}

/* ---- Unsent drafts in the browser ---- */

export const isBlank = ({ shared, own }: Draft) =>
  !shared.media.length && !shared.caption.trim() && !shared.firstComment.trim() && !shared.title.trim() && !shared.link.trim() && !Object.values(own).some((o) => o.caption?.trim() || o.media?.length || o.title?.trim() || o.firstComment?.trim())

/** Reads a draft that an older version of the page may have written. Anything that does not look right gives null. */
export function readDraft(value: unknown): Draft | null {
  const blank = emptyDraft()
  const record = value as Draft
  if (!record || typeof record !== 'object' || !record.shared || typeof record.shared !== 'object' || !Array.isArray(record.accountIds)) return null
  const parts = (from: Partial<Parts>): Own => {
    const out: Own = {}
    for (const key of ['caption', 'firstComment', 'title', 'link'] as const) if (typeof from[key] === 'string') out[key] = from[key]
    if (Array.isArray(from.media)) out.media = from.media.filter((m) => m && typeof m.assetId === 'string' && typeof m.kind === 'string').map((m) => ({ ...m, alt: typeof m.alt === 'string' ? m.alt : '' }))
    if (from.when === null || Number.isFinite(from.when)) out.when = from.when
    if (typeof from.linkId === 'string' || from.linkId === null) out.linkId = from.linkId
    return out
  }
  return {
    shared: { ...blank.shared, ...parts(record.shared) } as Parts,
    accountIds: record.accountIds.filter((id) => typeof id === 'string'),
    own: Object.fromEntries(Object.entries(record.own ?? {}).filter(([, own]) => own && typeof own === 'object').map(([id, own]) => [id, { ...parts(own), ...(typeof own.format === 'string' ? { format: own.format } : {}), ...(own.options && typeof own.options === 'object' ? { options: own.options } : {}) }])),
    campaignId: typeof record.campaignId === 'string' ? record.campaignId : null,
    usual: record.usual === true,
  }
}

/** A file from the library as it sits in a post. */
export const toMedia = (asset: Asset): MediaItem => ({
  assetId: asset.id,
  alt: asset.alt,
  kind: asset.kind,
  mime: asset.mime,
  width: asset.width,
  height: asset.height,
  durationMs: asset.durationMs,
  bytes: asset.bytes,
  codec: asset.codec,
  thumb: asset.thumb,
  poster: asset.poster,
  title: asset.title,
})
