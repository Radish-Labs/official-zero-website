import { useEffect, useState } from 'react'
import { Page, Tool } from '../../app/shell.tsx'
import type { PlaceProps } from '../../app/app.tsx'
import { refresh, useApi } from '../../app/api.ts'
import { Link, useQuery } from '../../app/router.tsx'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { lang, t } from '../../app/i18n.ts'
import { Button } from '../../ui/controls.tsx'
import { Alert, Bone, Delta, Empty, Kpis, Ready, Typed, ago, type Kpi } from '../../ui/data.tsx'
import { PeriodPicker, periodLabel, today, type Period } from '../../ui/dates.tsx'
import { usePhone } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Figure } from '../../charts/figure.tsx'
import { LineChart } from '../../charts/plot.tsx'
import { Composer } from '../composer/composer.tsx'
import { METRICS, ratio, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { MISSING, idr, idrShort, num, numShort, percent, times } from '../../../shared/money.ts'
import { addDays, dayLabel, isDay } from '../../../shared/time.ts'
import type { Overview } from '../../../shared/overview.ts'
import { BestPosts, CampaignLines, Todo, Week } from './parts.tsx'
import './overview.css'

/** A period from the address, so that a link and the way back show the same numbers. */
export function usePeriod(days = 28): [Period, (next: Period) => void] {
  const [query, change] = useQuery()
  const now = today()
  const from = query.get('from')
  const to = query.get('to')
  const period = isDay(from) && isDay(to) && from <= to && to <= now ? { from, to } : { from: addDays(now, 1 - days), to: now }
  return [period, (next) => change({ from: next.from, to: next.to })]
}

const show = (key: MetricKey, value: number | null | undefined, short = false) => {
  const unit = METRICS[key].unit
  if (value == null) return MISSING
  return unit === 'idr' ? (short ? idrShort : idr)(value) : unit === 'percent' ? percent(value) : unit === 'times' ? times(value) : (short ? numShort : num)(value)
}
/** One number with the change since the period before. */
export function figure(key: MetricKey, now: Values, past: Values, extra: Partial<Kpi> = {}): Kpi {
  const metric = METRICS[key]
  const value = now[key] ?? ratio(key, now)
  const old = past[key] ?? ratio(key, past)
  return { label: t(metric.label), value: show(key, value, true), why: t(metric.about), foot: value == null ? t('Not reported yet') : <><Delta now={value} before={old} good={metric.good} /> <span>{old == null ? '' : t('before: {value}', { value: show(key, old, true) })}</span></>, ...extra }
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
  const seesProfit = can('profit')
  const { now, before } = o.money
  const nothingSold = now.net_sales == null && now.orders == null
  useEffect(() => setAll(false), [o.from])

  const strip: Kpi[] = (
    [
      ['net_sales', now, before],
      seesProfit && ['contribution', now, before],
      ['ad_spend', now, before],
      ['roas', now, before],
      ['orders', now, before],
      ['visits', o.site.now, o.site.before],
      ['growth', o.social.now, o.social.before],
    ] as (false | [MetricKey, Values, Values])[]
  )
    .filter((x): x is [MetricKey, Values, Values] => !!x)
    // Until Executive is connected, a row of empty boxes would only be in the way.
    .filter(([key, values]) => !(o.fresh.state === 'never' && METRICS[key].from !== 'platform' && METRICS[key].from !== 'site') || (values[key] ?? null) != null)
    .map(([key, values, past]) =>
      figure(key, values, past, {
        ...(key === 'contribution' && values.contribution != null && !o.money.complete ? { foot: <span className="t-amber">{t('A cost is missing')}</span> } : {}),
        ...(values === o.social.now && o.social.typed.includes(key) ? { value: <>{show(key, values[key], true)}<Typed /></> } : {}),
      }),
    )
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
            {o.worked.campaigns.length > 0 && <CampaignLines items={o.worked.campaigns} />}
            {o.worked.posts.length > 0 && <BestPosts items={o.worked.posts} />}
            {!o.worked.campaigns.length && !o.worked.posts.length && <Empty small icon="star" title={t('Nothing stands out yet.')} note={t('A post shows here when it does clearly better than the usual one on its account. That takes at least 5 posts to compare with.')} />}
          </section>
        </div>
        <div className="stack">
          <section className="card" aria-labelledby="ov-week">
            <header className="card-head">
              <h2 id="ov-week" className="grow">{t('The next 7 days')}</h2>
              <Link to={go('/calendar')} className="soft">{t('Calendar')}</Link>
            </header>
            <Week days={o.week} onNew={plan} />
          </section>
          <section className="card" aria-labelledby="ov-lost">
            <header className="card-head">
              <h2 id="ov-lost" className="grow">{t('What lost money')}</h2>
              {seesProfit && o.lost.length > 0 && <Link to={go(`/profit?from=${o.from}&to=${o.to}`)} className="soft">{t('Profit')}</Link>}
            </header>
            {o.lost.length ? (
              <CampaignLines items={o.lost} />
            ) : (
              <Empty small icon="check" title={nothingSold ? t('No sales numbers from Executive yet.') : seesProfit ? t('No campaign lost money in this period.') : t('No campaign is below its goal.')} note={t('Campaigns count from {n} paid orders or {amount} of costs.', { n: 5, amount: idrShort(100_000) })} />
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
  if (o.fresh.state === 'never')
    return (
      <Alert title={t('Executive is not connected yet')} action={can('manage') ? <Button small to={go('/connections')}>{t('Connections')}</Button> : undefined}>
        {t('Sales, costs and profit appear here as soon as it is. Everything else works without it.')}
      </Alert>
    )
  if (o.fresh.state === 'failed')
    return (
      <Alert tone="amber" title={t('The sales numbers are old')} action={can('manage') ? <Button small to={go('/connections')}>{t('Connections')}</Button> : undefined}>
        {o.fresh.at ? t('Executive did not answer. These numbers are from {time}.', { time: ago(o.fresh.at, o.now) }) : t('Executive did not answer.')}
      </Alert>
    )
  return (
    <p className="ov-fresh faint">
      <Icon name="clock" />
      {o.fresh.at ? t('Sales and costs from Executive, {time}.', { time: ago(o.fresh.at, o.now) }) : ''}
      {o.money.notes.slice(0, 2).map((n) => (
        <span key={n.text}> {t(n.text, n.vars)}</span>
      ))}
    </p>
  )
}

function Money({ o }: { o: Overview }) {
  const l = lang()
  const known = o.days.some((d) => d.values.net_sales != null || d.values.ad_spend != null)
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
        <div className="table-wrap" style={{ maxHeight: 320 }}>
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
        </div>
      }
    >
      <LineChart
        label={t('Net sales and ad spend per day. {sales} of sales and {spend} of ads in {n} days.', { sales: idrShort(total(sales)), spend: idrShort(total(spend)), n: o.days.length })}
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
