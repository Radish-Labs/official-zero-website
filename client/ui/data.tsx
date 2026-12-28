import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon, type IconName } from './icons.tsx'
import { Button, cx } from './controls.tsx'
import { Why } from './overlay.tsx'
import { lang, t } from '../app/i18n.ts'
import { today } from './dates.tsx'
import type { Mark } from './status.ts'
import { MISSING, numShort, percent } from '../../shared/money.ts'
import { DAY, HOUR, MINUTE, clockOf, dayLabel, dayOf } from '../../shared/time.ts'
import type { ApiError } from '../app/api.ts'
import type { Stamp } from '../../shared/types.ts'

export const Worm = () => (
  <div className="worm" role="status" aria-label={t('Loading')}>
    <i /><i /><i /><i /><i />
  </div>
)
export const Bone = (style: CSSProperties) => <div className="bone" style={{ height: 16, ...style }} />

export function Empty({ icon, title, note, children, small }: { icon: IconName; title: string; note?: ReactNode; children?: ReactNode; small?: boolean }) {
  return (
    <div className={cx('empty', small && 'is-small')}>
      <i>
        <Icon name={icon} />
      </i>
      <p>
        {title}
        {note && <small>{note}</small>}
      </p>
      {children}
    </div>
  )
}

export function Alert({ tone, title, children, action, icon }: { tone?: 'red' | 'amber'; title: ReactNode; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className={cx('alert', tone && `is-${tone}`)} role={tone === 'red' ? 'alert' : undefined}>
      <Icon name={icon ?? (tone ? 'alert' : 'info')} />
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
      {action}
    </div>
  )
}

/** Shows the page once its data is there, and says what went wrong when it is not. */
export function Ready<T>({ of, children, wait }: { of: { data: T | undefined; error: ApiError | null; reload: () => Promise<void> }; children: (data: T) => ReactNode; wait?: ReactNode }) {
  if (of.data !== undefined) return <>{children(of.data)}</>
  if (of.error)
    return (
      <Empty icon={of.error.status === 403 ? 'lock' : 'cloud'} title={of.error.message}>
        {of.error.status !== 403 && of.error.status !== 404 && <Button onClick={() => void of.reload()} icon="refresh">{t('Try again')}</Button>}
      </Empty>
    )
  return <>{wait ?? <Worm />}</>
}

/**
 * Higher or lower than the period before. `good` says which direction is good news; without it the arrow has no colour. `whole` gives the
 * difference itself, for a number that goes above and below zero: there a percentage says nothing.
 */
export function Delta({ now, before, good, whole }: { now: number | null | undefined; before: number | null | undefined; good?: 'up' | 'down'; whole?: boolean }) {
  if (now == null || before == null || (!before && !whole)) return null
  const change = whole ? now - before : (now - before) / Math.abs(before)
  if (Math.abs(change) < 0.0005) return <span className="delta faint">{whole ? 0 : '0%'}</span>
  const up = change > 0
  const tone = !good ? 'faint' : (good === 'up') === up ? 't-mint' : 't-red'
  return (
    <span className={cx('delta', tone)}>
      <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
        <path d={up ? 'M12 19V6M6.5 11 12 5.5l5.5 5.5' : 'M12 5v13M6.5 13l5.5 5.5 5.5-5.5'} />
      </svg>
      <span className="sr">{up ? t('up') : t('down')} </span>
      {whole ? numShort(Math.abs(change)) : Math.abs(change) >= 10 ? '>1.000%' : percent(Math.abs(change), 1)}
    </span>
  )
}

export type Kpi = { label: string; value: ReactNode; why?: ReactNode; foot?: ReactNode; title?: boolean; onClick?: () => void; pressed?: boolean; tone?: 'red' | 'mint' | 'amber' }
/** The strip of numbers on top of a page, divided by thin lines. */
export function Kpis({ items }: { items: Kpi[] }) {
  return (
    <div className="kpis">
      {items.map((k) => {
        const inside = (
          <>
            <span>
              <span className="clip">{k.label}</span>
              {k.why && <Why label={k.label}>{k.why}</Why>}
            </span>
            <strong className={k.tone ? `t-${k.tone}` : undefined}>{k.value ?? MISSING}</strong>
            {k.foot && <small>{k.foot}</small>}
          </>
        )
        return k.onClick ? (
          <button key={k.label} type="button" className={cx('kpi', k.title && 'kpi-title')} aria-pressed={k.pressed} onClick={k.onClick}>
            {inside}
          </button>
        ) : (
          <div key={k.label} className={cx('kpi', k.title && 'kpi-title')}>
            {inside}
          </div>
        )
      })}
    </div>
  )
}

