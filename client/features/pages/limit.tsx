import type { ReactNode } from 'react'
import { t } from '../../app/i18n.ts'
import type { PageIssue } from '../../../shared/pages.ts'
import { withNames } from '../../../shared/pages.ts'
import { useDesk } from './desk.ts'

/** A check in the words of the reader. */
export const sayIssue = (issue: PageIssue) => t(issue.message, withNames(issue.vars, t))

/**
 * How long a text is, and by how much it is too long. Nothing is cut off while somebody types or pastes, and the page is saved all the
 * same; it only cannot go out. `soft` is where Google stops, and a text may go on after that.
 */
export function limit(text: string, max: number, soft?: number): { count?: ReactNode; wrong: string | null } {
  const n = [...text].length
  if (n > max) return { count: <span className="t-red">{`${n} / ${max}`}</span>, wrong: t('{n} characters too many. {max} fit.', { n: n - max, max }) }
  return { count: soft ? `${n} / ${soft}` : n > max * 0.8 ? `${n} / ${max}` : undefined, wrong: null }
}

/** The same for a cell of a table or a row of pictures, where the field itself has no room for a sentence. */
export function TooLong({ block, fields }: { block: string; fields: string[] }) {
  const own = useDesk().issues.filter((one) => one.long && one.block === block && fields.includes(one.field ?? ''))
  return own.map((one, i) => (
    <span key={i} className="wrong" role="alert">
      {sayIssue(one)}
    </span>
  ))
}
