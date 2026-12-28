import { useApi } from '../../app/api.ts'
import { useAt, useGo } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, Select } from '../../ui/controls.tsx'
import { Empty, Ready } from '../../ui/data.tsx'
import { Bars, Funnel } from '../../charts/bars.tsx'
import { Why } from '../../ui/overlay.tsx'
import { periodLabel } from '../../ui/dates.tsx'
import { METRICS, type MetricKey } from '../../../shared/metrics.ts'
import { num, times } from '../../../shared/money.ts'
import { type Report, type Works } from '../../../shared/analytics.ts'
import { askText, formatName, postsWord, wordOf, type Filters } from './bits.tsx'

const KEYS: MetricKey[] = ['views', 'interactions', 'engagement', 'shares', 'saves']

/**
 * Which format, time, weekday and length does better. Each post is measured against the usual post of its own account, so a big
 * account does not win by its size. A group with too few posts says so and gets no bar.
 */
export function WhatWorks({ filters, metric, onMetric }: { filters: Filters; metric: string; onMetric: (key: string) => void }) {
  const at = useAt()
  const key = KEYS.includes(metric as MetricKey) ? metric : 'views'
  const works = useApi<Works>(at(`/analytics/works${askText(filters, { metric: key })}`), { keep: true })
  return (
    <section className="card" aria-label={t('What works')}>
      <header className="card-head">
        <div className="grow">
          <h2>
            {t('What works')}{' '}
            <Why label={t('What works')}>
              {t('Every post is compared with the usual post of its own account, one week after it went live. 1,5× means half as much again as usual. The bar shows the middle post of each group. A small difference can be chance, so try it again before you change your plan.')}
            </Why>
          </h2>
          {works.data && <p>{t(works.data.sameAge ? '{posts} from {period}, one week after going live' : '{posts} from {period}, with everything they collected until now', { posts: postsWord(works.data.posts), period: periodLabel(works.data.period) })}</p>}
        </div>
        <Select small aria-label={t('Measured by')} value={key} onChange={onMetric} options={KEYS.map((k) => ({ value: k, label: t(METRICS[k].label) }))} />
      </header>
      <Ready of={works}>
        {(data) => {
          const sets = data.sets.filter((s) => s.groups.length > 1 && s.groups.some((g) => g.enough))
          if (data.posts < data.need.total || !sets.length)
            return <Empty small icon="clock" title={t('Too early to tell')} note={t('{have} of {need} posts. A pattern in fewer posts is mostly chance.', { have: num(data.posts), need: num(data.need.total) })} />
          return (
            <div className="an-works">
              {sets.map((set) => {
                const enough = set.groups.filter((g) => g.enough)
                const few = set.groups.filter((g) => !g.enough)
                const name = (g: (typeof set.groups)[number]) => (set.id === 'format' ? formatName(g.key) : t(g.label, g.vars))
                return (
                  <div key={set.id}>
                    <h3>{t(set.title)}</h3>
                    <Bars
                      label={t(set.title)}
                      format={times}
                      max={1}
                      rows={enough.map((g) => ({ key: g.key, label: name(g), note: postsWord(g.n), value: g.times, color: g.key === set.best ? 'var(--c1)' : 'var(--c-rest)' }))}
                    />
                    <p className="faint an-small">
                      {enough.length > 1 && !set.best && t('No clear winner.')} {few.length > 0 && t('Too few posts: {list}.', { list: few.map((g) => `${name(g)} (${num(g.n)})`).join(', ') })}
                    </p>
                  </div>
                )
              })}
            </div>
          )
        }}
      </Ready>
    </section>
  )
}

/** From the click to the paid order. Only our own website can be followed all the way. */
export function SiteFunnel({ report, filters }: { report: Report; filters: Filters }) {
  const { days, values } = report.site.steps
  const steps = (['visits', 'carts', 'checkouts', 'orders'] as MetricKey[]).map((key) => ({ key, label: t(METRICS[key].label), value: values[key] ?? null, why: wordOf(key).about }))
  const { handoffs } = values
  return (
    <section className="card" aria-label={t('From visit to paid order')}>
      <header className="card-head">
        <div className="grow">
          <h2>{t('From visit to paid order')}</h2>
          {!filters.formats.length && <p>{report.chosen.links !== null ? t('Only visits through the links of your choice') : filters.campaign ? t('Only visits without a link of a campaign') : t('Everybody who visited the website')}</p>}
        </div>
      </header>
      {steps.every((s) => s.value == null) ? (
        <NoVisits report={report} filters={filters} />
      ) : (
        <>
          <Funnel steps={steps} format={num} label={t('From visit to paid order')} />
          {handoffs != null && (
            <p className="an-side">
              <span>
                {t(METRICS.handoffs.label)} <Why label={t(METRICS.handoffs.label)}>{t(METRICS.handoffs.about)}</Why>
              </span>
              <b className="mono">{num(handoffs)}</b>
            </p>
          )}
          {days && (days.from > report.period.from || days.to < report.period.to) && <p className="faint an-small">{t('Only {period}. For the other days, visits or orders are not known.', { period: periodLabel(days) })}</p>}
        </>
      )}
    </section>
  )
}

function NoVisits({ report, filters }: { report: Report; filters: Filters }) {
  const go = useGo()
  if (filters.formats.length) return <Empty small icon="globe" title={t('No visits for a format')} note={t('Visits, orders and money cannot be split by format.')} />
  if (report.chosen.links !== 0) return <Empty small icon="globe" title={t('No visits counted yet')} note={t('Visits appear as soon as somebody opens a link of a campaign.')} />
  return (
    <Empty small icon="link" title={t('No links yet')} note={t('Visits and orders are only counted through links, and this choice has none yet.')}>
      {filters.campaign && <Button small to={go(`/campaigns/${filters.campaign}`)}>{t('Open campaign')}</Button>}
    </Empty>
  )
}
