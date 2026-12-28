import type { ReactNode } from 'react'
import { Link } from '../app/router.tsx'
import { cx } from '../ui/controls.tsx'
import { Why } from '../ui/overlay.tsx'
import { t } from '../app/i18n.ts'
import { MISSING, percent } from '../../shared/money.ts'

export type Bar = { key: string; label: ReactNode; note?: ReactNode; value: number | null; color?: string; to?: string; onClick?: () => void; mark?: ReactNode }

/** Ranked amounts, longest first. Works for negative amounts too: they run to the left of zero and are red. */
export function Bars({ rows, format, label, color = 'var(--c1)', max }: { rows: Bar[]; format: (value: number) => string; label: string; color?: string; max?: number }) {
  const values = rows.map((r) => r.value ?? 0)
  const high = Math.max(max ?? 0, 0, ...values)
  const low = Math.min(0, ...values)
  const span = high - low || 1
  const zero = (-low / span) * 100
  return (
    <ul className="bars" aria-label={label}>
      {rows.map((row) => {
        const value = row.value ?? 0
        const width = (Math.abs(value) / span) * 100
        const inside = (
          <>
            <span className="bars-label">
              {row.mark}
              <span className="clip">{row.label}</span>
              {row.note && <small className="clip">{row.note}</small>}
            </span>
            <b className={cx('mono', value < 0 && 't-red')}>{row.value == null ? MISSING : format(row.value)}</b>
            <span className="bars-track">
              {low < 0 && <i className="bars-zero" style={{ left: `${zero}%` }} />}
              {row.value != null && value !== 0 && <i className={cx('bars-fill', value < 0 && 'is-minus')} style={{ left: `${value < 0 ? zero - width : zero}%`, width: `max(2px, ${width}%)`, background: value < 0 ? 'var(--so-red)' : (row.color ?? color) }} />}
            </span>
          </>
        )
        return (
          <li key={row.key}>
            {row.to ? (
              <Link to={row.to}>{inside}</Link>
            ) : row.onClick ? (
              <button type="button" onClick={row.onClick}>{inside}</button>
            ) : (
              <div>{inside}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export type FunnelStep = { key: string; label: string; value: number | null; why?: ReactNode; note?: ReactNode }
/** Steps that follow each other. Each one shows which part of the step before got this far. */
export function Funnel({ steps, format, label }: { steps: FunnelStep[]; format: (value: number) => string; label: string }) {
  const top = Math.max(1, ...steps.map((s) => s.value ?? 0))
  return (
    <ol className="funnel" aria-label={label}>
      {steps.map((step, i) => {
        const before = i ? steps[i - 1].value : null
        const part = step.value != null && before ? step.value / before : null
        return (
          <li key={step.key}>
            <span className="funnel-label">
              {step.label} {step.why && <Why label={step.label}>{step.why}</Why>}
              {step.note && <small>{step.note}</small>}
            </span>
            <b className="mono">{step.value == null ? MISSING : format(step.value)}</b>
            <span className="bars-track">{step.value ? <i className="bars-fill" style={{ left: 0, width: `max(2px, ${(step.value / top) * 100}%)`, background: 'var(--c1)' }} /> : null}</span>
            <small className="funnel-part">{i === 0 ? '' : part == null ? MISSING : t('{part} of the step before', { part: percent(part, 1) })}</small>
          </li>
        )
      })}
    </ol>
  )
}

export type BridgeStep = {
  key: string
  label: string
  /** What this step adds or takes away; for a total, the total itself. null: not known. */
  amount: number | null
  kind: 'start' | 'change' | 'total'
  why?: ReactNode
  note?: ReactNode
  onOpen?: () => void
}
/** From sales down to what is left, one line per cost. Each bar starts where the one above it ended. */
export function Bridge({ steps, format, label }: { steps: BridgeStep[]; format: (value: number) => string; label: string }) {
  let running = 0
  const spans = steps.map((step) => {
    const amount = step.amount ?? 0
    const from = step.kind === 'change' ? running : 0
    const to = step.kind === 'change' ? running + amount : amount
    running = to
    return { from, to }
  })
  const low = Math.min(0, ...spans.flatMap((s) => [s.from, s.to]))
  const high = Math.max(1, ...spans.flatMap((s) => [s.from, s.to]))
  const pos = (v: number) => ((v - low) / (high - low)) * 100
  return (
    <ol className="bridge" aria-label={label}>
      {steps.map((step, i) => {
        const { from, to } = spans[i]
        const total = step.kind !== 'change'
        const color = total ? (to < 0 ? 'var(--so-red)' : step.kind === 'start' ? 'var(--c1)' : 'var(--c3)') : (step.amount ?? 0) < 0 ? 'var(--c-rest)' : 'var(--c1)'
        const inside = (
          <>
            <span className="bridge-label">
              <span className="clip">{step.label}</span>
              {step.note && <small>{step.note}</small>}
            </span>
            <span className="bars-track">
              {low < 0 && <i className="bars-zero" style={{ left: `${pos(0)}%` }} />}
              {step.amount != null && <i className="bars-fill" style={{ left: `${Math.min(pos(from), pos(to))}%`, width: `max(2px, ${Math.abs(pos(to) - pos(from))}%)`, background: color }} />}
            </span>
            <b className={cx('mono', step.kind === 'total' && to < 0 && 't-red')}>{step.amount == null ? MISSING : format(step.amount)}</b>
          </>
        )
        return (
          <li key={step.key} className={total ? 'is-total' : undefined}>
            {step.onOpen ? <button type="button" onClick={step.onOpen}>{inside}</button> : <div>{inside}</div>}
            {step.why ? <Why label={step.label}>{step.why}</Why> : <span className="why" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}
