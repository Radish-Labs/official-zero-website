import { useState } from 'react'
import { t } from '../../app/i18n.ts'
import { Button, Check, Chip, Select, cx } from '../../ui/controls.tsx'
import { PeriodPicker } from '../../ui/dates.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { Popover, Sheet, usePhone } from '../../ui/overlay.tsx'
import type { Report } from '../../../shared/analytics.ts'
import { NO_CAMPAIGN } from '../../../shared/profit.ts'
import { beforeLabel, colourOf, formatName, nameOf, type Filters } from './bits.tsx'

type Props = { filters: Filters; set: (next: Partial<Filters>) => void; report: Report | undefined }

/** One row above everything that it changes. On phones the period stays outside and the rest is one tap away. */
export function FilterRow({ filters, set, report }: Props) {
  const phone = usePhone()
  const [open, setOpen] = useState(false)
  const count = (filters.accounts.length ? 1 : 0) + (filters.formats.length ? 1 : 0) + (filters.campaign ? 1 : 0)
  const clear = () => set({ accounts: [], formats: [], campaign: '' })
  if (phone)
    return (
      <div className="an-filters is-phone">
        <PeriodPicker value={filters} onChange={({ from, to }) => set({ from, to })} />
        <button type="button" className={cx('icb', count > 0 && 'an-has')} aria-label={count ? t('Filters, {n} chosen', { n: count }) : t('Filters')} onClick={() => setOpen(true)}>
          <Icon name="filter" />
          {count > 0 && <b>{count}</b>}
        </button>
        {open && (
          <Sheet title={t('Filters')} close={() => setOpen(false)} footer={<><Button kind="plain" disabled={!count} onClick={clear}>{t('Clear')}</Button><Button kind="main" onClick={() => setOpen(false)}>{t('Show')}</Button></>}>
            <div className="stack loose">
              <CompareSelect filters={filters} set={set} label />
              <div className="stack tight">
                <span className="an-label">{t('Accounts')}</span>
                <AccountList filters={filters} set={set} report={report} />
              </div>
              <Formats filters={filters} set={set} report={report} />
              <CampaignSelect filters={filters} set={set} report={report} label />
            </div>
          </Sheet>
        )}
      </div>
    )
  return (
    <div className="an-filters">
      <PeriodPicker value={filters} onChange={({ from, to }) => set({ from, to })} />
      <CompareSelect filters={filters} set={set} />
      <AccountPicker filters={filters} set={set} report={report} />
      {!!report?.options.formats.length && (
        <Select small aria-label={t('Format')} value={filters.formats[0] ?? ''} onChange={(value) => set({ formats: value ? [value] : [] })} empty={t('All formats')} options={report.options.formats.map((f) => ({ value: f, label: formatName(f) }))} className={filters.formats.length ? 'an-on' : undefined} />
      )}
      <CampaignSelect filters={filters} set={set} report={report} />
      {count > 0 && <Button kind="plain" small icon="close" onClick={clear}>{t('Clear')}</Button>}
    </div>
  )
}

function CompareSelect({ filters, set, label }: Omit<Props, 'report'> & { label?: boolean }) {
  return (
    <Select
      small={!label}
      label={label ? t('Compared with') : undefined}
      aria-label={t('Compared with')}
      value={filters.compare}
      onChange={(value) => set({ compare: value as Filters['compare'] })}
      options={[
        { value: 'before', label: label ? t('Period before') : t('vs. {period}', { period: beforeLabel({ ...filters, compare: 'before' }) }) },
        { value: 'year', label: t('vs. a year ago') },
        { value: 'none', label: t('No comparison') },
      ]}
    />
  )
}

function CampaignSelect({ filters, set, report, label }: Props & { label?: boolean }) {
  const campaigns = report?.options.campaigns ?? []
  if (!campaigns.length) return null
  return (
    <Select small={!label} label={label ? t('Campaign') : undefined} aria-label={t('Campaign')} value={filters.campaign} onChange={(campaign) => set({ campaign })} empty={t('All campaigns')} options={[...campaigns.map((c) => ({ value: c.id, label: `${c.code} ${c.name}${c.archived ? ` (${t('Archived')})` : ''}` })), { value: NO_CAMPAIGN, label: t('Without a campaign') }]} className={cx('an-campaign', filters.campaign && 'an-on')} />
  )
}

function Formats({ filters, set, report }: Props) {
  if (!report?.options.formats.length) return null
  return (
    <div className="stack tight">
      <span className="an-label">{t('Format')}</span>
      <div className="chips">
        {report.options.formats.map((f) => (
          <Chip key={f} pressed={filters.formats.includes(f)} onClick={() => set({ formats: filters.formats.includes(f) ? filters.formats.filter((x) => x !== f) : [...filters.formats, f] })}>
            {formatName(f)}
          </Chip>
        ))}
      </div>
    </div>
  )
}

function AccountPicker({ filters, set, report }: Props) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const all = report?.accounts.filter((a) => !a.archived || filters.accounts.includes(a.id)) ?? []
  const chosen = all.filter((a) => filters.accounts.includes(a.id))
  if (!all.length) return null
  return (
    <>
      <button type="button" className={cx('range', chosen.length > 0 && 'an-on')} aria-haspopup="dialog" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        {chosen.length ? chosen.map((a) => <PlatformIcon key={a.id} platform={a.platform} />) : null}
        <span>{!chosen.length ? t('All accounts') : chosen.length === 1 ? nameOf(chosen[0]) : t('{n} accounts', { n: chosen.length })}</span>
        <Icon name="down" />
      </button>
      {anchor && (
        <Popover anchor={anchor} close={() => setAnchor(null)} label={t('Accounts')}>
          <AccountList filters={filters} set={set} report={report} />
        </Popover>
      )}
    </>
  )
}
function AccountList({ filters, set, report }: Props) {
  const all = report?.accounts.filter((a) => !a.archived || filters.accounts.includes(a.id)) ?? []
  const toggle = (id: string) => {
    const now = filters.accounts.length ? filters.accounts : []
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id]
    set({ accounts: next.length === all.length ? [] : next })
  }
  return (
    <div className="an-accounts">
      {all.map((a) => (
        <Check key={a.id} checked={filters.accounts.includes(a.id)} onChange={() => toggle(a.id)}>
          <span className="an-account">
            <PlatformIcon platform={a.platform} named />
            <span className="clip">{a.handle}</span>
            <i className="an-dot" style={{ background: colourOf(a) }} />
          </span>
        </Check>
      ))}
      <Button kind="plain" small disabled={!filters.accounts.length} onClick={() => set({ accounts: [] })}>
        {t('All accounts')}
      </Button>
    </div>
  )
}
