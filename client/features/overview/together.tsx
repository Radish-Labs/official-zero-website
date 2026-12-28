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
import { Bone, Ready, Table, Typed, type Column } from '../../ui/data.tsx'
import { PeriodPicker, today } from '../../ui/dates.tsx'
import { Why, usePhone } from '../../ui/overlay.tsx'
import { Spark } from '../../charts/plot.tsx'
import { Change, Part, signed, wordOf } from '../analytics/bits.tsx'
import { BRANDS } from '../../../shared/brands.ts'
import { METRICS, type MetricKey, type Values } from '../../../shared/metrics.ts'
import { clockOf, dayLabel, dayOf } from '../../../shared/time.ts'
import type { Together } from '../../../shared/overview.ts'
import { Todo } from './parts.tsx'
import { usePeriod } from './page.tsx'
import './overview.css'

type Brand = Together['brands'][number]
const show = (key: MetricKey, value: number | null | undefined, short = false) => signed(key, value, METRICS[key].unit, short)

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
                      <Card b={b} />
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

/** Below a number: how it changed, or why it does not say everything yet. */
function Below({ b, id }: { b: Brand; id: MetricKey }) {
  const cell = b.numbers[id]
  if (cell?.value == null) return <>{t('Not reported yet')}</>
  if (id === 'contribution' && !b.money.complete)
    return (
      <span className="t-amber">
        {t('Not complete yet')} <Why label={t('Not complete yet')}>{b.money.notes.map((n) => t(n.text, n.vars)).join(' ')}</Why>
      </span>
    )
  return (
    <>
      <Change cell={cell} word={wordOf(id)} />
      <Part cell={cell} />
    </>
  )
}

function Card({ b }: { b: Brand }) {
  const keys = KEYS.filter((k) => k !== 'contribution' || b.profit).slice(0, 4)
  const sales = b.days.map((d) => d.values.net_sales ?? null)
  const next = b.nextPost
  return (
    <section className="card tg-brand" aria-label={b.name}>
      <header>
        <Link to={`/${b.id}`} className="tap">
          <i aria-hidden="true">{BRANDS[b.id].mark}</i>
          <span className="grow">
            <h2>{b.name}</h2>
          </span>
        </Link>
        {sales.some((v) => v != null) && <Spark values={sales} width={96} height={28} label={t('Net sales per day')} />}
      </header>
      <div className="tg-numbers">
        {keys.map((key) => (
          <div key={key}>
            <span>{t(METRICS[key].label)}</span>
            <strong>
              {show(key, b.numbers[key]?.value, true)}
              {b.numbers[key]?.typed && <Typed />}
            </strong>
            <small>
              <Below b={b} id={key} />
            </small>
          </div>
        ))}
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
          <Button kind="main" to={`/${b.id}/review/${b.review.first}?from=overview&board=review`}>{tn(b.review.count, 'Review 1 post', 'Review {n} posts')}</Button>
        ) : (
          <Button kind="main" to={`/${b.id}`}>{t('Open {brand}', { brand: b.name })}</Button>
        )}
        <Button to={`/${b.id}/calendar`}>{t('Calendar')}</Button>
      </footer>
    </section>
  )
}

const ROWS: MetricKey[] = ['net_sales', 'ad_spend', 'campaign_costs', 'roas', 'orders', 'new_customers', 'contribution', 'visits', 'views', 'interactions', 'growth']

/** The same numbers in one table. Only things that can be added get a total; people never do. */
function Side({ all }: { all: Together }) {
  const everyProfit = all.brands.every((b) => b.profit)
  // A product without a brand has no known cost, so what is left of it is an upper limit, and so is the total.
  const costless = all.nobody?.product_cost === null
  const complete = all.brands.every((b) => b.money.complete) && !costless
  const rows = ROWS.filter((k) => k !== 'contribution' || everyProfit)
  const nobody = (key: MetricKey, values: Values) =>
    !(key in values) ? null : key !== 'contribution' || !costless ? show(key, values[key]) : (
      <Toned>
        <span>{show(key, values[key])}</span>
        <small>
          <span className="t-amber">
            {t('Not complete yet')} <Why label={t('Not complete yet')}>{t('A product without a brand has no product cost, so the real result is lower.')}</Why>
          </span>
        </small>
      </Toned>
    )
  const columns: Column<MetricKey>[] = [
    { key: 'what', label: t('Number'), first: true, render: (key) => <span>{t(METRICS[key].label)} <Why label={t(METRICS[key].label)}>{t(METRICS[key].about)}</Why></span> },
    ...all.brands.map(
      (b): Column<MetricKey> => ({
        key: b.id,
        label: b.name,
        num: true,
        render: (key) => (
          <Toned>
            <span>
              {show(key, b.numbers[key]?.value)}
              {b.numbers[key]?.typed && <Typed />}
            </span>
            <small>
              <Below b={b} id={key} />
            </small>
          </Toned>
        ),
      }),
    ),
    // Only money can be without a brand. Everything else is counted on an account or on a website.
    ...(all.nobody ? [{ key: 'nobody', label: t('Without a brand'), num: true, render: (key: MetricKey) => nobody(key, all.nobody!) }] : []),
    {
      key: 'total',
      label: t('Together'),
      num: true,
      render: (key) => (
        <Toned>
          <strong>{show(key, all.all[key])}</strong>
          {key === 'contribution' && all.all[key] != null && !complete && (
            <small>
              <span className="t-amber">{t('Not complete yet')}</span>
            </small>
          )}
        </Toned>
      ),
    },
  ]
  return (
    <section className="card tg-side">
      <header className="card-head">
        <div className="grow">
          <h2>{t('Side by side')}</h2>
          <p>{t('A total appears only when every brand has the number. An order with products of two brands counts for both, and once in the total. Reach is not here, because the same person can follow two brands.')}</p>
        </div>
      </header>
      <Table caption={t('Side by side')} rows={rows} columns={columns} id={(key) => key} />
    </section>
  )
}
