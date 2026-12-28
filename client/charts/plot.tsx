import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { cx } from '../ui/controls.tsx'
import { t } from '../app/i18n.ts'
import { MISSING } from '../../shared/money.ts'
import { COLORS, REST, labelled, ticks, useWidth } from './scale.ts'

/** `key` is a day or any other step. `full` is what the tooltip says. */
export type Step = { key: string; label: string; full?: string }
export type Series = {
  key: string
  label: string
  /** null means that nobody reported this value. The line has a gap there and never drops to zero. */
  values: (number | null)[]
  color?: string
  /** For the period before: thin and gray, behind the others. */
  before?: boolean
  /** When this line has its own first step that can still change. */
  openFrom?: number
}
export type Reference = { value: number; label: string }
type Format = (value: number) => string

type PlotProps = {
  /** One sentence for people who cannot see the chart. */
  label: string
  steps: Step[]
  series: Series[]
  /** Values in the tooltip and at the end of a line. */
  format: Format
  /** Values on the axis, usually shorter. */
  short?: Format
  height?: number
  references?: Reference[]
  /** From this step on the numbers can still change, for example because the day is not over. */
  openFrom?: number
  onPick?: (step: Step, index: number) => void
  /** Extra lines in the tooltip. */
  more?: (index: number) => ReactNode
}

const TOP = 14
const BOTTOM = 24

const colorOf = (series: Series[], one: Series) => one.color ?? (one.before ? REST : COLORS[series.filter((s) => !s.before).indexOf(one) % COLORS.length])

function useAxis(series: Series[], references: Reference[] | undefined, stacked: boolean) {
  return useMemo(() => {
    const count = Math.max(0, ...series.map((s) => s.values.length))
    let low = 0
    let high = 0
    if (stacked) {
      for (let i = 0; i < count; i++) {
        let up = 0
        let down = 0
        for (const s of series) {
          const v = s.values[i] ?? 0
          if (v > 0) up += v
          else down += v
        }
        high = Math.max(high, up)
        low = Math.min(low, down)
      }
    } else {
      for (const s of series) for (const v of s.values) if (v != null) (high = Math.max(high, v)), (low = Math.min(low, v))
    }
    for (const r of references ?? []) (high = Math.max(high, r.value)), (low = Math.min(low, r.value))
    return ticks(low, high || 1)
  }, [series, references, stacked])
}

