import { useState } from 'react'
import { useApi } from '../../app/api.ts'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, Segmented, cx } from '../../ui/controls.tsx'
import { Empty, Ready, Table, Typed, ago, type Column } from '../../ui/data.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { MoreMenu } from '../../ui/overlay.tsx'
import { navigate } from '../../app/router.tsx'
import { METRICS, type MetricKey } from '../../../shared/metrics.ts'
import { type Cell, type LiveRow, type Report, type ReportAccount } from '../../../shared/analytics.ts'
import { MISSING } from '../../../shared/money.ts'
import { NO_CAMPAIGN } from '../../../shared/profit.ts'
import { dayOf } from '../../../shared/time.ts'
import { Change, askText, campaignName, colourOf, formatName, num, plainDay, platformName, say, signed, wordOf, type Filters } from './bits.tsx'

type Answer = { by: string; rows: { key: string; label: string; posts?: number; archived?: true; values: Record<string, { value: number | null; change?: number | null; about?: string; typed?: string[] }> }[] }
type View = 'accounts' | 'campaigns' | 'formats'

const ACCOUNT_COLUMNS: MetricKey[] = ['views', 'reach', 'interactions', 'engagement', 'followers', 'growth']

/** The same numbers side by side: by account, by campaign or by format. A press goes one level deeper. */
export function SideBySide({ report, filters, set, openSources }: { report: Report; filters: Filters; set: (next: Partial<Filters>) => void; openSources: () => void }) {
  const [view, setView] = useState<View>('accounts')
  const options: { value: View; label: string }[] = [
    { value: 'accounts', label: t('Accounts') },
    ...(report.options.campaigns.length ? [{ value: 'campaigns' as const, label: t('Campaigns') }] : []),
    ...(report.options.formats.length > 1 ? [{ value: 'formats' as const, label: t('Formats') }] : []),
  ]
  return (
    <section className="card" aria-label={t('Side by side')}>
      <header className="card-head an-side-head">
        <h2 className="grow">{t('Side by side')}</h2>
        {options.length > 1 && <Segmented value={view} onChange={setView} options={options} label={t('Side by side')} />}
      </header>
      {view === 'accounts' ? <Accounts report={report} set={set} openSources={openSources} /> : <Split view={view} filters={filters} set={set} />}
    </section>
  )
}

function Accounts({ report, set, openSources }: { report: Report; set: (next: Partial<Filters>) => void; openSources: () => void }) {
  // Only the accounts that the filters leave over: a row of dashes and “0 posts” would say something about an account that nobody asked for.
  const shown = report.accounts.filter((a) => a.posts !== null && (a.known > 0 || !a.archived))
  const cell = (a: ReportAccount, key: MetricKey) => {
    const c = a.cells[key]
    if (!c || c.value == null) return <span className="faint" title={t('Not reported by {names}.', { names: platformName(a.platform) })}>{MISSING}</span>
    return (
      <>
        <span>
          {c.how === 'best' && <span className="faint">≥ </span>}
          {signed(key, c.value, METRICS[key].unit)}
          {c.typed && <Typed />}
        </span>
        {key !== 'growth' && key !== 'followers' && c.fair ? <Small cell={c} id={key} /> : null}
      </>
    )
  }
  const columns: Column<ReportAccount>[] = [
    {
      key: 'account',
      label: t('Account'),
      first: true,
      sort: (a) => a.place,
      render: (a) => (
        <span className="an-account">
          <i className="an-dot" style={{ background: colourOf(a) }} />
          <PlatformIcon platform={a.platform} named />
          <strong className="clip" title={platformName(a.platform)}>{a.handle}</strong>
        </span>
      ),
    },
    { key: 'posts', label: t('Posts'), num: true, render: (a) => num(a.posts), sort: (a) => a.posts },
    ...ACCOUNT_COLUMNS.map((key): Column<ReportAccount> => ({ key, label: t(METRICS[key].label), num: true, why: t(METRICS[key].about), sort: (a) => a.cells[key]?.value, render: (a) => cell(a, key), hidePhone: key === 'engagement' })),
    {
      key: 'days',
      label: t('Days'),
      why: t('Days of the period with numbers. A press shows where they come from.'),
      num: true,
      sort: (a) => a.known,
      render: (a) => (
        <button type="button" className={cx('an-days tap', a.known < a.of && 't-amber')} onClick={openSources} title={a.readAt ? t('Last read {when}', { when: ago(a.readAt) }) : t('Never read')}>
          {a.known ? t('{n} of {of}', { n: a.known, of: a.of }) : t('none')}
        </button>
      ),
    },
  ]
  return <Table rows={shown} columns={columns} id={(a) => a.id} caption={t('Accounts')} onOpen={(a) => set({ accounts: [a.id] })} />
}
const Small = ({ cell, id }: { cell: Cell; id: string }) => <small className="an-change"><Change cell={cell} word={wordOf(id)} /></small>

