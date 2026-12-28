import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ApiError, api, make, refresh, send, useAction } from '../../app/api.ts'
import { useAt, useCan } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, Chip, Field, Segmented, Select, TextField, cx } from '../../ui/controls.tsx'
import { Alert, Empty } from '../../ui/data.tsx'
import { Dialog, MoreMenu, Why } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { GROUPS, STRIP_MAX, isProfitKey, type Cell, type CustomMetric, type Report } from '../../../shared/analytics.ts'
import { METRICS, isMetric, type MetricKey, type Unit } from '../../../shared/metrics.ts'
import { decimal } from '../../../shared/money.ts'
import { amountOf, partsOf, shownAs, usesTime, writeAmount } from '../../../shared/formula.ts'
import { Behind, Change, inWords, say, wordOf, type Filters } from './bits.tsx'

/** Our own formulas with their value for this period. */
export function OwnNumbers({ report, filters, onShow }: { report: Report; filters: Filters; onShow: (key: string) => void }) {
  const at = useAt()
  const can = useCan()
  const [edit, setEdit] = useState<CustomMetric | 'new' | null>(null)
  const [old, setOld] = useState(false)
  const active = report.custom.filter((m) => !m.archived)
  const archived = report.custom.filter((m) => m.archived)
  const after = () => (refresh(at('/analytics')), refresh(at('/metrics')))
  const archive = async (m: CustomMetric, on: boolean) => {
    try {
      const next = await send<CustomMetric>('PATCH', at(`/metrics/${m.id}`), { version: m.version, archived: on })
      after()
      if (on) toast(t('{name} is archived', { name: m.name }), { action: { label: t('Undo'), run: () => void archive(next, false) } })
    } catch (error) {
      toastError(error as ApiError)
    }
  }
  const pin = async (m: CustomMetric) => {
    try {
      const keys = report.strip.includes(m.id) ? report.strip.filter((k) => k !== m.id) : [...report.strip.slice(0, STRIP_MAX - 1), m.id]
      await send('PUT', at('/analytics/strip'), { keys })
      after()
    } catch (error) {
      toastError(error as ApiError)
    }
  }
  const row = (m: CustomMetric) => (
    <li key={m.id} className={cx('an-own', m.archived && 'is-off')}>
      <button type="button" className="an-own-name" disabled={m.archived} onClick={() => onShow(m.id)} title={m.archived ? undefined : t('Show in the chart')}>
        <strong>{m.name}</strong>
        <small>
          {inWords(m.formula)}
          {m.website && ` · ${t('website sales only')}`}
        </small>
      </button>
      {!m.archived && (
        <>
          <span className="an-own-value">
            <b className="mono">{say(report.totals[m.id]?.value, m.unit)}</b>
            <small>{report.totals[m.id] && <Change cell={report.totals[m.id]} word={wordOf(m.id, report.custom)} />}</small>
          </span>
          <Why label={m.name}>
            <Behind word={wordOf(m.id, report.custom)} cell={report.totals[m.id]} report={report} />
          </Why>
        </>
      )}
      {can('create') && (
        <MoreMenu
          small
          bare
          label={t('More for {name}', { name: m.name })}
          items={
            m.archived
              ? [{ label: t('Use again'), icon: 'undo', onClick: () => void archive(m, false) }]
              : [
                  { label: t('Change'), icon: 'edit', onClick: () => setEdit(m) },
                  { label: report.strip.includes(m.id) ? t('Remove from the top row') : t('Show in the top row'), icon: 'pin', onClick: () => void pin(m) },
                  'line',
                  { label: t('Archive'), icon: 'hold', onClick: () => void archive(m, true) },
                ]
          }
        />
      )}
    </li>
  )
  return (
    <section className="card" aria-label={t('Own formulas')}>
      <header className="card-head">
        <div className="grow">
          <h2>{t('Own formulas')}</h2>
          <p>{t('Worked out from the totals of the period')}</p>
        </div>
        {can('create') && <Button small icon="plus" onClick={() => setEdit('new')}>{t('New formula')}</Button>}
      </header>
      {active.length ? (
        <ul className="an-owns">{active.map(row)}</ul>
      ) : (
        <Empty small icon="formula" title={t('No own formulas yet')} note={t('For example saves per 1.000 views, or sales per visit.')} />
      )}
      {!!archived.length && (
        <>
          <Button small kind="plain" onClick={() => setOld(!old)}>{old ? t('Hide archived') : t('Show archived ({n})', { n: archived.length })}</Button>
          {old && <ul className="an-owns">{archived.map(row)}</ul>}
        </>
      )}
      {edit && <Editor metric={edit === 'new' ? null : edit} filters={filters} close={() => setEdit(null)} saved={after} />}
    </section>
  )
}