/** The place of a table. A table that is wider can be pushed sideways: its first column stays, and a soft edge says that there is more. */
export function TableWrap({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const box = useRef<HTMLDivElement>(null)
  const look = () => {
    const el = box.current
    // The size changes once more while the table goes away.
    if (!el) return
    el.toggleAttribute('data-wide', el.scrollWidth > el.clientWidth + 1)
    el.toggleAttribute('data-more', el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
  }
  useEffect(() => {
    const watcher = new ResizeObserver(look)
    watcher.observe(box.current!)
    watcher.observe(box.current!.firstElementChild!)
    return () => watcher.disconnect()
  }, [])
  return (
    <div ref={box} className={cx('table-wrap', className)} style={style} onScroll={look}>
      {children}
    </div>
  )
}

/** The arrow of the column that decides the order. The sign in front of it keeps it on the line of the last word. */
export const Sorted = ({ down }: { down: boolean }) => <>{'\u2060'}<Icon name={down ? 'down' : 'up'} /></>

export type Column<T> = {
  key: string
  label: string
  /** Right-aligned mono numbers. */
  num?: boolean
  why?: ReactNode
  render: (row: T) => ReactNode
  /** Makes the column sortable. null always goes last. */
  sort?: (row: T) => number | string | null | undefined
  total?: ReactNode
  /** The first line of the card on phones. */
  first?: boolean
  width?: number | string
  hidePhone?: boolean
}
export function Table<T>({ rows, columns, id, onOpen, start, empty, caption }: { rows: T[]; columns: Column<T>[]; id: (row: T) => string; onOpen?: (row: T) => void; start?: { key: string; down?: boolean }; empty?: ReactNode; caption: string }) {
  const [sort, setSort] = useState(start ? { key: start.key, down: start.down !== false } : null)
  const sorted = useMemo(() => {
    const column = columns.find((c) => c.key === sort?.key)
    if (!sort || !column?.sort) return rows
    return [...rows].sort((a, b) => {
      const x = column.sort!(a)
      const y = column.sort!(b)
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
      const order = typeof x === 'string' ? x.localeCompare(String(y), 'id') : x - Number(y)
      return sort.down ? -order : order
    })
  }, [rows, columns, sort])
  if (!rows.length && empty) return <>{empty}</>
  return (
    <TableWrap>
      <table className="table is-cards">
        <caption className="sr">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.num ? 'num' : undefined} style={c.width ? { width: c.width } : undefined} aria-sort={sort?.key === c.key ? (sort.down ? 'descending' : 'ascending') : undefined}>
                <span className="th">
                  {c.sort ? (
                    <button type="button" onClick={() => setSort({ key: c.key, down: sort?.key === c.key ? !sort.down : !!c.num })}>
                      {c.label}
                      {sort?.key === c.key && <Sorted down={sort.down} />}
                    </button>
                  ) : (
                    c.label
                  )}
                  {c.why && <Why label={c.label}>{c.why}</Why>}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={id(row)}
              className={onOpen ? 'is-link' : undefined}
              tabIndex={onOpen ? 0 : undefined}
              onClick={onOpen && ((e) => !(e.target as HTMLElement).closest('a,button,input,select,label') && onOpen(row))}
              onKeyDown={onOpen && ((e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(row))}
            >
              {columns.map((c, i) => (
                <td key={c.key} data-label={(c.first ?? i === 0) ? undefined : c.label} data-hide={c.hidePhone || undefined} className={cx(c.num && 'num', (c.first ?? i === 0) && 'is-first')}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {columns.some((c) => c.total !== undefined) && (
          <tfoot>
            <tr>
              {columns.map((c) => (
                <td key={c.key} className={c.num ? 'num' : undefined}>
                  {c.total}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </TableWrap>
  )
}

/** 'just now', '5 minutes ago', 'yesterday, 19:00', '12 Dec, 19:00' */
export function ago(ms: number, now = Date.now()): string {
  const gone = now - ms
  if (gone < MINUTE) return t('just now')
  if (gone < HOUR) return t(Math.floor(gone / MINUTE) === 1 ? '{n} minute ago' : '{n} minutes ago', { n: Math.floor(gone / MINUTE) })
  const day = dayOf(ms)
  if (day === dayOf(now)) return t('today, {time}', { time: clockOf(ms) })
  if (day === dayOf(now - DAY)) return t('yesterday, {time}', { time: clockOf(ms) })
  return `${dayLabel(day, lang(), today())}, ${clockOf(ms)}`
}
/** The name of a person, or the agent and whose connection it used. */
export const nameOf = (by: Stamp | null | undefined) => (!by ? t('Somebody') : by.type === 'agent' && by.userName ? t('{agent} for {person}', { agent: by.name, person: by.userName }) : by.name)

/** The pencil beside a number that somebody typed: no network reported it, or not all of it. `by` is who, when it was one person. */
export function Typed({ by }: { by?: Stamp }) {
  const text = by ? t('typed in by {name}', { name: nameOf(by) }) : t('partly typed in')
  return (
    <span className="typed" title={text}>
      <Icon name="edit" />
      <span className="sr">, {text}</span>
    </span>
  )
}

export function Timeline({ items }: { items: { key: string | number; icon: IconName; title: ReactNode; at?: number; by?: Stamp | null; body?: ReactNode }[] }) {
  return (
    <ol className="timeline">
      {items.map((item) => (
        <li key={item.key}>
          <i>
            <Icon name={item.icon} />
          </i>
          <div>
            <strong>{item.title}</strong>
            <small>
              {item.by && nameOf(item.by)}
              {item.by && item.at ? ' · ' : ''}
              {item.at ? ago(item.at) : ''}
            </small>
            {item.body && <p>{item.body}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function Meter({ value, max, tone, label }: { value: number; max: number; tone?: 'red' | 'amber' | 'mint'; label: string }) {
  const part = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuenow={Math.round(part * 100)} aria-valuemin={0} aria-valuemax={100}>
      <i className={tone ? `is-${tone}` : undefined} style={{ width: `${part * 100}%` }} />
    </div>
  )
}

export const Dot = ({ tone, ring, beat }: Mark & { beat?: boolean }) => <span className={cx('dot', tone && `is-${tone}`, ring && 'is-ring', beat && 'is-beat')} aria-hidden="true" />

export const initials = (name: string) => (name.trim()[0] ?? '?').toUpperCase()
export const Face = ({ by }: { by: Stamp }) => <span className="face">{by.type === 'agent' ? <Icon name="bot" /> : by.type === 'system' ? <Icon name="settings" /> : initials(by.name)}</span>
