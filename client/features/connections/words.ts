import { lang, t } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import type { Platform } from '../../../shared/platforms.ts'
import { DELIVERY_EVENTS, NEEDS_PERSON, deliverySentence, deliveryWords, foreignWords, type AccountView, type DeliveryStep, type DeliveryView } from '../../../shared/publish.ts'
import { DAY, clockOf, dayLabel, dayOf } from '../../../shared/time.ts'

export type Tone = 'red' | 'amber' | 'mint' | 'cyan' | undefined

/** 'today, 19:00', 'tomorrow, 09:00' or '30 Dec, 19:00' */
export function momentWords(moment: number): string {
  const day = dayOf(moment)
  const time = clockOf(moment)
  if (day === today()) return t('today, {time}', { time })
  if (day === dayOf(Date.now() + DAY)) return t('tomorrow, {time}', { time })
  if (day === dayOf(Date.now() - DAY)) return t('yesterday, {time}', { time })
  return `${dayLabel(day, lang(), today())}, ${time}`
}

export function modeWords(account: AccountView): { label: string; tone: Tone; note: string } {
  switch (account.mode) {
    case 'connected':
      return { label: t('Connected through Buffer'), tone: 'mint', note: '' }
    case 'reminder':
      return { label: t('Buffer reminds a person'), tone: 'cyan', note: t('Buffer sends a reminder to a phone, and somebody posts it there.') }
    case 'attention':
      // A dead key stands above the list already, with the button that solves it.
      return { label: t('Needs attention'), tone: 'red', note: ['key', 'rights'].includes(account.connection?.trouble ?? '') ? t('Waits for a new Buffer key') : t(account.why) }
    default:
      return { label: t('Only for planning'), tone: undefined, note: account.byHand ? t('Buffer does not reach this network. Post by hand, then mark it as posted.') : '' }
  }
}

/** Why a post waits or did not go out, and what helps. */
export function noteWords(note: string, code: string, platform: Platform): string {
  const { text, vars } = deliverySentence(note, code, platform)
  return t(text, vars)
}
/** The same note word for word, for the places where somebody looks for the exact reason. */
export function exactWords(note: string, code: string, platform: Platform): string {
  const theirs = foreignWords(note, code, platform)
  return theirs ? t('{name} says: “{words}”', theirs) : t(note)
}

/** One or two words for the state, and a sentence when there is something to know. */
export function stateWords(d: DeliveryView): { label: string; tone: Tone; note: string } {
  const words = d.said && ['post', 'network', 'file', 'limit'].includes(d.code) ? noteWords(d.said, d.code, d.platform) : t(deliveryWords(d.code))
  switch (d.state) {
    case 'sent':
      return { label: t('Published'), tone: d.code ? 'amber' : undefined, note: words }
    case 'failed':
      return { label: t('Not published'), tone: 'red', note: words }
    case 'unsure':
      return { label: t('Checking with Buffer'), tone: 'amber', note: words }
    case 'sending':
      return { label: t('On its way to Buffer'), tone: 'cyan', note: '' }
    case 'waiting':
      return { label: t('Waits for Buffer'), tone: NEEDS_PERSON.includes(d.code) ? 'amber' : 'cyan', note: words }
  }
  if (d.code === 'sending') return { label: t('Going out now'), tone: 'cyan', note: '' }
  if (d.code === 'reminded') return { label: t('Post it by hand'), tone: 'amber', note: words }
  if (NEEDS_PERSON.includes(d.code)) return { label: d.code === 'no-link' ? t('Sent, without a link') : t('Needs a look'), tone: 'amber', note: words }
  return { label: t('Scheduled at Buffer'), tone: 'cyan', note: words }
}

export const stepWords = (step: DeliveryStep, d: DeliveryView): string => {
  if (step.state === 'wrong') return step.id === 'files' ? t('The files did not get to Buffer') : step.id === 'scheduled' ? t('Buffer did not take it') : t(DELIVERY_EVENTS.failed)
  switch (step.id) {
    case 'queued':
      return t('Handed over for publishing')
    case 'files':
      return step.state === 'done' ? t('Photos and videos are at Buffer') : t('Photos and videos go to Buffer')
    case 'scheduled':
      return step.state === 'done' ? t(DELIVERY_EVENTS.scheduled) : t('Buffer takes it')
    case 'live':
      if (step.state !== 'done' && d.code === 'reminded') return t('Somebody posts it on the phone')
      if (step.state !== 'done' && d.code === 'no-link') return t('Buffer sent it, without a link')
      return step.state === 'done' ? t(DELIVERY_EVENTS.live) : d.mode === 'now' ? t('Goes live as soon as possible') : t('Goes live {when}', { when: momentWords(d.dueAt) })
  }
}
