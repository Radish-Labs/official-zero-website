import { useEffect, useState } from 'react'
import { useApi } from '../../app/api.ts'
import { navigate } from '../../app/router.tsx'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { Page, Tool } from '../../app/shell.tsx'
import type { PlaceProps } from '../../app/app.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { Button, cx } from '../../ui/controls.tsx'
import { Alert, Empty, Ready, ago } from '../../ui/data.tsx'
import { Menu, MoreMenu, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import type { Report } from '../../../shared/analytics.ts'
import { askText, saveFrom, useFilters } from './bits.tsx'
import { FilterRow } from './filters.tsx'
import { Strip } from './strip.tsx'
import { Trend } from './trend.tsx'
import { SiteFunnel, WhatWorks } from './works.tsx'
import { Content } from './content.tsx'
import { Lives, SideBySide } from './side.tsx'
import { OwnNumbers } from './own.tsx'
import { ImportDialog, SourcesSheet, TypeDialog } from './numbers.tsx'
import { PostPage } from './post.tsx'
import { Definitions } from './words.tsx'
import './analytics.css'

export default function Place({ rest }: PlaceProps) {
  if (rest[0] === 'post' && rest[1]) return <PostPage key={rest[1]} id={rest[1]} />
  if (rest[0] === 'definitions') return <Definitions />
  return <Results />
}

function Results() {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const phone = usePhone()
  const { filters, set, query, change } = useFilters()
  const report = useApi<Report>(at(`/analytics${askText(filters)}`), { keep: true })
  const [works, setWorks] = useState('views')
  /** The account that somebody wants to import for, or 'ads'. */
  const [target, setTarget] = useState<string | undefined>()
  const [exporting, setExporting] = useState<HTMLElement | null>(null)
  const panel = query.get('panel')
  const open = (next: string | null, target?: string) => (setTarget(target), change({ panel: next }))
  // The chart starts with views, or with the first number that has something to show.
  const known = report.data?.strip.filter((k) => report.data!.totals[k]?.value != null) ?? []
  const metric = query.get('metric') || (known.includes('views') ? 'views' : known[0]) || 'views'
  const exportAs = (what: string) => saveFrom(at(`/analytics/export${askText(filters, { what, lang: lang() })}`))
  const exports: MenuItem[] = [
    { heading: t('Export for Excel') },
    { label: t('Summary'), note: t('What is on this page, with definitions'), icon: 'download', onClick: () => exportAs('overview') },
    { label: t('Every day'), note: t('One row for each account and day'), icon: 'download', onClick: () => exportAs('days') },
    { label: t('Posts'), note: t('One row for each post'), icon: 'download', onClick: () => exportAs('posts') },
    { label: t('Live streams'), note: t('One row for each live'), icon: 'download', onClick: () => exportAs('lives') },
  ]
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target as HTMLElement).closest('input,textarea,select')) document.querySelector<HTMLElement>('.an-filters .range')?.focus()
    }
    addEventListener('keydown', listen)
    return () => removeEventListener('keydown', listen)
  }, [])
  const data = report.data
  const empty = data?.empty
  const running = data?.options.campaigns.filter((c) => !c.archived)
  return (
    <Page
      title={t('Analytics')}
      note={data && !empty ? [data.readAt ? t('Last read {when}', { when: ago(data.readAt) }) : t('Never read'), tn(data.posts, '{n} post went live', '{n} posts went live')].join(' · ') : undefined}
      actions={
        <>
          {!empty && data && (
            <button type="button" className={cx('so-tool', phone && 'is-icon')} aria-haspopup="menu" aria-label={t('Export')} title={t('Export')} onClick={(e) => setExporting(e.currentTarget)}>
              <Icon name="download" />
              {!phone && <span>{t('Export')}</span>}
            </button>
          )}
          {can('create') && <Tool main icon="plus" label={t('Add numbers')} onClick={() => open('sources')} />}
          <MoreMenu
            label={t('More')}
            items={[
              { label: t('What the numbers mean'), icon: 'info', onClick: () => navigate(go('/analytics/definitions')) },
              { label: t('Where the numbers come from'), icon: 'plug', onClick: () => open('sources') },
            ]}
          />
        </>
      }
    >
      {exporting && <Menu anchor={exporting} close={() => setExporting(null)} items={exports} label={t('Export')} />}
      <Ready of={report}>
        {(r) =>
          r.empty === 'accounts' ? (
            <Empty icon="analytics" title={t('No accounts yet')} note={t('Results belong to an account. Add the accounts of this brand first, then connect them or import a file.')}>
              {can('manage') && <Button kind="main" to={go('/connections')}>{t('Add accounts')}</Button>}
            </Empty>
          ) : r.empty === 'numbers' ? (
            <Empty icon="analytics" title={t('No numbers yet')} note={t('Connect an account and its numbers arrive by themselves every few hours. Or import a file that you exported from the network.')}>
              {can('manage') && <Button kind="main" to={go('/connections')}>{t('Connect accounts')}</Button>}
              {can('create') && <Button icon="upload" onClick={() => open('import')}>{t('Import a file')}</Button>}
            </Empty>
          ) : (
            <div className={cx('stack loose an-page', report.loading && 'is-loading')}>
              <FilterRow filters={filters} set={set} report={r} />
              {!r.accounts.some((a) => a.newest) && <Start onImport={() => open('import')} />}
              <div className="stack">
                <Strip report={r} filters={filters} chosen={metric} onChoose={(key) => change({ metric: key })} />
                <Notes report={r} openSources={() => open('sources')} />
              </div>
              <Trend report={r} filters={filters} metric={metric} onMetric={(key) => change({ metric: key })} split={query.get('lines') === 'each'} onSplit={(on) => change({ lines: on ? 'each' : null })} />
              <Content filters={filters} sort={query.get('sort') ?? 'views'} order={query.get('order') === 'up' ? 'up' : 'down'} onSort={(sort, order) => change({ sort: sort === 'views' ? null : sort, order: order === 'up' ? 'up' : null })} />
              <div className="split is-main">
                <WhatWorks filters={filters} metric={works} onMetric={setWorks} />
                <SiteFunnel report={r} filters={filters} />
              </div>
              <SideBySide report={r} filters={filters} set={set} openSources={() => open('sources')} />
              <Lives filters={filters} />
              <OwnNumbers report={r} filters={filters} onShow={(key) => (change({ metric: key }), document.querySelector('.an-trend')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))} />
            </div>
          )
        }
      </Ready>
      {data && panel === 'import' && can('create') && <ImportDialog accounts={data.accounts} campaigns={running} account={target === 'ads' ? undefined : target} ads={target === 'ads'} onType={() => open('type')} close={() => open(null)} />}
      {data && panel === 'type' && can('create') && <TypeDialog accounts={data.accounts} campaigns={running} close={() => open(null)} />}
      {data && panel === 'sources' && <SourcesSheet report={data} close={() => open(null)} onImport={(target) => open('import', target)} onType={() => open('type')} />}
    </Page>
  )
}