type Tested = { value: number | null; before: number | null; fair: Cell['fair']; parts: { key: MetricKey; value: number | null }[]; silent: { account: string; lacks: MetricKey[] }[]; notes: string[]; profit: boolean }
const EXAMPLES: Pick<CustomMetric, 'name' | 'formula' | 'unit' | 'good'>[] = [
  { name: 'Saves per 1.000 views', formula: 'saves / views * 1000', unit: 'number', good: 'up' },
  { name: 'Sales per visit', formula: 'net_sales / visits', unit: 'idr', good: 'up' },
  { name: 'Cost per visit', formula: '( ad_spend + campaign_costs ) / visits', unit: 'idr', good: 'down' },
]
const split = (formula: string): string[] => partsOf(formula).map((x) => (x === '×' ? '*' : x === '÷' ? '/' : x))

function Editor({ metric, filters, close, saved }: { metric: CustomMetric | null; filters: Filters; close: () => void; saved: () => void }) {
  const at = useAt()
  const [name, setName] = useState(metric?.name ?? '')
  const [tokens, setTokens] = useState<string[]>(split(metric?.formula ?? ''))
  const [seed, setSeed] = useState(0)
  const [unit, setUnit] = useState<Unit>(metric?.unit ?? 'number')
  const [good, setGood] = useState<CustomMetric['good']>(metric?.good ?? 'up')
  const [note, setNote] = useState(metric?.note ?? '')
  const [result, setResult] = useState<Tested | null>(null)
  const [wrong, setWrong] = useState('')
  const formula = tokens.join(' ')
  useEffect(() => {
    if (!formula) return setResult(null), setWrong('')
    const stop = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const { from, to, compare, accounts } = filters
        const found = await api<Tested>(at('/metrics/test'), { body: { formula, from, to, compare, ...(accounts.length ? { accounts } : {}) } })
        if (!stop.signal.aborted) setResult(found), setWrong('')
      } catch (error) {
        if (!stop.signal.aborted) setResult(null), setWrong((error as Error).message)
      }
    }, 250)
    return () => (clearTimeout(timer), stop.abort())
  }, [formula])
  const [save, busy] = useAction(async () => {
    const body = { name: name.trim(), formula, unit, good, note: note.trim() }
    if (metric) await send('PATCH', at(`/metrics/${metric.id}`), { version: metric.version, ...body })
    else await make(at('/metrics'), body)
    saved()
    toast(t('Saved'))
    close()
  }, toastError)
  return (
    <Dialog
      size="wide"
      className="an-tall"
      title={metric ? t('Change formula') : t('New formula')}
      close={close}
      footer={
        <>
          <Button kind="plain" onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!name.trim() || !tokens.length || !!wrong} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      <div className="stack loose">
        {!metric && !tokens.length && (
          <div className="chips" aria-label={t('Examples')}>
            {EXAMPLES.map((e) => (
              <Chip key={e.name} pressed={false} onClick={() => (setTokens(split(e.formula)), setSeed(seed + 1), setUnit(e.unit), setGood(e.good), setName(name || t(e.name)))}>{t(e.name)}</Chip>
            ))}
          </div>
        )}
        <Builder key={seed} tokens={tokens} setTokens={setTokens} />
        <div className={cx('an-result', !!wrong && 'is-wrong')} role="status">
          {wrong ? (
            <p>{wrong}</p>
          ) : !tokens.length ? (
            <p className="faint">{t('The result shows here with the real numbers of this period.')}</p>
          ) : result ? (
            <>
              <strong className="mono">{say(shownAs(unit, result.value), unit)}</strong>
              <div>
                {result.parts.map((p) => (
                  <span key={p.key}>
                    {t(METRICS[p.key].label)} <b className="mono">{say(p.value, METRICS[p.key].unit)}</b>
                  </span>
                ))}
                {result.value == null && <span className="t-amber">{t('A number is missing in this period, so there is no result. It is not zero.')}</span>}
                {result.silent.length > 0 && result.value != null && <span>{t('Without {names}, which do not report all of these numbers.', { names: result.silent.map((s) => s.account).join(', ') })}</span>}
              </div>
            </>
          ) : (
            <p className="faint">{t('Working it out…')}</p>
          )}
        </div>
        {!!tokens.length && usesTime(tokens, unit) && <p className="faint">{t('Times count in minutes here. For a number per hour, multiply by 60.')}</p>}
        {result?.notes.map((n) => <Alert key={n} tone="amber" title={t(n)} />)}
        <div className="an-form">
          <TextField label={t('Name')} value={name} onChange={setName} maxLength={60} placeholder={t('Saves per 1.000 views')} />
          <Select label={t('Show it as')} value={unit} onChange={(v) => setUnit(v as Unit)} options={[{ value: 'number', label: t('Number') }, { value: 'percent', label: t('Percent') }, { value: 'idr', label: t('Rupiah') }, { value: 'times', label: t('Times (3×)') }, { value: 'ms', label: t('Time') }]} />
        </div>
        <Field label={t('What is good?')}>
          {() => <Segmented value={good || 'none'} onChange={(v) => setGood(v === 'none' ? '' : v)} label={t('What is good?')} options={[{ value: 'up', label: t('Higher') }, { value: 'down', label: t('Lower') }, { value: 'none', label: t('Neither') }]} />}
        </Field>
        <TextField label={t('What it means')} value={note} onChange={setNote} maxLength={200} placeholder={t('Optional. Shows when somebody opens the explanation.')} />
      </div>
    </Dialog>
  )
}

