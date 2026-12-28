import { lang, t, tn } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import type { IconName } from '../../ui/icons.tsx'
import { PLATFORMS, formatRule, type Platform } from '../../../shared/platforms.ts'
import type { BoardStatus, PostContent, PostEvent } from '../../../shared/posts.ts'
import { deliveryWords } from '../../../shared/publish.ts'
import { HOUR, MINUTE, addDays, clockOf, dayLabel, dayOf, daysBetween } from '../../../shared/time.ts'
import { exactWords } from '../connections/words.ts'

type Tone = 'amber' | 'orange' | 'mint' | 'cyan' | 'red'
/** The first four say what people decided, the others what happened to the post afterwards. */
export const STATUS: Record<BoardStatus, { label: string; tone?: Tone; ring?: boolean }> = {
  review: { label: 'To review', ring: true },
  sent_back: { label: 'Sent back', tone: 'orange' },
  hold: { label: 'On hold', tone: 'amber' },
  draft: { label: 'Draft' },
  approved: { label: 'Approved', tone: 'mint' },
  scheduled: { label: 'Scheduled', tone: 'cyan' },
  live: { label: 'Live' },
  failed: { label: 'Not sent', tone: 'red' },
}

/** 'Today, 19:00' or 'Wed, 30 Dec, 19:00', in Jakarta. */
export function momentWords(moment: number | null, now = Date.now()): string {
  if (moment === null) return t('No date yet')
  const day = dayOf(moment)
  const here = dayOf(now)
  const word = day === here ? t('Today') : day === addDays(here, 1) ? t('Tomorrow') : day === addDays(here, -1) ? t('Yesterday') : dayLabel(day, lang(), here, true)
  return `${word}, ${clockOf(moment)}`
}

/** The same inside a sentence: 'today, 19:00', 'Wed, 30 Dec, 19:00'. */
export function momentIn(moment: number | null, now = Date.now()): string {
  if (moment === null) return t('no date')
  const gap = daysBetween(dayOf(now), dayOf(moment))
  const time = clockOf(moment)
  return gap === 0 ? t('today, {time}', { time }) : gap === 1 ? t('tomorrow, {time}', { time }) : gap === -1 ? t('yesterday, {time}', { time }) : momentWords(moment, now)
}
/** After a verb: 'goes out today at 19:00', 'goes out on Wed, 30 Dec at 19:00'. */
export function momentOn(moment: number | null, now = Date.now()): string {
  if (moment === null) return t('no date')
  const gap = daysBetween(dayOf(now), dayOf(moment))
  const time = clockOf(moment)
  return gap === 0 ? t('today at {time}', { time }) : gap === 1 ? t('tomorrow at {time}', { time }) : t('on {day} at {time}', { day: dayLabel(dayOf(moment), lang(), dayOf(now), true), time })
}

/** 'in 2 days', 'in 40 minutes', '3 days ago'. */
export function away(moment: number, now = Date.now()): string {
  const gap = moment - now
  const days = daysBetween(dayOf(now), dayOf(moment))
  if (gap < 0) {
    if (days < 0) return tn(-days, '{n} day ago', '{n} days ago')
    const hours = Math.floor(-gap / HOUR)
    return hours ? tn(hours, '{n} hour ago', '{n} hours ago') : tn(Math.max(1, Math.floor(-gap / MINUTE)), '{n} minute ago', '{n} minutes ago')
  }
  if (days > 0 && gap > 12 * HOUR) return tn(days, 'in {n} day', 'in {n} days')
  const hours = Math.floor(gap / HOUR)
  return hours ? tn(hours, 'in {n} hour', 'in {n} hours') : tn(Math.max(1, Math.ceil(gap / MINUTE)), 'in {n} minute', 'in {n} minutes')
}

/** 'Carousel, 3 files' */
export function formatWords(platform: Platform, content: Pick<PostContent, 'format' | 'media'>): string {
  const label = t(formatRule(platform, content.format)?.label ?? 'Post')
  return content.media.length > 1 ? t('{format}, {n} files', { format: label, n: content.media.length }) : label
}

const EVENTS: Record<string, [icon: IconName, words: string]> = {
  created: ['plus', 'Written'],
  submitted: ['eye', 'Sent for review'],
  revised: ['edit', 'Changed'],
  approval_lost: ['alert', 'The approval no longer counts, because the post changed'],
  approved: ['check', 'Approved'],
  sent_back: ['undo', 'Sent back'],
  held: ['hold', 'Put on hold'],
  released: ['next', 'Taken off hold'],
  proposal_dismissed: ['close', 'Suggested time turned down'],
  deleted: ['trash', 'Deleted'],
  restored: ['refresh', 'Restored'],
  undone: ['undo', 'Took the decision back'],
  // What publishing writes into the same history.
  queued: ['clock', 'Waits for Buffer'],
  scheduled: ['clock', 'Buffer has it'],
  reminded: ['phone', 'Buffer sent a reminder'],
  live: ['globe', 'Published'],
  failed: ['alert', 'Not published'],
  taken_back: ['undo', 'Taken back from Buffer'],
  rewritten: ['edit', 'Somebody changed the words in Buffer'],
  corrected: ['edit', 'Link or time corrected'],
  unmarked: ['undo', 'Not online after all'],
}
export function eventWords(event: PostEvent, platform: Platform): { icon: IconName; title: string; note: string } {
  const { to, why, code } = event.data ?? {}
  if (event.kind === 'moved') return { icon: 'calendar', title: typeof to === 'number' ? t('Moved to {when}', { when: momentIn(to) }) : t('Date taken away'), note: event.note }
  if (event.kind === 'proposed') return { icon: 'clock', title: typeof to === 'number' ? t('Suggested {when}', { when: momentIn(to) }) : t('Suggested another time'), note: event.note }
  // It waited here, so there was nothing to take back.
  if (why === 'auto-off') return { icon: 'undo', title: t('Taken out of the line'), note: t(deliveryWords(why)) }
  const [icon, words] = EVENTS[event.kind] ?? ['info', 'Updated']
  // People write notes in their own words. What went wrong has a sentence of ours, or the words of Buffer or the network.
  return { icon, title: t(words), note: event.kind === 'failed' ? exactWords(event.note, String(code), platform) : event.note }
}

/** 'Dimas, Sari and Branda' */
export function names(list: string[], most = 3): string {
  const shown = list.slice(0, most)
  if (list.length > most) return t('{names} and {n} more', { names: shown.join(', '), n: list.length - most })
  return shown.length < 2 ? (shown[0] ?? '') : t('{names} or {last}', { names: shown.slice(0, -1).join(', '), last: shown.at(-1)! })
}

export const networkName = (platform: Platform) => PLATFORMS[platform].name
export const dayShort = (moment: number | null) => (moment === null ? '–' : dayLabel(dayOf(moment), lang(), today()).replace(/ \d{4}$/, ''))

/** The start of a note, short enough for one line and without its full stop. */
export function brief(text: string, most = 90): string {
  const line = text.trim().split('\n')[0].replace(/[.\s]+$/, '')
  return line.length > most ? line.slice(0, most).replace(/\s+\S*$/, '') + '…' : line
}
