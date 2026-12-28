import type { IconName } from '../../ui/icons.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import type { BoardStatus, PostCard } from '../../../shared/posts.ts'
import { formatRule } from '../../../shared/platforms.ts'
import { inOrder, isLate, momentOf, type Filters } from './plan.ts'
import { DAY, clockOf, dayLabel, dayOf, monthName, weekdayName, type Day } from '../../../shared/time.ts'

/** What a status is called and what its mark looks like. */
export const STATUS: Record<BoardStatus, { label: string; tone: string; icon: IconName }> = {
  review: { label: 'To review', tone: 'open', icon: 'eye' },
  sent_back: { label: 'Sent back', tone: 'orange', icon: 'undo' },
  hold: { label: 'On hold', tone: 'amber', icon: 'hold' },
  draft: { label: 'Draft', tone: 'draft', icon: 'edit' },
  approved: { label: 'Approved', tone: 'mint', icon: 'check' },
  scheduled: { label: 'Scheduled', tone: 'cyan', icon: 'clock' },
  live: { label: 'Live', tone: 'ink', icon: 'globe' },
  failed: { label: 'Not sent', tone: 'red', icon: 'alert' },
}

/**
 * The word for a status: in a list of many posts ('list'), in the narrow days of the calendar ('cell') or anywhere else.
 * “Live” is also the name of the page for live streams, and Indonesian has a word of its own for each.
 */
export function statusWords(board: BoardStatus, place?: 'list' | 'cell'): string {
  if (lang() === 'id') {
    if (board === 'live') return 'Tayang'
    const short = { review: 'Tinjau', sent_back: 'Revisi', failed: 'Gagal' }[board as string]
    if (short && place === 'cell') return short
  }
  return board === 'draft' && place === 'list' ? t('Drafts') : t(STATUS[board].label)
}

/** What a filter found: 'To review, “kopi”: 3 posts'. */
export function foundWords({ status, q }: Pick<Filters, 'status' | 'q'>, n: number): string {
  const what = [status && statusWords(status, 'list'), q.trim() && `“${q.trim()}”`].filter(Boolean).join(', ')
  return (what && what + ': ') + tn(n, '{n} post', '{n} posts')
}

/** 'Wed, 30 Dec'. The year only shows for days that are far away, so the plan for January stays short in December. */
export const dateWords = (day: Day, now = today()) => dayLabel(day, lang(), Math.abs(Date.parse(day) - Date.parse(now)) < 200 * DAY ? day : now, true)
/** 'Today', 'Tomorrow', 'Yesterday' or 'Wed, 30 Dec'. */
export function dayWords(day: Day, now = today()): string {
  if (day === now) return t('Today')
  if (day === dayOf(Date.parse(now + 'T12:00:00+07:00') + DAY)) return t('Tomorrow')
  if (day === dayOf(Date.parse(now + 'T12:00:00+07:00') - DAY)) return t('Yesterday')
  return dateWords(day, now)
}
/** 'Today, 19:00' or 'Wed, 30 Dec, 19:00'. */
export const momentWords = (moment: number | null, now = today()) => (moment === null ? t('No date yet') : `${dayWords(dayOf(moment), now)}, ${clockOf(moment)}`)
/** The shortest one, for the narrow days of the calendar: '7 Jan, 19:00'. */
export const shortMoment = (moment: number) => `${dayLabel(dayOf(moment), lang(), dayOf(moment))}, ${clockOf(moment)}`
/** The same in the middle of a sentence: 'today at 19:00' or 'Wed, 30 Dec at 19:00'. */
export function whenWords(moment: number, now = today()): string {
  const day = dayOf(moment)
  const time = clockOf(moment)
  if (day === now) return t('today at {time}', { time })
  if (day === dayOf(Date.parse(now + 'T12:00:00+07:00') + DAY)) return t('tomorrow at {time}', { time })
  if (day === dayOf(Date.parse(now + 'T12:00:00+07:00') - DAY)) return t('yesterday at {time}', { time })
  return t('{day} at {time}', { day: dateWords(day, now), time })
}

/** When posts are due, the soonest first, or that some of them are late already. */
function dueWords(posts: PostCard[], now: number): string {
  const alone = posts.length === 1
  const late = posts.filter((post) => isLate(post, now)).length
  if (late) return alone ? t('Its planned time has passed.') : tn(late, 'The planned time of one of them has passed.', 'The planned time of {n} of them has passed.')
  const first = posts.find((post) => post.scheduledAt !== null)
  if (!first) return alone ? t('It has no date yet.') : t('None of them has a date yet.')
  const when = whenWords(first.scheduledAt!)
  return alone ? t('It is planned for {when}.', { when }) : t('The first is planned for {when}.', { when })
}
/** One true sentence about what waits for a review, or about what comes next. */
export function waitingWords(todo: PostCard[], posts: PostCard[], now: number, approver: boolean, filtered: boolean): string {
  if (!todo.length) {
    const next = posts.filter((post) => (momentOf(post) ?? 0) > now && ['approved', 'scheduled'].includes(post.board)).sort(inOrder)[0]
    if (!next) return filtered ? t('Nothing else is planned with this filter.') : posts.length ? t('Nothing else is planned yet.') : t('Write the first post, or ask Claude for a plan.')
    return t(next.board === 'scheduled' ? 'Next is “{title}”, {when}.' : '“{title}” is approved for {when}, but nobody scheduled it yet.', { title: next.title, when: whenWords(momentOf(next)!) })
  }
  if (!approver) return `${t('An approver decides about these.')} ${dueWords(todo, now)}`
  const soon = todo.filter((post) => post.scheduledAt !== null && post.scheduledAt < now + 2 * DAY)
  if (soon.length > 1 && !todo.some((post) => isLate(post, now))) return t(soon.length === todo.length ? 'All of them are planned within two days, the first {when}.' : '{n} of them are planned within two days, the first {when}.', { n: soon.length, when: whenWords(soon[0].scheduledAt!) })
  return dueWords(todo, now)
}
/** What a writer reads first: the posts that came back, and how soon they are due. */
export const backWords = (back: PostCard[], now: number) => `${tn(back.length, 'Read the note and change it.', 'Read the notes and change them.')} ${dueWords(back, now)}`

/** 'Wednesday, 30 December' */
export const fullDay = (day: Day, now = today()) =>
  `${weekdayName(day, lang())}, ${Number(day.slice(8))} ${monthName(day, lang())}${Math.abs(Date.parse(day) - Date.parse(now)) < 200 * DAY ? '' : ' ' + day.slice(0, 4)}`

/** 'December 2026', or 'Dec 2026 – Jan 2027' for weeks that cross a month. */
export function monthsWords(from: Day, to: Day): string {
  const l = lang()
  if (from.slice(0, 7) === to.slice(0, 7)) return `${monthName(from, l)} ${from.slice(0, 4)}`
  return `${monthName(from, l, true)}${from.slice(0, 4) === to.slice(0, 4) ? '' : ' ' + from.slice(0, 4)} – ${monthName(to, l, true)} ${to.slice(0, 4)}`
}

/** What the post is: 'Reel', 'Carousel, 4 files'. */
export const formatWords = (post: PostCard) => {
  const label = t(formatRule(post.platform, post.format)?.label ?? 'Post')
  return post.mediaCount > 1 ? t('{format}, {n} files', { format: label, n: post.mediaCount }) : label
}