const SIGNS: [string, string, string][] = [['+', '+', 'plus'], ['-', '−', 'minus'], ['*', '×', 'times'], ['/', '÷', 'divided by'], ['(', '(', 'open bracket'], [')', ')', 'close bracket']]

/** A formula made of words: names are chosen from the list, signs and amounts are typed or tapped. */
function Builder({ tokens, setTokens }: { tokens: string[]; setTokens: (tokens: string[]) => void }) {
  const can = useCan()
  const [caret, setCaret] = useState(tokens.length)
  const [text, setText] = useState('')
  const [group, setGroup] = useState('content')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => setCaret((c) => Math.min(c, tokens.length)), [tokens.length])
  const add = (...next: string[]) => {
    const at = Math.min(caret, tokens.length)
    setTokens([...tokens.slice(0, at), ...next, ...tokens.slice(at)])
    setCaret(at + next.length)
    setText('')
    input.current?.focus({ preventScroll: true })
  }
  const all = GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => !isProfitKey(k) || can('profit')) }))
  const wanted = text.trim().toLowerCase()
  // While somebody types, '1,' is on its way to 1,5.
  const typed = amountOf(wanted.replace(/[.,]$/, ''))
  const isAmount = typed !== null
  const found = wanted && !isAmount ? all.flatMap((g) => g.keys).filter((k) => t(METRICS[k].label).toLowerCase().includes(wanted) || k.includes(wanted)) : null
  const list = found ?? all.find((g) => g.id === group)!.keys
  const type = (value: string) => {
    const last = value.at(-1) ?? ''
    if ('+-*/()×÷'.includes(last) && last) {
      const before = amountOf(value.slice(0, -1).trim())
      const sign = last === '×' ? '*' : last === '÷' ? '/' : last
      return add(...(before === null ? [] : [writeAmount(before)]), sign)
    }
    setText(value)
  }
  const keys = (event: KeyboardEvent) => {
    if ((event.key === 'Enter' || event.key === ' ' || event.key === 'Tab') && wanted) {
      if (isAmount) event.preventDefault(), add(writeAmount(typed))
      else if (found?.length && event.key !== ' ') event.preventDefault(), add(found[0])
      else if (event.key === 'Enter') event.preventDefault()
    } else if (event.key === 'Backspace' && !text && caret) {
      event.preventDefault()
      setTokens([...tokens.slice(0, caret - 1), ...tokens.slice(caret)])
      setCaret(caret - 1)
    } else if (!text && event.key === 'ArrowLeft') setCaret(Math.max(0, caret - 1))
    else if (!text && event.key === 'ArrowRight') setCaret(Math.min(tokens.length, caret + 1))
  }
  const field = <input key="field" ref={input} value={text} onChange={(e) => type(e.target.value)} onKeyDown={keys} onBlur={() => isAmount && add(writeAmount(typed))} aria-label={t('Write a name, an amount or a sign')} placeholder={tokens.length ? '' : t('Write or choose, for example Saves')} style={{ width: tokens.length ? `${Math.max(3, text.length + 2)}ch` : '100%' }} autoComplete="off" />
  return (
    <div className="stack tight">
      <span className="an-label">{t('Formula')}</span>
      <div className="an-formula" onClick={(e) => e.target === e.currentTarget && (setCaret(tokens.length), input.current?.focus())}>
        {tokens.flatMap((token, i) => [
          ...(i === caret ? [field] : []),
          <button key={`${i}-${token}`} type="button" className={isMetric(token) ? 'is-name' : 'is-sign'} onClick={() => (setCaret(i + 1), input.current?.focus())} title={isMetric(token) ? t(METRICS[token].about) : undefined}>
            {isMetric(token) ? t(METRICS[token].label) : amountOf(token) !== null ? decimal(amountOf(token), 2) : (SIGNS.find((s) => s[0] === token)?.[1] ?? token)}
          </button>,
        ])}
        {caret >= tokens.length && field}
        {!!tokens.length && (
          <button type="button" className="an-back" aria-label={t('Remove the last part')} onClick={() => (setTokens([...tokens.slice(0, Math.max(0, caret - 1)), ...tokens.slice(caret)]), setCaret(Math.max(0, caret - 1)))}>
            ⌫
          </button>
        )}
      </div>
      <div className="an-pick">
        <div className="an-signs">
          {SIGNS.map(([sign, shown, word]) => (
            <button key={sign} type="button" aria-label={t(word)} onClick={() => add(sign)}>{shown}</button>
          ))}
        </div>
        {!found && <Select small aria-label={t('Kind of number')} value={group} onChange={setGroup} options={all.filter((g) => g.keys.length).map((g) => ({ value: g.id, label: t(g.label) }))} />}
      </div>
      <div className="chips an-names">
        {list.map((k) => (
          <Chip key={k} pressed={false} onClick={() => add(k)}>{t(METRICS[k].label)}</Chip>
        ))}
        {found && !found.length && <span className="faint">{t('No number has this name.')}</span>}
      </div>
    </div>
  )
}
