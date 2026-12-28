import { useState, type ReactNode } from 'react'
import { IconButton, cx } from '../ui/controls.tsx'
import { Why } from '../ui/overlay.tsx'
import { t } from '../app/i18n.ts'

export type Mark = { label: string; color: string; shape?: 'line' | 'dash' | 'box' }
export const Legend = ({ items }: { items: Mark[] }) => (
  <ul className="legend">
    {items.map((item) => (
      <li key={item.label}>
        <i className={`is-${item.shape ?? 'box'}`} style={{ color: item.color }} />
        {item.label}
      </li>
    ))}
  </ul>
)

/**
 * The card around every chart: what it shows, in words, and the same numbers as a table for people who prefer that or cannot see
 * the picture.
 */
export function Figure({ title, note, why, legend, actions, table, old, children, className }: { title: string; note?: ReactNode; why?: ReactNode; legend?: Mark[]; actions?: ReactNode; table?: ReactNode; old?: boolean; children: ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false)
  return (
    <section className={cx('card figure', className)} aria-label={title}>
      <header className="card-head">
        <div className="grow">
          <h2>
            {title} {why && <Why label={title}>{why}</Why>}
          </h2>
          {note && <p>{note}</p>}
        </div>
        {actions}
        {table && <IconButton icon={asTable ? 'analytics' : 'list'} label={asTable ? t('Show as chart') : t('Show as table')} small bare onClick={() => setAsTable(!asTable)} />}
      </header>
      <div className={old ? 'is-old' : undefined}>
        {asTable && table ? (
          table
        ) : (
          <>
            {legend && legend.length > 1 && <Legend items={legend} />}
            {children}
          </>
        )}
      </div>
    </section>
  )
}