/** Everything that lines and columns share: axis, grid, labels, the tooltip and the keys. */
function Plot({ label, steps, series, format, short, height = 220, references, more, onPick, axis, band, draw, over }: PlotProps & { axis: number[]; band: boolean; draw: (area: Area) => ReactNode; over?: (area: Area, index: number) => ReactNode }) {
  const [box, width] = useWidth<HTMLDivElement>()
  const [at, setAt] = useState<number | null>(null)
  const tip = useId()
  const say = short ?? format
  const left = Math.max(...axis.map((v) => say(v).length)) * 6.7 + 10
  const count = steps.length
  const inner = Math.max(0, width - left - 8)
  const slot = band ? inner / Math.max(1, count) : inner / Math.max(1, count - 1)
  const x = (i: number) => (band ? left + slot * (i + 0.5) : count === 1 ? left + inner / 2 : left + slot * i)
  const [low, high] = [axis[0], axis.at(-1)!]
  const y = (v: number) => TOP + (1 - (v - low) / (high - low)) * (height - TOP - BOTTOM)
  const area: Area = { x, y, left, right: left + inner, slot, height, floor: height - BOTTOM, width }
  const shown = labelled(count, slot, Math.max(0, ...steps.map((s) => s.label.length)), !band)

  const near = (event: PointerEvent) => {
    const px = event.clientX - box.current!.getBoundingClientRect().left
    const i = band ? Math.floor((px - left) / slot) : Math.round((px - left) / slot)
    setAt(Math.max(0, Math.min(count - 1, i)))
  }
  const keys = (event: KeyboardEvent) => {
    const now = at ?? count - 1
    const next = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: count - 1 }[event.key]
    if (next !== undefined) {
      event.preventDefault()
      setAt(at === null ? count - 1 : Math.max(0, Math.min(count - 1, next)))
    } else if (event.key === 'Escape') setAt(null)
    else if ((event.key === 'Enter' || event.key === ' ') && onPick && at !== null) (event.preventDefault(), onPick(steps[at], at))
  }
  const tipLeft = at === null ? 0 : x(at)
  return (
    <div
      ref={box}
      className={cx('plot', onPick && 'is-link')}
      style={{ height }}
      role="group"
      aria-label={label}
      aria-describedby={at === null ? undefined : tip}
      tabIndex={0}
      onKeyDown={keys}
      onBlur={() => setAt(null)}
      onPointerMove={(e) => e.pointerType !== 'touch' && near(e)}
      onPointerDown={near}
      onPointerLeave={(e) => e.pointerType !== 'touch' && setAt(null)}
      onClick={() => onPick && at !== null && onPick(steps[at], at)}
    >
      {width > 0 && count > 0 && (
        <svg width={width} height={height} aria-hidden="true">
          {axis.map((v) => (
            <g key={v}>
              <line x1={left} x2={area.right} y1={y(v)} y2={y(v)} className={v === 0 ? 'plot-zero' : 'plot-grid'} />
              <text x={left - 8} y={y(v) + 3.5} textAnchor="end">{say(v)}</text>
            </g>
          ))}
          {steps.map((s, i) => shown.has(i) && (
            <text key={s.key} x={x(i)} y={height - 6} textAnchor={!band && i === count - 1 && count > 1 ? 'end' : !band && i === 0 && count > 1 ? 'start' : 'middle'}>{s.label}</text>
          ))}
          {at !== null && (band ? <rect x={x(at) - slot / 2} y={TOP} width={slot} height={area.floor - TOP} className="plot-band" /> : <line x1={x(at)} x2={x(at)} y1={TOP} y2={area.floor} className="plot-cross" />)}
          {draw(area)}
          {references?.map((r) => (
            <g key={r.label} className="plot-ref">
              <line x1={left} x2={area.right} y1={y(r.value)} y2={y(r.value)} />
              <text x={area.right} y={y(r.value) - 5} textAnchor="end">{r.label}</text>
            </g>
          ))}
          {at !== null && over?.(area, at)}
        </svg>
      )}
      {at !== null && steps[at] && (
        <div id={tip} role="status" className="plot-tip" style={tipLeft > width / 2 ? { right: width - tipLeft + 12 } : { left: tipLeft + 12 }}>
          <strong>{steps[at].full ?? steps[at].label}</strong>
          {series.map((s) => (
            <span key={s.key}>
              <i style={{ color: colorOf(series, s) }} />
              {s.label}
              <b>{s.values[at] == null ? MISSING : format(s.values[at]!)}</b>
            </span>
          ))}
          {more?.(at)}
          {onPick && <em>{t('Press to open')}</em>}
        </div>
      )}
    </div>
  )
}
type Area = { x: (i: number) => number; y: (v: number) => number; left: number; right: number; slot: number; height: number; floor: number; width: number }

/** Change over time. Several series share one axis and one unit; two units need two charts. */
export function LineChart(props: PlotProps) {
  const { series, openFrom, format, short } = props
  const axis = useAxis(series, props.references, false)
  const named = series.filter((s) => !s.before)
  return (
    <Plot
      {...props}
      axis={axis}
      band={false}
      draw={({ x, y, right }) => {
        // Behind first: the period before.
        const order = [...series].sort((a, b) => Number(!!b.before) - Number(!!a.before))
        // The value that is written out is the newest one that will not change any more.
        const lastOf = (s: Series) => {
          const closed = s.values.findLastIndex((v, i) => v != null && i < (s.openFrom ?? openFrom ?? Infinity))
          return closed >= 0 ? closed : s.values.findLastIndex((v) => v != null)
        }
        const ends = named.map((s) => ({ s, i: lastOf(s) })).filter((e) => e.i >= 0)
        // A line that comes down to its last point would run through a label above it.
        const under = (s: Series, i: number) => i > 0 && (s.values[i - 1] ?? -Infinity) > s.values[i]! && y(s.values[i]!) < y(0) - 24
        const clear = ends.every((a) => ends.every((b) => a === b || Math.abs(y(a.s.values[a.i]!) - y(b.s.values[b.i]!)) > 15))
        return (
          <>
            {order.map((s) => (
              <Lines key={s.key} values={s.values} x={x} y={y} color={colorOf(series, s)} thin={!!s.before} openFrom={s.openFrom ?? openFrom} />
            ))}
            {ends.map(({ s, i }) => (
              <g key={s.key}>
                <circle cx={x(i)} cy={y(s.values[i]!)} r={4} fill={colorOf(series, s)} className="plot-dot" />
                {clear && ends.length <= 4 && (
                  <text className="plot-end" x={Math.min(x(i), right)} y={y(s.values[i]!) + (under(s, i) ? 19 : -10)} textAnchor="end">
                    {(short ?? format)(s.values[i]!)}
                  </text>
                )}
              </g>
            ))}
          </>
        )
      }}
      over={({ x, y }, at) => series.map((s) => s.values[at] != null && <circle key={s.key} cx={x(at)} cy={y(s.values[at]!)} r={4.5} fill={colorOf(series, s)} className="plot-dot" />)}
    />
  )
}