function Split({ view, filters, set }: { view: 'campaigns' | 'formats'; filters: Filters; set: (next: Partial<Filters>) => void }) {
  const at = useAt()
  const can = useCan()
  const go = useGo()
  const by = view === 'campaigns' ? 'campaign' : 'format'
  const keysOf = (what: string): MetricKey[] => (what === 'campaign' ? ['views', 'interactions', 'visits', 'orders', 'net_sales', 'ad_spend', 'cost_per_order', ...(can('profit') ? (['contribution'] as MetricKey[]) : [])] : ['views', 'reach', 'interactions', 'engagement', 'shares', 'saves'])
  const table = useApi<Answer>(at(`/analytics/table${askText(filters, { by, measures: keysOf(by).join(',') })}`), { keep: true })
  // The old table stays until the new one is there, with the columns and the names that belong to its rows.
  const shown = table.data?.by ?? by
  const campaigns = shown === 'campaign'
  const columns: Column<Answer['rows'][number]>[] = [
    { key: 'name', label: campaigns ? t('Campaign') : t('Format'), first: true, render: (r) => <span className="an-account"><strong>{campaigns ? campaignName(r.key, r.label) : formatName(r.key)}</strong>{r.archived && <small>{t('Archived')}</small>}</span>, sort: (r) => r.label },
    { key: 'posts', label: t('Posts'), num: true, render: (r) => (r.posts == null ? MISSING : num(r.posts)), sort: (r) => r.posts },
    ...keysOf(shown).map((key): Column<Answer['rows'][number]> => ({
      key,
      label: t(METRICS[key].label),
      num: true,
      why: t(METRICS[key].about),
      sort: (r) => r.values[key]?.value,
      render: (r) => (r.values[key]?.value == null ? <span className="faint" title={t(r.values[key]?.about ?? 'Not reported')}>{MISSING}</span> : <>{say(r.values[key].value, METRICS[key].unit)}{r.values[key].typed && <Typed />}</>),
    })),
    ...(campaigns ? [{ key: 'open', label: '', render: (r: Answer['rows'][number]) => r.key !== NO_CAMPAIGN && <MoreMenu small bare label={t('More for {name}', { name: r.label })} items={[{ label: t('Only this campaign'), icon: 'filter', onClick: () => set({ campaign: r.key }) }, { label: t('Open campaign'), icon: 'campaigns', to: go(`/campaigns/${r.key}`) }]} />, width: 44, hidePhone: true }] : []),
  ]
  return (
    <Ready of={table}>
      {(data) =>
        data.rows.length ? (
          <Table key={shown} rows={data.rows} columns={columns} id={(r) => r.key} caption={t('Side by side')} start={{ key: 'views' }} onOpen={(r) => set(campaigns ? { campaign: r.key } : { formats: [r.key] })} />
        ) : (
          <Empty small icon="campaigns" title={t('Nothing in this period')} />
        )
      }
    </Ready>
  )
}

