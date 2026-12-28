import type { IconName } from '../../ui/icons.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import type { BoardStatus, PostCard } from '../../../shared/posts.ts'
import { formatRule } from '../../../shared/platforms.ts'
import type { Filters } from './plan.ts'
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
const label = (day: Day, now: Day) => dayLabel(day, lang(), Math.abs(Date.parse(day) - Date.parse(now)) < 200 * DAY ? day : now, true)
/** 'Today', 'Tomorrow', 'Yesterday' or 'Wed, 30 Dec'. */
export function dayWords(day: Day, now = today()): string {
  if (day === now) return t('Today')
  if (day === dayOf(Date.parse(now + 'T12:00:00+07:00') + DAY)) return t('Tomorrow')
  if (day === dayOf(Date.parse(now + 'T12:00:00+07:00') - DAY)) return t('Yesterday')
  return label(day, now)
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
  return t('{day} at {time}', { day: label(day, now), time })
}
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
