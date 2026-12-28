import { useState, type CSSProperties } from 'react'
import { refresh, send, useAction } from '../../app/api.ts'
import { useAt, useCan } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, Check, cx } from '../../ui/controls.tsx'
import { Typed } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { toastError } from '../../ui/toast.tsx'
import { DEFAULT_STRIP, GROUPS, STRIP_MAX, isProfitKey, type Report } from '../../../shared/analytics.ts'
import { Behind, Change, Info, Ring, shortName, signed, whyNone, wordOf, type Filters } from './bits.tsx'

/** The numbers on top. A press on one shows it in the chart below. */
export function Strip({ report, filters, chosen, onChoose, old }: { report: Report; filters: Filters; chosen: string; onChoose: (key: string) => void; old?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className={cx('an-strip', old && 'is-old')} style={{ '--n': report.strip.length } as CSSProperties} role="group" aria-label={t('The most important numbers')}>
        {report.strip.map((key) => (
          <Tile key={key} id={key} report={report} filters={filters} pressed={key === chosen} onChoose={() => onChoose(key)} />
        ))}
        <button type="button" className="an-choose" onClick={() => setOpen(true)} title={t('Choose numbers')}>
          <Icon name="edit" />
          <span>{t('Choose numbers')}</span>
        </button>
      </div>
      {open && <Chooser report={report} close={() => setOpen(false)} />}
    </>
  )
}

function Tile({ id, report, filters, pressed, onChoose }: { id: string; report: Report; filters: Filters; pressed: boolean; onChoose: () => void }) {
  const [info, setInfo] = useState<HTMLElement | null>(null)
  const word = wordOf(id, report.custom)
  const cell = report.totals[id]
  const best = cell?.best && report.accounts.find((a) => a.id === cell.best!.account)
  const part = cell?.of ? cell.days / cell.of : 1
  const apart = cell?.value == null ? whyNone(id, filters, report) : null
  const long = word.unit === 'idr' && Math.abs(cell?.value ?? 0) >= 1e7
  return (
    <div className={cx('an-tile', pressed && 'is-on')}>
      <button type="button" className="an-tile-hit" aria-pressed={pressed} aria-label={t('Show {name} in the chart', { name: word.label })} onClick={onChoose} />
      <span className="an-tile-label">
        <span className="clip">{word.label}</span>
        <Info label={word.label} open={info} setOpen={setInfo}>
          <Behind word={word} cell={cell} report={report} apart={apart?.long} />
        </Info>
      </span>
      <strong className={cell?.value == null ? 'faint' : undefined}>
        {cell?.how === 'best' && cell.value != null && <i title={t('At least')}>≥</i>}
        {signed(id, cell?.value, word.unit, long)}
        {cell?.typed && <Typed />}
      </strong>
      <small>
        {cell && <Change cell={cell} word={word} />}
        {best ? <span className="clip">{shortName(best, report.accounts)}</span> : null}
        {cell?.value == null && <span className="clip">{apart?.short ?? t('not reported')}</span>}
        {cell?.value != null && !best && part < 0.995 && (
          <span className="an-part" title={t('{n} of {of} days are known', { n: cell.days, of: cell.of })}>
            <Ring part={part} />
            {Math.min(99, Math.round(part * 100))}%
          </span>
        )}
      </small>
    </div>
  )
}

function Chooser({ report, close }: { report: Report; close: () => void }) {
  const at = useAt()
  const can = useCan()
  const [keys, setKeys] = useState(report.strip)
  const [save, busy] = useAction(async () => {
    await send('PUT', at('/analytics/strip'), { keys })
    refresh(at('/analytics'))
    close()
  }, toastError)
  const flip = (key: string) => setKeys((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]))
  const full = keys.length >= STRIP_MAX
  const own = report.custom.filter((m) => !m.archived)
  const row = (key: string, label: string) => (
    <Check key={key} checked={keys.includes(key)} disabled={full && !keys.includes(key)} onChange={() => flip(key)}>
      {label}
    </Check>
  )
  return (
    <Dialog
      size="wide"
      className="an-tall"
      title={t('Choose numbers')}
      note={t('{n} of {max} chosen. Only you see this choice.', { n: keys.length, max: STRIP_MAX })}
      close={close}
      footer={
        <>
          <Button kind="plain" onClick={() => setKeys(DEFAULT_STRIP)}>{t('Usual choice')}</Button>
          <Button kind="main" busy={busy} disabled={!keys.length} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      <div className="an-choice">
        {GROUPS.map((g) => (
          <fieldset key={g.id}>
            <legend>{t(g.label)}</legend>
            {g.keys.filter((k) => !isProfitKey(k) || can('profit')).map((k) => row(k, wordOf(k).label))}
          </fieldset>
        ))}
        {!!own.length && (
          <fieldset>
            <legend>{t('Own formulas')}</legend>
            {own.map((m) => row(m.id, m.name))}
          </fieldset>
        )}
      </div>
    </Dialog>
  )
}