/** Live results from the platforms, with visits and paid orders through the link of the live where we have them. */
export function Lives({ filters }: { filters: Filters }) {
  const at = useAt()
  const go = useGo()
  const lives = useApi<{ rows: LiveRow[] } | LiveRow[]>(at(`/analytics/lives${askText(filters)}`), { keep: true })
  const rows = Array.isArray(lives.data) ? lives.data : lives.data?.rows
  if (!rows?.length) return null
  // A column in which no live has a number only takes room.
  const known = (key: MetricKey) => rows.some((r) => r.values[key] != null)
  const number = (row: LiveRow, key: MetricKey) => (row.values[key] == null ? <span className="faint" title={t('Not reported')}>{MISSING}</span> : <>{say(row.values[key], METRICS[key].unit)}{row.typed[key] && <Typed by={row.typed[key]} />}</>)
  const metric = (key: MetricKey): Column<LiveRow> => ({ key, label: t(METRICS[key].label), num: true, why: t(METRICS[key].about), sort: (r) => r.values[key], render: (r) => number(r, key) })
  const byLink = [t('Through the link of this live: on its day and the six days after it, or until the next live with the same link.'), ...(rows.some((r) => r.shared) ? [t('≤ means that the link is also used elsewhere, so at most this many came from the live.')] : [])].join(' ')
  const through = (row: LiveRow, n: number | null, say = num(n)) => (n == null ? MISSING : row.shared && n ? <span title={t('This link is also used elsewhere, so at most this many came from the live.')}>≤ {say}</span> : say)
  const columns: Column<LiveRow>[] = [
    {
      key: 'live',
      label: t('Live stream'),
      first: true,
      sort: (r) => r.startedAt,
      render: (r) => (
        <span className="an-account">
          <PlatformIcon platform={r.platform} named />
          <span className="grow">
            <strong className="clip">{r.title}</strong>
            <small>{plainDay(dayOf(r.startedAt), true)}{r.host ? ` · ${r.host}` : ''}</small>
          </span>
        </span>
      ),
    },
    { key: 'minutes', label: t('Minutes'), num: true, hidePhone: true, sort: (r) => r.minutes, render: (r) => (r.minutes == null ? MISSING : <>{num(r.minutes)}{r.typed.live_minutes && <Typed by={r.typed.live_minutes} />}</>) },
    { ...metric('live_viewers'), label: t('Viewers') },
    { ...metric('live_peak'), label: t('Most at once') },
    ...(known('comments') ? [{ ...metric('comments'), hidePhone: true }] : []),
    ...(known('follows') ? [{ ...metric('follows'), hidePhone: true }] : []),
    { key: 'visits', label: t('Visits'), num: true, sort: (r) => r.visits ?? r.handoffs, why: rows.some((r) => r.handoffs != null) ? `${byLink} ${t('For a link to a marketplace or WhatsApp these are the clicks.')}` : byLink, render: (r) => (r.handoffs == null ? through(r, r.visits) : through(r, r.handoffs, tn(r.handoffs, '1 click', '{n} clicks', { n: num(r.handoffs) }))) },
    { key: 'orders', label: t('Paid orders'), num: true, sort: (r) => r.orders, why: `${byLink} ${t('Confirmed by Executive.')}`, render: (r) => through(r, r.orders) },
    ...(known('est_orders') ? [{ ...metric('est_orders'), label: t('Platform’s claim'), hidePhone: true }] : []),
  ]
  return (
    <section className="card" aria-label={t('Live streams')}>
      <header className="card-head">
        <div className="grow">
          <h2>{t('Live streams')}</h2>
          <p>{t('Viewers of two lives are never added, because the same person can be in both')}</p>
        </div>
        <Button small kind="plain" to={go('/live')}>{t('All lives')}</Button>
      </header>
      <Table rows={rows} columns={columns} id={(r) => r.id} caption={t('Live streams')} start={{ key: 'live' }} onOpen={(r) => navigate(go(`/live/${r.id}`))} />
    </section>
  )
}
