import { useEffect, useState } from 'react'
import { useApi } from '../../app/api.ts'
import { Link } from '../../app/router.tsx'
import { BrandContext, useMe } from '../../app/session.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { Mark } from '../../app/doors.tsx'
import { Settings } from '../../app/settings.tsx'
import { ThemeButton, Tool } from '../../app/shell.tsx'
import { Toned } from './toned.tsx'
import { Button } from '../../ui/controls.tsx'
import { Bone, Delta, Ready, Table, Typed, type Column } from '../../ui/data.tsx'
import { PeriodPicker, today } from '../../ui/dates.tsx'
import { Why, usePhone } from '../../ui/overlay.tsx'
import { Spark } from '../../charts/plot.tsx'
import { BRANDS } from '../../../shared/brands.ts'
import { METRICS, ratio, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { MISSING, idr, idrShort, num, numShort, percent, times } from '../../../shared/money.ts'
import { clockOf, dayLabel, dayOf } from '../../../shared/time.ts'
import type { Together } from '../../../shared/overview.ts'
import { Todo } from './parts.tsx'
import { usePeriod } from './page.tsx'
import './overview.css'

type Brand = Together['brands'][number]
const read = (key: MetricKey, values: Values) => values[key] ?? ratio(key, values)
const show = (key: MetricKey, value: number | null | undefined, short = true) => {
  if (value == null) return MISSING
  const unit = METRICS[key].unit
  return unit === 'idr' ? (short ? idrShort : idr)(value) : unit === 'times' ? times(value) : unit === 'percent' ? percent(value) : (short ? numShort : num)(value)
}

/** Every brand of this person side by side: how it goes, what waits, and one press to get there. */
export default function TogetherPage() {
  const me = useMe()
  const phone = usePhone()
  const [period, setPeriod] = usePeriod()
  const [settings, setSettings] = useState(false)
  const data = useApi<Together>(`/api/together?from=${period.from}&to=${period.to}`, { keep: true })
  useEffect(() => void (document.title = `${t('All brands together')} · Zero Foods Marketing`), [])
  return (
    <div className="so-app is-alone">
      <main className="so-work" id="content">
        <header className="so-top">
          <div className="so-title">
            <h1>{t('All brands')}</h1>
            <p>{dayLabel(today(), lang(), undefined, true)}</p>
          </div>
          <div className="so-tools">
            {!phone && <PeriodPicker value={period} onChange={setPeriod} />}
            <Tool icon="settings" label={t('Settings')} only onClick={() => setSettings(true)} />
            <ThemeButton />
          </div>
        </header>
        <div className="so-body" data-scroll>
          <Ready of={data} wait={<Bone height={360} borderRadius={20} />}>
            {(all) => (
              <div className="stack">
                {phone && <PeriodPicker value={period} onChange={setPeriod} />}
                <div className="tg-brands">
                  {all.brands.map((b) => (
                    <BrandContext.Provider key={b.id} value={b.id}>
                      <Card b={b} now={all.now} />
                    </BrandContext.Provider>
                  ))}
                </div>
                {all.brands.length > 1 && <Side all={all} />}
              </div>
            )}
          </Ready>
          <p className="faint tg-who">
            <Mark /> {t('Signed in as {name}', { name: me.name })}
          </p>
        </div>
      </main>
      {settings && <Settings start="look" close={() => setSettings(false)} />}
    </div>
  )
}

const KEYS: MetricKey[] = ['net_sales', 'contribution', 'ad_spend', 'orders', 'visits', 'growth']

function Card({ b }: { b: Brand; now: number }) {
  const keys = KEYS.filter((k) => k !== 'contribution' || b.profit).slice(0, 4)
  const sales = b.days.map((d) => d.values.net_sales ?? null)
  const next = b.nextPost
  return (
    <section className="card tg-brand" aria-label={b.name}>
      <header>
        <Link to={`/${b.id}`}>
          <i aria-hidden="true">{BRANDS[b.id].mark}</i>
          <span className="grow">
            <h2>{b.name}</h2>
          </span>
        </Link>
        {sales.some((v) => v != null) && <Spark values={sales} width={96} height={28} label={t('Net sales per day')} />}
      </header>
      <div className="tg-numbers">
        {keys.map((key) => {
          const value = read(key, b.now)
          return (
            <div key={key}>
              <span>{t(METRICS[key].label)}</span>
              <strong>{show(key, value)}</strong>
              <small className="faint">{value == null ? t('Not reported yet') : key === 'contribution' && !b.complete ? <span className="t-amber">{t('A cost is missing')}</span> : <Delta now={value} before={read(key, b.before)} good={METRICS[key].good} />}</small>
            </div>
          )
        })}
      </div>
      <Todo items={b.todo} base={`/${b.id}`} />
      {b.planned > 0 && (
        <p className="soft tg-plan">
          {tn(b.planned, '1 post in the next 7 days', '{n} posts in the next 7 days')}
          {next?.scheduledAt ? `. ${t('Next: {when}', { when: `${dayLabel(dayOf(next.scheduledAt), lang(), today(), true)}, ${clockOf(next.scheduledAt)}` })}` : ''}
        </p>
      )}
      <footer className="tg-foot">
        {b.review.count > 0 && b.review.first ? (
          <Button kind="main" to={`/${b.id}/review/${b.review.first}`}>{tn(b.review.count, 'Review 1 post', 'Review {n} posts')}</Button>
        ) : (
          <Button kind="main" to={`/${b.id}`}>{t('Open {brand}', { brand: b.name })}</Button>
        )}
        <Button to={`/${b.id}/calendar`}>{t('Calendar')}</Button>
      </footer>
    </section>
  )
}

const ROWS: MetricKey[] = ['net_sales', 'ad_spend', 'roas', 'orders', 'new_customers', 'contribution', 'visits', 'views', 'interactions', 'growth']

/** The same numbers in one table. Only things that can be added get a total; people never do. */
function Side({ all }: { all: Together }) {
  const everyProfit = all.brands.every((b) => b.profit)
  type Row = { key: MetricKey; total: number | null }
  const sum = (key: MetricKey): number | null => {
    if (METRICS[key].sum === 'ratio') {
      const parts = METRICS[key].parts!
      const values: Values = {}
      for (const part of [...parts.top, parts.bottom]) values[part] = sum(part)
      return ratio(key, values)
    }
    // A total with a hole in it would look like a smaller result.
    const values = all.brands.map((b) => b.now[key])
    return values.some((v) => v == null) ? null : values.reduce<number>((a, v) => a + v!, 0)
  }
  const rows: Row[] = ROWS.filter((k) => k !== 'contribution' || everyProfit).map((key) => ({ key, total: sum(key) }))
  const columns: Column<Row>[] = [
    { key: 'what', label: t('Number'), first: true, render: (r) => <>{t(METRICS[r.key].label)} <Why label={t(METRICS[r.key].label)}>{t(METRICS[r.key].about)}</Why></> },
    ...all.brands.map(
      (b): Column<Row> => ({
        key: b.id,
        label: b.name,
        num: true,
        render: (r) => (
          <Toned>
            <span>{show(r.key, read(r.key, b.now), false)}{b.typed.includes(r.key) && <Typed />}</span>
            <Delta now={read(r.key, b.now)} before={read(r.key, b.before)} good={METRICS[r.key].good} />
          </Toned>
        ),
      }),
    ),
    { key: 'total', label: t('Together'), num: true, render: (r) => <strong>{show(r.key, r.total, false)}</strong> },
  ]
  return (
    <section className="card">
      <header className="card-head">
        <div className="grow">
          <h2>{t('Side by side')}</h2>
          <p>{t('A total appears only when every brand has the number. Reach is not here, because the same person can follow two brands.')}</p>
        </div>
      </header>
      <Table caption={t('Side by side')} rows={rows} columns={columns} id={(r) => r.key} />
    </section>
  )
}
