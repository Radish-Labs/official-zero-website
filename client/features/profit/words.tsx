import { Fragment, type ReactNode } from 'react'
import { lang, t } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import { CHANNELS, SPEND_CHANNELS, wordVars, type Span } from '../../../shared/profit.ts'
import { dayLabel, daysBetween, monthName } from '../../../shared/time.ts'

export const monthLabel = (month: string) => `${monthName(`${month}-01`, lang())} ${month.slice(0, 4)}`
export const dayWords = (day: string) => dayLabel(day, lang(), today())
export const channelName = (key: string) => t(CHANNELS[key] ?? key)
export const spendName = (key: string) => t(SPEND_CHANNELS[key] ?? CHANNELS[key] ?? key)
export const daysIn = (span: Span) => daysBetween(span.from, span.to) + 1

/** A sentence of the server, with its amounts, days and months in the language of the reader. */
export function say(text: string, vars: Record<string, string | number> = {}): string {
  // An amount and its unit stay on one line.
  const words = Object.fromEntries(Object.entries(wordVars(vars)).map(([key, value]) => [key, typeof vars[key] === 'number' ? value.replace(/ /g, '\u00a0') : value]))
  if (typeof vars.month === 'string') words.month = monthLabel(vars.month)
  if (typeof vars.day === 'string') words.day = dayWords(vars.day)
  if (typeof vars.note === 'string') words.note = fromExecutive(vars.note)
  return t(text, words)
}

/** A sentence in which some of the words are more than text, for example a bold amount. */
export function rich(text: string, parts: Record<string, ReactNode>): ReactNode {
  return t(text)
    .split(/(\{\w+\})/)
    .map((piece, i) => {
      const key = /^\{(\w+)\}$/.exec(piece)?.[1]
      return <Fragment key={i}>{key && key in parts ? parts[key] : piece}</Fragment>
    })
}

/** Executive writes its reasons in English, some of them with days and amounts inside. */
export const EXECUTIVE_SAYS = [
  'No wallet entries from {a} to {b}. The import of this month may not be complete.',
  '{a} was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs.',
  '{a} was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs. Other {b} ads booked in this month: {c}.',
  'The sales per day are {a} lower than Profit and Loss for this month.',
  'The sales per day are {a} higher than Profit and Loss for this month.',
  'The sales in Profit and Loss were last updated on {a}.',
  'The sales were last updated on {a}, before the month was over.',
  'Executive has no complete sales summary for {a} yet. Open its dashboard once.',
]
const SHAPES = EXECUTIVE_SAYS.map((text) => ({ text, shape: new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w\}/g, '(.+?)')}$`) }))
const MONTHS: Record<string, string> = { May: 'Mei', Aug: 'Agu', Oct: 'Okt', Dec: 'Des' }
export function fromExecutive(text: string): string {
  if (lang() === 'en' || !text) return text
  for (const { text: line, shape } of SHAPES) {
    const found = shape.exec(text)
    if (found) return t(line, Object.fromEntries(['a', 'b', 'c'].map((key, i) => [key, (found[i + 1] ?? '').replace(/\b(May|Aug|Oct|Dec)\b/g, (m) => MONTHS[m])])))
  }
  return t(text)
}
