import { useMemo, useState } from 'react'
import { t, tn } from '../../app/i18n.ts'
import { useApi } from '../../app/api.ts'
import { navigate, useQuery } from '../../app/router.tsx'
import { Page, Tool } from '../../app/shell.tsx'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { Button, Search, Segmented } from '../../ui/controls.tsx'
import { Alert, Empty, Kpis, Meter, Ready, Table, type Column } from '../../ui/data.tsx'
import { PeriodPicker, today } from '../../ui/dates.tsx'
import { idrShort, num, times } from '../../../shared/money.ts'
import { addDays, isDay } from '../../../shared/time.ts'
import { phaseOf, type CampaignCard, type CampaignPageData, type Phase } from '../../../shared/campaigns.ts'
import { ratio, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { About } from './about.tsx'
import { Builder } from './builder.tsx'
import { Missing, State, Value, dates, reason, roasTone, useWrite } from './words.tsx'

type Show = 'now' | 'plan' | 'done' | 'all'
const SHOWS: Record<Show, Phase[]> = { now: ['running', 'over', 'paused'], plan: ['planned', 'draft'], done: ['ended'], all: ['running', 'over', 'paused', 'planned', 'draft', 'ended'] }
type Answer = { items: CampaignCard[]; archived: number; span: { from: string; to: string }; fresh: CampaignPageData['fresh'] }

/** Adds what is known. Unknown stays unknown when nobody reported it for any campaign. */
function total(items: CampaignCard[]): Values {
  const sum: Values = {}
  for (const { values = {} } of items) for (const key of ['visits', 'orders', 'net_sales', 'ad_spend', 'contribution'] as const) if (values[key] != null) sum[key] = (sum[key] ?? 0) + values[key]!
  // Sales of a campaign whose ad spend nobody knows would make the ads of the others look better than they are.
  const paid: Values = { net_sales: 0, ad_spend: 0 }
  for (const { values = {} } of items) if (values.ad_spend != null && values.net_sales != null) (paid.net_sales! += values.net_sales, paid.ad_spend! += values.ad_spend)
  return { ...sum, roas: ratio('roas', paid) }
}

export function Budget({ of: c, fresh }: { of: CampaignCard; fresh?: CampaignPageData['fresh'] }) {
  if (c.budget == null) return <span className="faint">{t('No budget')}</span>
  const over = c.spent != null && c.spent > c.budget
  return (
    <div className="cp-budget">
      <span>
        <b className={over ? 'mono t-red' : 'mono'}>{c.spent == null ? <Missing why={reason('ad_spend', { links: c.links, fresh })} /> : idrShort(c.spent)}</b>
        <small>{t('of {amount}', { amount: idrShort(c.budget) })}</small>
      </span>
      <Meter value={c.spent ?? 0} max={c.budget} tone={over ? 'red' : c.spent != null && c.spent >= c.budget * 0.9 ? 'amber' : undefined} label={t('Budget used')} />
    </div>
  )
}

export function List() {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const write = useWrite()
  const [query, setQuery] = useQuery()
  const [about, setAbout] = useState(false)
  const from = query.get('from')
  const to = query.get('to')
  const period = isDay(from) && isDay(to) ? { from, to } : { from: addDays(today(), -89), to: today() }
  const old = query.get('archived') === '1'
  const q = query.get('q') ?? ''
  const all = useApi<Answer>(at(`/campaigns?from=${period.from}&to=${period.to}${old ? '&archived=1' : ''}`), { keep: true })
  const now = today()
  const items = all.data?.items ?? []
  const count = (show: Show) => items.filter((c) => SHOWS[show].includes(phaseOf(c, now))).length
  const wanted = query.get('show') as Show | null
  const words = q.trim().toLowerCase()
  // The first view shows what runs now. Without anything running, it shows everything instead of an empty page. A search looks everywhere.
  const show: Show = words ? 'all' : wanted && wanted in SHOWS ? wanted : count('now') ? 'now' : 'all'
  const rows = useMemo(
    () => items.filter((c) => (old || SHOWS[show].includes(phaseOf(c, now))) && (!words || `${c.name} ${c.code}`.toLowerCase().includes(words))),
    [items, show, words, now, old],
  )
  const sums = total(rows)
  const profit = can('profit')

  const known = (key: MetricKey, format: (value: number) => string, c: CampaignCard) => (
    <Value of={c.values?.[key]} format={format} why={phaseOf(c, now) === 'draft' || phaseOf(c, now) === 'planned' ? t('This campaign has not started yet.') : reason(key, { links: c.links, fresh: all.data?.fresh, spend: c.values?.ad_spend })} />
  )
  const number = (key: MetricKey, label: string, format: (value: number) => string, more: Partial<Column<CampaignCard>> = {}): Column<CampaignCard> => ({
    key,
    label,
    num: true,
    sort: (c) => c.values?.[key],
    render: (c) => known(key, format, c),
    ...more,
  })
  const columns: Column<CampaignCard>[] = [
    {
      key: 'name',
      label: t('Campaign'),
      first: true,
      sort: (c) => c.name,
      render: (c) => (
        <>
          <strong className="cp-name">{c.name}</strong>
          <small>{c.code} · {dates(c)}</small>
        </>
      ),
    },
    { key: 'state', label: t('Status'), sort: (c) => SHOWS.all.indexOf(phaseOf(c, now)), render: (c) => <State of={c} /> },
    { key: 'budget', label: t('Budget used'), width: 170, sort: (c) => (c.spent != null && c.budget ? c.spent / c.budget : null), render: (c) => <Budget of={c} fresh={all.data?.fresh} /> },
    number('visits', t('Visits'), num),
    number('orders', t('Paid orders'), num),
    number('net_sales', t('Net sales'), idrShort),
    number('ad_spend', t('Ad spend'), idrShort),
    number('roas', t('ROAS'), times, {
      render: (c) => {
        const tone = roasTone(c.values, c.targetRoas)
        const value = known('roas', times, c)
        return tone ? (
          <span className={`t-${tone}`} title={tone === 'red' ? t('Loses money') : t('Below its goal')}>
            {value}
            <span className="sr">, {tone === 'red' ? t('Loses money') : t('Below its goal')}</span>
          </span>
        ) : value
      },
    }),
    ...(profit ? [number('contribution', t('Contribution'), idrShort)] : []),
  ]
  const context = { links: rows.reduce((n, c) => n + c.links, 0), fresh: all.data?.fresh, spend: sums.ad_spend }

  return (
    <Page
      title={t('Campaigns')}
      note={t('What runs, what it costs and what it brings')}
      stats={[{ label: t('Running'), value: count('now') }]}
      actions={
        <>
          <Tool icon="info" label={t('About these numbers')} only onClick={() => setAbout(true)} />
          {write && <Tool icon="plus" label={t('New campaign')} main onClick={() => setQuery({ new: '1' }, { push: true })} />}
        </>
      }
    >
      <Ready of={all}>
        {(data) =>
          !data.items.length && !old && !data.archived ? (
            <Empty icon="campaigns" title={t('No campaign yet')} note={t('A campaign gives you one link for each place where you share it, so you can see which place brings orders.')}>
              {write && <Button kind="main" icon="plus" onClick={() => setQuery({ new: '1' }, { push: true })}>{t('New campaign')}</Button>}
            </Empty>
          ) : (
            <div className="stack">
              <div className="filters cp-filters">
                {old ? (
                  <Button small icon="back" onClick={() => setQuery({ archived: null })}>{t('Back to all campaigns')}</Button>
                ) : (
                  <Segmented
                    label={t('Which campaigns')}
                    value={show}
                    onChange={(next) => setQuery({ show: next, q: null })}
                    options={[
                      { value: 'now', label: t('Now'), count: count('now') },
                      { value: 'plan', label: t('Later'), count: count('plan') },
                      { value: 'done', label: t('Ended'), count: count('done') },
                      { value: 'all', label: t('All') },
                    ]}
                  />
                )}
                <Search value={q} onChange={(text) => setQuery({ q: text })} placeholder={t('Find a campaign')} small className="cp-search" />
                <span className="push cp-period">
                  <PeriodPicker value={period} onChange={(next) => setQuery({ from: next.from, to: next.to })} />
                </span>
              </div>
              {data.fresh.state === 'never' && data.items.length > 0 && (
                <Alert title={t('Executive is not connected yet')} action={can('manage') ? <Button small to={go('/connections')}>{t('Connections')}</Button> : undefined}>
                  {t('Links and visits already work. Paid orders, sales and costs appear here as soon as it is connected.')}
                </Alert>
              )}
              {data.fresh.state === 'failed' && <Alert tone="amber" title={t('The latest numbers of Executive could not be read')}>{data.fresh.note ? t(data.fresh.note) : t('You see the last ones that arrived.')}</Alert>}
              {rows.length > 1 && (
                <Kpis
                  items={[
                    { label: t('Visits from links'), value: <Value of={sums.visits} why={reason('visits', context)} /> },
                    { label: t('Paid orders'), value: <Value of={sums.orders} why={reason('orders', context)} />, why: t('Paid website orders that came from a link of these campaigns, confirmed by Executive.') },
                    { label: t('Net sales'), value: <Value of={sums.net_sales} format={idrShort} why={reason('net_sales', context)} /> },
                    { label: t('Ad spend'), value: <Value of={sums.ad_spend} format={idrShort} why={reason('ad_spend', context)} /> },
                    { label: t('ROAS'), value: <Value of={sums.roas} format={times} why={reason('roas', context)} />, why: t('Net sales divided by ad spend. 3× means Rp3 of confirmed sales for each rupiah of ads.') },
                  ]}
                />
              )}
              <div className={all.loading && data.span.from !== period.from ? 'is-old' : undefined}>
                <Table
                  caption={t('Campaigns')}
                  rows={rows}
                  columns={columns}
                  id={(c) => c.id}
                  onOpen={(c) => navigate(go(`/campaigns/${c.id}`))}
                  empty={
                    <Empty small icon={words ? 'search' : 'campaigns'} title={words ? t('Nothing found for “{text}”', { text: q.trim() }) : old ? t('Nothing is archived') : show === 'plan' ? t('Nothing is planned') : show === 'done' ? t('No campaign has ended yet') : t('Nothing runs right now')}>
                      {words ? <Button small onClick={() => setQuery({ q: null })}>{t('Clear search')}</Button> : write && !old ? <Button small icon="plus" onClick={() => setQuery({ new: '1' }, { push: true })}>{t('New campaign')}</Button> : null}
                    </Empty>
                  }
                />
              </div>
              {!old && data.archived > 0 && (
                <Button kind="plain" small className="cp-start" onClick={() => setQuery({ archived: '1', show: null })}>{tn(data.archived, 'Show 1 archived campaign', 'Show {n} archived campaigns')}</Button>
              )}
            </div>
          )
        }
      </Ready>
      {write && query.get('new') === '1' && <Builder close={() => setQuery({ new: null })} />}
      {about && <About close={() => setAbout(false)} />}
    </Page>
  )
}
