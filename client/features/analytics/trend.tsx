import { useMemo } from 'react'
import { useApi } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import { lang, t } from '../../app/i18n.ts'
import { Segmented, Select } from '../../ui/controls.tsx'
import { Empty, Ready, Table, type Column } from '../../ui/data.tsx'
import { Figure, type Mark } from '../../charts/figure.tsx'
import { LineChart, type Series } from '../../charts/plot.tsx'
import { REST } from '../../charts/scale.ts'
import { GROUPS, SINGLE_KEYS, isProfitKey, type Report, type SeriesReport } from '../../../shared/analytics.ts'
import { METRICS, isMetric } from '../../../shared/metrics.ts'
import { MISSING } from '../../../shared/money.ts'
import { axisDay } from '../../../shared/time.ts'
import { askText, beforeLabel, colourOf, isBrandWide, plainDay, shortName, signed, whyNone, wordOf, type Filters } from './bits.tsx'
import { useCan } from '../../app/session.tsx'

/** One number over time. All accounts as one line, or one line for each account; never two units in one picture. */
export function Trend({ report, filters, metric, onMetric, split, onSplit }: { report: Report; filters: Filters; metric: string; onMetric: (key: string) => void; split: boolean; onSplit: (split: boolean) => void }) {
  const at = useAt()
  const can = useCan()
  const series = useApi<SeriesReport>(at(`/analytics/series${askText(filters, { metric })}`), { keep: true })
  const word = wordOf(metric, report.custom)
  const wide = isBrandWide(metric)
  const never = isMetric(metric) && METRICS[metric].sum === 'never'
  const options = [
    ...GROUPS.flatMap((g) => g.keys.filter((k) => !SINGLE_KEYS.includes(k) && (!isProfitKey(k) || can('profit'))).map((k) => ({ value: k as string, label: t(METRICS[k].label), group: t(g.label) }))),
    ...report.custom.filter((m) => !m.archived).map((m) => ({ value: m.id, label: m.name, group: t('Own formulas') })),
  ]
  const several = !wide && (series.data?.accounts.length ?? 0) > 1
  const apart = !wide && (never || (split && several))
  return (
    <Ready of={series} wait={<div className="card an-wait" />}>
      {(data) => {
        const steps = data.days.map((day) => ({ key: day, label: axisDay(day, lang()), full: plainDay(day, true) }))
        const lines: Series[] = apart
          ? data.accounts.map((line) => {
              const account = report.accounts.find((a) => a.id === line.account)!
              return { key: account.id, label: shortName(account, report.accounts), values: line.values, color: colourOf(account), openFrom: line.openFrom ?? data.days.length }
            })
          : data.together
            ? [{ key: 'now', label: word.label, values: data.together.values, color: 'var(--c1)', openFrom: data.together.openFrom ?? data.days.length }]
            : []
        const before = data.before && lines.length <= 1 ? data.days.map((_, i) => data.before!.values[i] ?? null) : null
        if (before) lines.push({ key: 'before', label: t('Period before'), values: before, before: true })
        const known = lines.some((l) => l.values.some((v) => v !== null))
        const open = lines.some((l) => !l.before && l.openFrom !== undefined && l.openFrom < data.days.length)
        const legend: Mark[] = [
          ...lines.map((l): Mark => ({ label: l.before ? t('Before ({period})', { period: beforeLabel(filters) }) : l.label, color: l.color ?? REST, shape: 'line' })),
          ...(open ? [{ label: t('Not complete yet'), color: 'var(--so-ink3)', shape: 'dash' as const }] : []),
        ]
        const say = (v: number) => signed(metric, v, data.unit)
        return (
          <Figure
            className="an-trend"
            title={t('{name} per day', { name: word.label })}
            note={never && several ? t('One line for each account. People cannot be added, because the same person can be in two of them.') : undefined}
            old={series.loading && series.data?.metric !== metric}
            legend={legend}
            actions={
              <div className="an-trend-tools">
                {several && !never && (
                  <Segmented value={split ? 'apart' : 'together'} onChange={(value) => onSplit(value === 'apart')} label={t('Accounts')} options={[{ value: 'together', label: t('Together') }, { value: 'apart', label: t('Each account') }]} />
                )}
                <Select small aria-label={t('Number in the chart')} value={metric} onChange={onMetric} options={options} />
              </div>
            }
            table={<TrendTable data={data} lines={lines} say={say} name={word.label} />}
          >
            {known ? (
              <>
                <LineChart
                  label={t('{name} per day from {from} to {to}', { name: word.label, from: plainDay(filters.from), to: plainDay(filters.to) })}
                  steps={steps}
                  series={lines}
                  format={say}
                  short={(v) => signed(metric, v, data.unit, true)}
                  height={250}
                  more={(i) => <TipMore data={data} index={i} apart={apart} />}
                />
                {!apart && gapsOf(data).map((g) => (
                  <p key={g.from} className="an-mark">
                    <b className="mono">{g.from === g.to ? plainDay(g.from) : `${plainDay(g.from)} – ${plainDay(g.to)}`}</b> {t('No total. Missing: {names}.', { names: g.names })}
                  </p>
                ))}
                {data.marks.map((m) => (
                  <p key={m.day + m.text + (m.vars?.account ?? '')} className="an-mark">
                    <b className="mono">{m.to ? `${plainDay(m.day)} – ${plainDay(m.to)}` : plainDay(m.day)}</b> {t(m.text, m.vars)}
                  </p>
                ))}
              </>
            ) : (
              <Empty small icon="analytics" title={t('No numbers for this')} note={whyNone(metric, filters, report)?.long ?? (wide ? t('Nothing was counted in this period.') : t('None of the chosen accounts reported this in the period.'))} />
            )}
          </Figure>
        )
      }}
    </Ready>
  )
}

/** Days in the middle of the line without a total, with the accounts that are missing. */
function gapsOf(data: SeriesReport): { from: string; to: string; names: string }[] {
  const out: { from: string; to: string; names: string; last: number }[] = []
  data.days.forEach((day, i) => {
    const missing = data.missing[day]
    if (!missing || data.together?.values[i] != null || i >= (data.together?.openFrom ?? data.days.length)) return
    const names = missing.join(', ')
    const before = out.at(-1)
    if (before && before.last === i - 1 && before.names === names) (before.to = day), (before.last = i)
    else out.push({ from: day, to: day, names, last: i })
  })
  return out.slice(0, 3)
}

function TipMore({ data, index, apart }: { data: SeriesReport; index: number; apart: boolean }) {
  const missing = data.missing[data.days[index]]
  const old = data.before?.days[index]
  return (
    <>
      {!apart && old && <em>{t('Before: {day}', { day: plainDay(old, true) })}</em>}
      {!apart && missing && <em>{t('Without {names}', { names: missing.join(', ') })}</em>}
    </>
  )
}

function TrendTable({ data, lines, say, name }: { data: SeriesReport; lines: Series[]; say: (v: number) => string; name: string }) {
  const rows = useMemo(() => data.days.map((day, i) => ({ day, i })).reverse(), [data.days])
  const columns: Column<(typeof rows)[number]>[] = [
    { key: 'day', label: t('Day'), first: true, render: (r) => plainDay(r.day, true), sort: (r) => r.day },
    ...lines.map((l): Column<(typeof rows)[number]> => ({ key: l.key, label: l.label, num: true, render: (r) => (l.values[r.i] == null ? MISSING : say(l.values[r.i]!)), sort: (r) => l.values[r.i] })),
  ]
  return <div className="an-scroll"><Table rows={rows} columns={columns} id={(r) => r.day} caption={t('{name} per day', { name })} /></div>
}
