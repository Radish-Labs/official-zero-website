import { useEffect, useState } from 'react'
import { Page, Tool } from '../../app/shell.tsx'
import type { PlaceProps } from '../../app/app.tsx'
import { refresh, useApi } from '../../app/api.ts'
import { Link, useQuery } from '../../app/router.tsx'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { lang, t } from '../../app/i18n.ts'
import { Button } from '../../ui/controls.tsx'
import { Alert, Bone, Empty, Kpis, Ready, TableWrap, Typed, ago, type Kpi } from '../../ui/data.tsx'
import { PeriodPicker, periodLabel, periodOf, today, type Period } from '../../ui/dates.tsx'
import { usePhone } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Figure } from '../../charts/figure.tsx'
import { LineChart } from '../../charts/plot.tsx'
import { Against, Change, Part, signed, wordOf } from '../analytics/bits.tsx'
import { Composer } from '../composer/composer.tsx'
import type { Cell } from '../../../shared/analytics.ts'
import { METRICS, type MetricKey } from '../../../shared/metrics.ts'
import { MISSING, idr, idrShort } from '../../../shared/money.ts'
import { FEW_ORDERS, LITTLE_SPEND } from '../../../shared/profit.ts'
import { dayLabel } from '../../../shared/time.ts'
import type { Overview } from '../../../shared/overview.ts'
import { BestPosts, CampaignLines, Todo, Week } from './parts.tsx'
import './overview.css'

/** A period from the address, so that a link and the way back show the same numbers. */
export function usePeriod(days = 28): [Period, (next: Period) => void] {
  const [query, change] = useQuery()
  return [periodOf(query, days), (next) => change({ from: next.from, to: next.to })]
}

/** One number with its change and how much of it is known, the same as in Analytics. */
function figure(key: MetricKey, cell: Cell, extra: Partial<Kpi> = {}): Kpi {
  const word = wordOf(key)
  if (cell.value === null) return { label: word.label, value: MISSING, why: word.about, foot: t('Not reported yet') }
  return {
    label: word.label,
    value: cell.typed ? <>{signed(key, cell.value, word.unit, true)}<Typed /></> : signed(key, cell.value, word.unit, true),
    why: (
      <span className="ov-why">
        <span>{word.about}</span>
        <span className="faint">
          <Against cell={cell} word={word} />
        </span>
      </span>
    ),
    foot: (
      <>
        <Change cell={cell} word={word} />
        {cell.fair?.all && key !== 'growth' && <span>{t('before: {value}', { value: signed(key, cell.fair.before, word.unit, true) })}</span>}
        <Part cell={cell} />
      </>
    ),
    ...extra,
  }
}

export default function OverviewPage(_: PlaceProps) {
  const at = useAt()
  const can = useCan()
  const phone = usePhone()
  const [period, setPeriod] = usePeriod()
  const [writing, setWriting] = useState<{ day?: string } | null>(null)
  const data = useApi<Overview>(at(`/overview?from=${period.from}&to=${period.to}`), { keep: true })
  return (
    <Page
      title={t('Overview')}
      note={dayLabel(today(), lang(), undefined, true)}
      actions={
        <>
          {!phone && <PeriodPicker value={period} onChange={setPeriod} />}
          {can('create') && <Tool icon="plus" label={t('New post')} main onClick={() => setWriting({})} />}
        </>
      }
    >
      <Ready of={data} wait={<Waiting />}>
        {(o) => (
          <Body o={o} old={o.from !== period.from || o.to !== period.to} plan={can('create') ? (day) => setWriting({ day }) : undefined}>
            {phone && <PeriodPicker value={period} onChange={setPeriod} />}
          </Body>
        )}
      </Ready>
      {writing && <Composer day={writing.day} close={() => setWriting(null)} onSaved={() => (setWriting(null), refresh(at('/')))} />}
    </Page>
  )
}

const Waiting = () => (
  <div className="stack">
    <Bone height={74} borderRadius={16} />
    <div className="split is-main">
      <Bone height={320} borderRadius={20} />
      <Bone height={320} borderRadius={20} />
    </div>
  </div>
)

