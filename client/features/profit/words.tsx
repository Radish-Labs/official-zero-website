import { Fragment, type ReactNode } from 'react'
import { lang, t } from '../../app/i18n.ts'
import { Alert } from '../../ui/data.tsx'
import { today } from '../../ui/dates.tsx'
import { CHANNELS, SPEND_CHANNELS, executiveWords, wordVars, type Remark, type Span } from '../../../shared/profit.ts'
import { idr, idrShort } from '../../../shared/money.ts'
import { dayLabel, daysBetween, monthName } from '../../../shared/time.ts'

export const monthLabel = (month: string) => `${monthName(`${month}-01`, lang())} ${month.slice(0, 4)}`
export const dayWords = (day: string) => dayLabel(day, lang(), today())
export const channelName = (key: string) => t(CHANNELS[key] ?? key)
export const spendName = (key: string) => t(SPEND_CHANNELS[key] ?? CHANNELS[key] ?? key)
export const daysIn = (span: Span) => daysBetween(span.from, span.to) + 1

/** What is left, in red when it is a loss. */
export const Left = ({ value, short }: { value: number | null | undefined; short?: boolean }) => <span className={value != null && value < 0 ? 't-red' : undefined}>{short ? idrShort(value) : idr(value)}</span>

/** A sentence of the server, with its amounts, days and months in the language of the reader. */
export function say(text: string, vars: Record<string, string | number> = {}): string {
  // An amount and its unit stay on one line.
  const words = Object.fromEntries(Object.entries(wordVars(vars)).map(([key, value]) => [key, typeof vars[key] === 'number' ? value.replace(/ /g, '\u00a0') : value]))
  if (typeof vars.month === 'string') words.month = monthLabel(vars.month)
  if (typeof vars.day === 'string') words.day = dayWords(vars.day)
  if (typeof vars.source === 'string') words.source = t(vars.source)
  if (typeof vars.note === 'string') words.note = fromExecutive(vars.note)
  return t(text, words)
}

/** Above a list: which of its days nobody knows, and why. Otherwise an empty list would look like a period without sales. */
export const Unknown = ({ remarks }: { remarks: Remark[] }) => (remarks.length ? <Alert tone="amber" title={remarks.map((r) => say(r.text, r.vars)).join(' ')} /> : null)

/** A sentence in which some of the words are more than text, for example a bold amount. */
export function rich(text: string, parts: Record<string, ReactNode>): ReactNode {
  return t(text)
    .split(/(\{\w+\})/)
    .map((piece, i) => {
      const key = /^\{(\w+)\}$/.exec(piece)?.[1]
      return <Fragment key={i}>{key && key in parts ? parts[key] : piece}</Fragment>
    })
}

const MONTHS: Record<string, string> = { May: 'Mei', Aug: 'Agu', Oct: 'Okt', Dec: 'Des' }
/** What Executive wrote, in the language of the reader. */
export function fromExecutive(text: string): string {
  const { text: line, vars } = executiveWords(text)
  return t(line, lang() === 'en' ? vars : Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, value.replace(/\b(May|Aug|Oct|Dec)\b/g, (m) => MONTHS[m])])))
}