/** The website and the orders are already counted, but no account has told us anything yet. */
function Start({ onImport }: { onImport: () => void }) {
  const go = useGo()
  const can = useCan()
  return (
    <section className="card an-start">
      <div>
        <h2>{t('Your accounts have no numbers yet')}</h2>
        <p>{t('Connect an account and its numbers arrive by themselves every few hours. Or import a file that you exported from the network.')}</p>
      </div>
      <div>
        {can('manage') && <Button to={go('/connections')}>{t('Connect accounts')}</Button>}
        {can('create') && <Button icon="upload" onClick={onImport}>{t('Import a file')}</Button>}
      </div>
    </section>
  )
}

/** What to know before reading the numbers. The one that matters shows; the rest is one tap away. */
function Notes({ report, openSources }: { report: Report; openSources: () => void }) {
  const [all, setAll] = useState(false)
  const loud = report.notes.filter((n) => n.level === 'amber')
  const quiet = [...report.notes.filter((n) => n.level !== 'amber'), ...report.money.notes]
  const shown = all ? quiet : quiet.slice(0, 1)
  if (!loud.length && !quiet.length) return null
  return (
    <div className="stack tight">
      {loud.map((n) => (
        <Alert key={n.text} tone="amber" title={t(n.text, n.vars)} action={n.sources && <Button small onClick={openSources}>{t('See why')}</Button>} />
      ))}
      <div className="an-notes">
        {shown.map((n) => (
          <p key={n.text}>
            {t(n.text, n.vars)} {'sources' in n && n.sources && <button type="button" className="tap" onClick={openSources}>{t('See which ones')}</button>}
          </p>
        ))}
        {quiet.length > 1 && (
          <button type="button" className="tap" onClick={() => setAll(!all)}>
            {all ? t('Show less') : tn(quiet.length - 1, '{n} more note', '{n} more notes')}
          </button>
        )}
      </div>
    </div>
  )
}