const MANY = 6

function Body({ o, old, plan, children }: { o: Overview; old: boolean; plan?: (day: string) => void; children?: React.ReactNode }) {
  const go = useGo()
  const can = useCan()
  const phone = usePhone()
  const [all, setAll] = useState(false)
  const [everyLoss, setEveryLoss] = useState(false)
  const seesProfit = can('profit')
  const { numbers, money } = o
  const nothingSold = numbers.net_sales?.value == null && numbers.orders?.value == null
  useEffect(() => (setAll(false), setEveryLoss(false)), [o.from])

  const strip: Kpi[] = (['net_sales', 'contribution', 'ad_spend', 'roas', 'orders', 'visits', 'growth'] as MetricKey[]).flatMap((key) => {
    // Contribution only arrives for people who may see it.
    const cell = numbers[key]
    // Until Executive is connected, a row of empty boxes would only be in the way.
    if (!cell || (o.fresh.state === 'never' && cell.value === null && METRICS[key].from !== 'platform' && METRICS[key].from !== 'site')) return []
    return [figure(key, cell, key === 'contribution' && !money.complete ? { foot: <span className="t-amber">{t('Not complete yet')}</span> } : {})]
  })
  const todo = (
    <section className="card" aria-labelledby="ov-todo">
      <header className="card-head">
        <h2 id="ov-todo" className="grow">{t('What to do next')}</h2>
        {o.todo.length > 0 && <span className="faint mono">{o.todo.length}</span>}
      </header>
      <Todo items={all ? o.todo : o.todo.slice(0, MANY)} base={go('')} />
      {o.todo.length > MANY && !all && (
        <Button small kind="plain" className="ov-all" onClick={() => setAll(true)}>
          {t('Show {n} more', { n: o.todo.length - MANY })}
        </Button>
      )}
    </section>
  )
  return (
    <div className="stack ov">
      {phone && todo}
      {children}
      {strip.some((k) => k.value !== MISSING) && (
        <div className={old ? 'is-old' : undefined}>
          <Kpis items={strip} />
        </div>
      )}
      <Fresh o={o} />
      <div className="split is-main">
        <div className="stack">
          {!phone && todo}
          <Money o={o} />
          <section className="card" aria-labelledby="ov-worked">
            <header className="card-head">
              <h2 id="ov-worked">{t('What worked')}</h2>
            </header>
            {o.worked.campaigns.length > 0 && <CampaignLines items={o.worked.campaigns} period={o} />}
            {o.worked.posts.length > 0 && <BestPosts items={o.worked.posts} />}
            {!o.worked.campaigns.length && !o.worked.posts.length && <Empty small icon="star" title={t('Nothing stands out yet.')} note={t('A post shows here when it does clearly better than the usual one on its account. That takes at least 5 posts to compare with.')} />}
          </section>
        </div>
        <div className="stack">
          <section className="card" aria-labelledby="ov-week">
            <header className="card-head">
              <h2 id="ov-week" className="grow">{t('The next 7 days')}</h2>
              <Link to={go('/calendar')} className="soft tap">{t('Calendar')}</Link>
            </header>
            <Week days={o.week} onNew={plan} />
          </section>
          <section className="card" aria-labelledby="ov-lost">
            <header className="card-head">
              <h2 id="ov-lost" className="grow">{seesProfit ? t('What lost money') : t('What is below its goal')}</h2>
              {seesProfit && o.lost.length > 0 && <Link to={go(`/profit?from=${o.from}&to=${o.to}`)} className="soft tap">{t('Profit')}</Link>}
            </header>
            {o.lost.length ? (
              <CampaignLines items={everyLoss ? o.lost : o.lost.slice(0, MANY)} period={o} />
            ) : nothingSold ? (
              <Empty small icon="clock" title={t('No sales numbers from Executive yet.')} />
            ) : money.until ? (
              <Empty small icon="clock" title={t('Not judged: sales and costs are only known until {day}.', { day: money.until })} />
            ) : (
              <Empty small icon="check" title={seesProfit ? t('No campaign clearly lost money in this period.') : t('No campaign is clearly below its goal.')} note={t('A campaign is judged from {n} paid orders on, or from {amount} of costs without an order.', { n: FEW_ORDERS, amount: idrShort(LITTLE_SPEND) })} />
            )}
            {o.lost.length > MANY && !everyLoss && (
              <Button small kind="plain" className="ov-all" onClick={() => setEveryLoss(true)}>
                {t('Show {n} more', { n: o.lost.length - MANY })}
              </Button>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

/** How old the money numbers are, and what is missing in them. Quiet when everything is fine. */
function Fresh({ o }: { o: Overview }) {
  const go = useGo()
  const can = useCan()
  const [all, setAll] = useState(false)
  const { notes } = o.money
  if (o.fresh.state === 'never')
    return (
      <Alert title={t('Executive is not connected yet')} action={can('manage') ? <Button small to={go('/connections')}>{t('Connections')}</Button> : undefined}>
        {t('Sales, costs and profit appear here as soon as it is. Everything else works without it.')}
      </Alert>
    )
  return (
    <>
      {o.fresh.state === 'failed' && (
        <Alert tone="amber" title={t('The sales numbers are old')} action={can('manage') ? <Button small to={go('/connections')}>{t('Connections')}</Button> : undefined}>
          {t(o.fresh.note)}
        </Alert>
      )}
      <p className="ov-fresh faint">
        <Icon name="clock" />
        {o.fresh.at ? t('Sales and costs from Executive, {time}.', { time: ago(o.fresh.at, o.now) }) : ''}
        {notes.slice(0, all ? undefined : 2).map((n) => (
          <span key={n.text + JSON.stringify(n.vars)}> {t(n.text, n.vars)}</span>
        ))}
        {notes.length > 2 && !all && (
          <button type="button" className="tap" onClick={() => setAll(true)}>
            {t('Show {n} more', { n: notes.length - 2 })}
          </button>
        )}
      </p>
    </>
  )
}

function Money({ o }: { o: Overview }) {
  const l = lang()
  const known = o.days.filter((d) => d.values.net_sales != null).length
  if (!known) return null
  const steps = o.days.map((d) => ({ key: d.day, label: dayLabel(d.day, l, today()).replace(/ \d{4}$/, ''), full: dayLabel(d.day, l, today(), true) }))
  const sales = o.days.map((d) => d.values.net_sales ?? null)
  const spend = o.days.map((d) => d.values.ad_spend ?? null)
  const total = (values: (number | null)[]) => values.reduce<number>((sum, v) => sum + (v ?? 0), 0)
  return (
    <Figure
      title={t('Net sales and ad spend')}
      note={periodLabel({ from: o.from, to: o.to })}
      why={t('Both come from Executive. An order counts on the day it was paid, an ad cost on the day it was booked.')}
      legend={[
        { label: t('Net sales'), color: 'var(--c1)', shape: 'line' },
        { label: t('Ad spend'), color: 'var(--c2)', shape: 'line' },
      ]}
      table={
        <TableWrap style={{ maxHeight: 320 }}>
          <table className="table">
            <thead>
              <tr>
                <th>{t('Day')}</th>
                <th className="num">{t('Net sales')}</th>
                <th className="num">{t('Ad spend')}</th>
              </tr>
            </thead>
            <tbody>
              {o.days.map((d, i) => (
                <tr key={d.day}>
                  <td>{steps[i].full}</td>
                  <td className="num">{idr(sales[i])}</td>
                  <td className="num">{idr(spend[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      }
    >
      <LineChart
        label={t('Net sales and ad spend per day. {sales} of sales and {spend} of ads in {n} days.', { sales: idrShort(total(sales)), spend: idrShort(total(spend)), n: known })}
        steps={steps}
        series={[
          { key: 'sales', label: t('Net sales'), values: sales, color: 'var(--c1)' },
          { key: 'spend', label: t('Ad spend'), values: spend, color: 'var(--c2)' },
        ]}
        format={idr}
        short={idrShort}
        openFrom={o.to === today() ? o.days.length - 1 : undefined}
        height={220}
      />
    </Figure>
  )
}
