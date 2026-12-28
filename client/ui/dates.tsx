import { useCallback, useEffect, useRef, useState } from 'react'
import { addDays, addMonths, at, clockOf, dayLabel, dayOf, daysBetween, isDay, monthName, monthStart, weekStart, weekdayNames, type Day } from '../../shared/time.ts'
import { Button, Field, IconButton, cx } from './controls.tsx'
import { Popover } from './overlay.tsx'
import { Icon } from './icons.tsx'
import { lang, t } from '../app/i18n.ts'

/** Today in Jakarta. The page follows the clock, also across midnight. */
export const today = () => dayOf(Date.now())
export function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return now
}

/** One month. `range` shows the days between two ends. Arrow keys move, Enter chooses. */
export function MonthGrid({ value, range, onPick, min, max }: { value?: Day | null; range?: { from: Day; to: Day | null }; onPick: (day: Day) => void; min?: Day; max?: Day }) {
  const now = today()
  const [month, setMonth] = useState(monthStart(range?.from ?? value ?? now))
  const [focus, setFocus] = useState(range?.from ?? value ?? now)
  const grid = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  useEffect(() => {
    if (moved.current) grid.current?.querySelector<HTMLElement>(`[data-day="${focus}"]`)?.focus()
    moved.current = false
  }, [focus, month])
  const first = weekStart(month)
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i))
  const l = lang()
  return (
    <div className="cal">
      <header>
        <strong>
          {monthName(month, l)} {month.slice(0, 4)}
        </strong>
        <IconButton icon="back" label={t('Previous month')} bare small onClick={() => setMonth(addMonths(month, -1))} />
        <IconButton icon="next" label={t('Next month')} bare small onClick={() => setMonth(addMonths(month, 1))} />
      </header>
      <div
        className="cal-grid"
        ref={grid}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
          if (!step) return
          event.preventDefault()
          const next = addDays(focus, step)
          if ((min && next < min) || (max && next > max)) return
          moved.current = true
          setFocus(next)
          if (monthStart(next) !== month) setMonth(monthStart(next))
        }}
      >
        {weekdayNames(l).map((name) => (
          <span key={name}>{name}</span>
        ))}
        {days.map((day) => {
          const on = day === value || day === range?.from || day === range?.to
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              tabIndex={day === focus || (monthStart(focus) !== month && day === month) ? 0 : -1}
              aria-pressed={on}
              aria-label={dayLabel(day, l, now, true)}
              disabled={(!!min && day < min) || (!!max && day > max)}
              className={cx(monthStart(day) !== month && 'is-out', day === now && 'is-today', range?.to && day > range.from && day < range.to && 'is-between')}
              onClick={() => (setFocus(day), onPick(day))}
            >
              {Number(day.slice(8))}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function DayField({ label, value, onChange, min, max, hint, empty, small, wrong }: { label?: string; value: Day | null; onChange: (day: Day | null) => void; min?: Day; max?: Day; hint?: string; empty?: string; small?: boolean; wrong?: string | null }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const close = useCallback(() => setAnchor(null), [])
  return (
    <Field label={label} hint={hint} wrong={wrong}>
      {(props) => (
        <>
          <button {...props} type="button" className={cx('input', small && 'is-small')} style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left' }} aria-haspopup="dialog" onClick={(e) => setAnchor(e.currentTarget)}>
            <span className={cx('grow clip', !value && 'faint')}>{value ? dayLabel(value, lang(), today(), true) : (empty ?? t('Choose a date'))}</span>
            <Icon name="calendar" size={15} />
          </button>
          {anchor && (
            <Popover anchor={anchor} close={close} label={label ?? t('Choose a date')}>
              <MonthGrid value={value} min={min} max={max} onPick={(day) => (onChange(day), close())} />
              {empty !== undefined && value && (
                <Button kind="plain" small onClick={() => (onChange(null), close())}>
                  {t('No date')}
                </Button>
              )}
            </Popover>
          )}
        </>
      )}
    </Field>
  )
}

/** A date and a time in Jakarta. */
export function MomentField({ label, value, onChange, min, hint, wrong, slots }: { label?: string; value: number | null; onChange: (moment: number | null) => void; min?: number; hint?: string; wrong?: string | null; slots?: string[] }) {
  const day = value == null ? null : dayOf(value)
  const clock = value == null ? '19:00' : clockOf(value)
  return (
    <div className="stack tight">
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 148px', gap: 8, alignItems: 'end' }}>
        <DayField label={label} value={day} empty={t('No date yet')} min={min == null ? undefined : dayOf(min)} onChange={(next) => onChange(next ? at(next, clock) : null)} />
        <input className="input mono" type="time" aria-label={t('Time in Jakarta')} value={clock} disabled={!day} onChange={(e) => day && e.target.value && onChange(at(day, e.target.value))} />
      </div>
      {!!slots?.length && day && (
        <div className="chips">
          {slots.map((slot) => (
            <button key={slot} type="button" className="chip" aria-pressed={slot === clock} onClick={() => onChange(at(day, slot))}>
              <b>{slot}</b>
            </button>
          ))}
        </div>
      )}
      {wrong ? <span className="wrong t-red" role="alert">{wrong}</span> : hint ? <span className="faint" style={{ fontSize: 12 }}>{hint}</span> : null}
    </div>
  )
}

export type Period = { from: Day; to: Day }
/**
 * The period in the address of a page, by the same rules as on the server: days that are still to come are cut off. null when there is
 * none, or when it cannot be a period.
 */
export function periodIn(query: URLSearchParams, longest = 400): Period | null {
  const now = today()
  const from = query.get('from')
  const to = query.get('to')
  if (!isDay(from) || !isDay(to) || from > to || from > now) return null
  const period = { from, to: to > now ? now : to }
  return daysBetween(period.from, period.to) < longest ? period : null
}
/** The same, with the last `days` days when nobody chose a period. */
export const periodOf = (query: URLSearchParams, days = 28, longest = 400): Period => periodIn(query, longest) ?? { from: addDays(today(), 1 - days), to: today() }
/** The usual periods. All of them end today or yesterday, in Jakarta. */
export function periods(now = today()): { id: string; label: string; from: Day; to: Day }[] {
  const month = monthStart(now)
  return [
    { id: '7d', label: t('Last 7 days'), from: addDays(now, -6), to: now },
    { id: '28d', label: t('Last 28 days'), from: addDays(now, -27), to: now },
    { id: 'month', label: t('This month'), from: month, to: now },
    { id: 'last-month', label: t('Last month'), from: addMonths(month, -1), to: addDays(month, -1) },
    { id: '90d', label: t('Last 90 days'), from: addDays(now, -89), to: now },
  ]
}
export const periodLabel = ({ from, to }: Period) => {
  const l = lang()
  const now = today()
  return from === to ? dayLabel(from, l, now) : `${dayLabel(from, l, from.slice(0, 4) === to.slice(0, 4) ? from : now)} – ${dayLabel(to, l, now)}`
}

/** One control for “from → to”, with the usual periods as shortcuts. */
export function PeriodPicker({ value, onChange, max = today() }: { value: Period; onChange: (period: Period) => void; max?: Day }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [first, setFirst] = useState<Day | null>(null)
  const close = useCallback(() => (setAnchor(null), setFirst(null)), [])
  const known = periods().find((p) => p.from === value.from && p.to === value.to)
  return (
    <>
      <button type="button" className="range" aria-haspopup="dialog" onClick={(e) => setAnchor(e.currentTarget)}>
        <Icon name="calendar" />
        {known && <span>{known.label}</span>}
        <i>{periodLabel(value)}</i>
      </button>
      {anchor && (
        <Popover anchor={anchor} close={close} align="end" label={t('Choose a period')}>
          <div className="row top wrap" style={{ gap: 14 }}>
            <div className="stack tight" style={{ minWidth: 130 }}>
              {periods().map((p) => (
                <button key={p.id} type="button" className="chip" aria-pressed={known?.id === p.id} onClick={() => (onChange({ from: p.from, to: p.to }), close())}>
                  {p.label}
                </button>
              ))}
            </div>
            <div>
              <MonthGrid
                key={first ?? value.from}
                max={max}
                range={first ? { from: first, to: null } : value}
                onPick={(day) => {
                  if (!first) return setFirst(day)
                  onChange(day < first ? { from: day, to: first } : { from: first, to: day })
                  close()
                }}
              />
              <p className="faint" style={{ marginTop: 8, fontSize: 12 }}>{first ? t('Now choose the last day.') : t('Or choose the first day.')}</p>
            </div>
          </div>
        </Popover>
      )}
    </>
  )
}