function Lines({ values, x, y, color, thin, openFrom }: { values: (number | null)[]; x: (i: number) => number; y: (v: number) => number; color: string; thin: boolean; openFrom?: number }) {
  const runs: number[][] = []
  values.forEach((v, i) => {
    if (v == null) return
    if (i && values[i - 1] != null) runs.at(-1)!.push(i)
    else runs.push([i])
  })
  const path = (list: number[]) => list.map((i, n) => `${n ? 'L' : 'M'}${x(i).toFixed(1)} ${y(values[i]!).toFixed(1)}`).join('')
  return (
    <>
      {runs.map((run) => {
        if (run.length === 1) return <circle key={run[0]} cx={x(run[0])} cy={y(values[run[0]]!)} r={thin ? 2 : 3} fill={color} />
        const cut = openFrom === undefined || thin ? run.length : Math.max(1, run.findIndex((i) => i >= openFrom) === -1 ? run.length : run.findIndex((i) => i >= openFrom))
        return (
          <g key={run[0]} fill="none" stroke={color} strokeWidth={thin ? 1.5 : 2} strokeLinejoin="round" strokeLinecap="round">
            {cut > 1 && <path d={path(run.slice(0, cut))} />}
            {cut < run.length && <path d={path(run.slice(cut - 1))} strokeDasharray="2 5" />}
          </g>
        )
      })}
    </>
  )
}

/** Amounts per step. Several series stack, so only use parts of one whole. */
export function ColumnChart(props: PlotProps) {
  const { series, openFrom } = props
  const axis = useAxis(series, props.references, true)
  return (
    <Plot
      {...props}
      axis={axis}
      band
      draw={({ x, y, slot }) => {
        const w = Math.max(2, Math.min(24, slot * 0.62))
        return props.steps.map((step, i) => {
          let up = 0
          let down = 0
          const parts = series.map((s) => ({ s, v: s.values[i] ?? 0 })).filter((p) => p.v)
          return (
            <g key={step.key} opacity={openFrom !== undefined && i >= openFrom ? 0.55 : 1}>
              {parts.map(({ s, v }, n) => {
                const from = v > 0 ? up : down
                if (v > 0) up += v
                else down += v
                const last = !parts.slice(n + 1).some((p) => p.v > 0 === v > 0)
                const a = y(from)
                const b = y(from + v)
                // Two pixels of the surface keep stacked parts apart.
                const gap = from ? 1 : 0
                return <path key={s.key} d={column(x(i) - w / 2, v > 0 ? a - gap : a + gap, v > 0 ? Math.min(b, a - gap - 1) : Math.max(b, a + gap + 1), w, last ? Math.min(4, w / 2) : 0)} fill={v < 0 && series.length === 1 ? 'var(--so-red)' : colorOf(series, s)} />
              })}
            </g>
          )
        })
      }}
    />
  )
}
/** A column from `base` to `end`, with round corners only at its end. */
function column(left: number, base: number, end: number, w: number, r: number) {
  const s = end < base ? 1 : -1
  r = Math.min(r, Math.abs(base - end))
  return `M${left} ${base}V${end + s * r}Q${left} ${end} ${left + r} ${end}H${left + w - r}Q${left + w} ${end} ${left + w} ${end + s * r}V${base}Z`
}

/** A line without axes for a tile or a table row. The number beside it says the value. */
export function Spark({ values, width = 92, height = 26, label }: { values: (number | null)[]; width?: number; height?: number; label: string }) {
  const known = values.filter((v): v is number => v != null)
  if (known.length < 2) return null
  const low = Math.min(0, ...known)
  const high = Math.max(...known, low + 1)
  const x = (i: number) => 3 + (i / Math.max(1, values.length - 1)) * (width - 6)
  const y = (v: number) => 3 + (1 - (v - low) / (high - low)) * (height - 6)
  const last = values.findLastIndex((v) => v != null)
  return (
    <svg className="spark" width={width} height={height} role="img" aria-label={label}>
      <Lines values={values} x={x} y={y} color="var(--so-ink2)" thin />
      <circle cx={x(last)} cy={y(values[last]!)} r={2.5} fill="var(--so-ink)" />
    </svg>
  )
}
