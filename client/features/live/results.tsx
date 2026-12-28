import { useState } from 'react'
import { send, useAction } from '../../app/api.ts'
import { useAt, useCan } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, MoneyField, TextArea, TextField, cx } from '../../ui/controls.tsx'
import { ago, nameOf } from '../../ui/data.tsx'
import { Dialog, Why } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { Figure } from '../../charts/figure.tsx'
import { LineChart } from '../../charts/plot.tsx'
import { METRICS, isTyped } from '../../../shared/metrics.ts'
import { LIVE_RULES, RESULT_KEYS, type LiveFull, type LiveResult, type ResultKey } from '../../../shared/live.ts'
import { readPaste } from '../../../shared/live-paste.ts'
import { MISSING, idr, num, numShort } from '../../../shared/money.ts'
import { MINUTE, clockOf } from '../../../shared/time.ts'
import { lengthLabel, readCount } from './parts.tsx'

/** YouTube and Facebook know nothing about orders, so they are only offered where a platform reports them. */
export const keysFor = (live: Pick<LiveFull, 'platform' | 'results'>): ResultKey[] =>
  RESULT_KEYS.filter((key) => (key !== 'est_orders' && key !== 'est_sales') || LIVE_RULES[live.platform].mode === 'app' || live.results[key])

const show = (key: ResultKey, value: number) => (key === 'live_minutes' ? lengthLabel(Math.max(1, Math.round(value / MINUTE))) : key === 'est_sales' ? idr(value) : num(value))
/** What a platform claims about orders is never our own number, so the source line says whose claim it is. */
const CLAIMS: Partial<Record<ResultKey, string>> = { est_orders: 'Orders', est_sales: 'Sales' }
const nameFor = (key: ResultKey) => t(CLAIMS[key] ?? (key === 'live_peak' ? 'Most at once' : METRICS[key].label))
const sourceOf = (live: LiveFull, key: ResultKey, result: LiveResult) =>
  result.said ? `${typedBy(result)}. ${t('{platform} said {value}', { platform: live.platformName, value: show(key, result.said.value) })}` :
  // YouTube and Facebook claim nothing about orders, so there it is only what somebody typed.
  key in CLAIMS && LIVE_RULES[live.platform].mode === 'app' ? t('says {platform}', { platform: live.platformName }) + (result.by ? `, ${typedBy(result)}` : '') :
  result.how === 'clock' ? t('from the clock') : result.how === 'seen' ? t('the highest we saw') :
  isTyped(result.source) ? typedBy(result) : t('from {platform}', { platform: live.platformName })
const typedBy = (result: LiveResult) => (result.by ? t('typed in by {name}', { name: nameOf(result.by) }) : t('typed in'))

export function Results({ live, edit, read, busy }: { live: LiveFull; edit?: () => void; read?: () => void; busy: boolean }) {
  const rule = LIVE_RULES[live.platform]
  const keys = keysFor(live)
  const any = keys.some((key) => live.results[key] && key !== 'live_minutes')
  const newest = Math.max(0, ...keys.map((key) => live.results[key]?.at ?? 0))
  return (
    <section className="card">
      <header className="card-head lv-results-head">
        <h2>{t('Results')}</h2>
        {newest > 0 && <p>{t('Last change {when}', { when: ago(newest) })}</p>}
        <span className="push" />
        {read && <Button small icon="refresh" busy={busy} onClick={read}>{t('Read again')}</Button>}
        {edit && <Button small icon="edit" onClick={edit}>{any ? t('Change') : t('Write down')}</Button>}
      </header>
      <dl className={cx('lv-results', keys.length % 4 > 0 && 'is-three')}>
        {keys.map((key) => {
          const result = live.results[key]
          return (
            <div key={key}>
              <dt>
                <span className="clip">{nameFor(key)}</span>
                <Why label={t(METRICS[key].label)}>{t(METRICS[key].about)}</Why>
              </dt>
              <dd className={result ? undefined : 'faint'}>{result ? show(key, result.value) : MISSING}</dd>
              <small>{result ? sourceOf(live, key, result) : rule.gives.includes(key) && live.clock !== 'person' ? t('{platform} has not said yet', { platform: rule.name }) : t('not written down')}</small>
            </div>
          )
        })}
      </dl>
      {rule.abilities.results.can !== 'yes' && !any && <p className="lv-hint">{t(rule.abilities.results.note)}</p>}
      <div className="lv-notes">
        <h3>{t('What worked, what did not')}</h3>
        {live.notes ? <p>{live.notes}</p> : <p className="faint">{t('Nothing written down yet. One sentence helps the next live.')}</p>}
      </div>
    </section>
  )
}

export function ViewersChart({ live }: { live: LiveFull }) {
  const start = live.startedAt ?? live.samples[0][0]
  const minute = (at: number) => Math.max(0, Math.round((at - start) / MINUTE))
  const peak = live.samples.reduce((best, one) => (one[1] > best[1] ? one : best))
  return (
    <Figure
      title={t('People watching')}
      note={t('Most at once: {n}, in minute {minute}', { n: num(peak[1]), minute: minute(peak[0]) })}
      why={t('{platform} says every half minute how many people watch at that moment. This is not the number of different people.', { platform: live.platformName })}
    >
      <LineChart
        label={t('People watching during the live')}
        steps={live.samples.map(([at]) => ({ key: String(at), label: t('{n} min', { n: minute(at) }), full: t('{time}, minute {minute}', { time: clockOf(at), minute: minute(at) }) }))}
        series={[{ key: 'viewers', label: t('Watching'), values: live.samples.map(([, viewers]) => viewers) }]}
        format={num}
        short={numShort}
        height={180}
      />
    </Figure>
  )
}

/**
 * Only what a person typed is sent. An empty field gives the place back to the number of the platform. The form compares with what it
 * showed when it was opened, so the numbers that somebody else saves in the meantime stay.
 */
export function ResultsForm({ live: current, close, saved }: { live: LiveFull; close: () => void; saved: (live: LiveFull) => void }) {
  const at = useAt()
  const can = useCan()
  const [live] = useState(current)
  const keys = keysFor(live)
  const typed = (key: ResultKey): string => {
    const result = live.results[key]
    if (!result || (!isTyped(result.source) && LIVE_RULES[live.platform].mode === 'api')) return ''
    return key === 'live_minutes' ? String(Math.max(1, Math.round(result.value / MINUTE))) : num(result.value)
  }
  const [texts, setTexts] = useState<Partial<Record<ResultKey, string>>>(() => Object.fromEntries(keys.map((key) => [key, typed(key)])))
  const [sales, setSales] = useState<number | null>(live.results.est_sales?.value ?? null)
  const [notes, setNotes] = useState(live.notes)
  const [wrong, setWrong] = useState(false)
  const before = live.state !== 'ended'
  // Only TikTok, Instagram and Shopee: the other platforms send their numbers by themselves.
  const byHand = LIVE_RULES[live.platform].mode === 'app'
  const [paste, setPaste] = useState<string | null>(null)
  const [filled, setFilled] = useState(0)
  const takeOver = (text: string) => {
    setPaste(text)
    const values = readPaste(text)
    const known = keys.filter((key) => values[key] !== undefined)
    setFilled(known.length)
    setTexts((old) => ({ ...old, ...Object.fromEntries(known.filter((key) => key !== 'est_sales').map((key) => [key, key === 'live_minutes' ? String(Math.max(1, Math.round(values[key]! / MINUTE))) : num(values[key]!)])) }))
    if (values.est_sales !== undefined) setSales(values.est_sales)
  }
  const [save, busy] = useAction(async () => {
    const values: Partial<Record<ResultKey, number | null>> = {}
    for (const key of keys) {
      if (key === 'est_sales') {
        if (sales !== (live.results.est_sales?.value ?? null)) values.est_sales = sales
        continue
      }
      if ((texts[key] ?? '') === typed(key)) continue
      const value = readCount(texts[key] ?? '')
      if (value === undefined) return setWrong(true)
      values[key] = value !== null && key === 'live_minutes' ? value * MINUTE : value
    }
    const next = await send<LiveFull>('POST', at(`/live/${live.id}/results`), { ...(Object.keys(values).length ? { values } : {}), ...(notes !== live.notes ? { notes } : {}), ...(before ? { tookPlace: true } : {}) })
    saved(next)
    toast(t('The results are saved.'))
    close()
  }, toastError)
  return (
    <Dialog
      title={t('Results')}
      note={
        !before
          ? t('Leave empty what you do not know. An empty field is never a zero.')
          : live.platform === 'youtube' && live.cancel === 'approve'
            ? t('Saving this also says that the live took place. YouTube still shows the planned one until somebody deletes it in YouTube Studio.')
            : t('Saving this also says that the live took place.')
      }
      size="wide"
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!can('create')} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      {byHand && (
        <div className="lv-paste">
          {paste === null ? (
            <Button small icon="copy" onClick={() => setPaste('')}>{t('Paste the numbers')}</Button>
          ) : (
            <>
              <TextArea label={t('Numbers from {platform}', { platform: live.platformName })} value={paste} onChange={takeOver} rows={3} maxLength={20_000} placeholder={t('For example: Viewers 1.240, one number in each line')} data-autofocus />
              <p className={cx('lv-hint', filled > 0 && 'is-good')} role="status">
                {!paste.trim() ? t('Copy them from the report of the live. You check everything before it is saved.') : filled ? tn(filled, '1 number is filled in. Check it before you save.', '{n} numbers are filled in. Check them before you save.') : t('Nothing was recognised. Type the numbers in below.')}
              </p>
            </>
          )}
        </div>
      )}
      <div className="lv-form is-numbers">
        {keys.map((key) => {
          const result = live.results[key]
          const platform = result && !isTyped(result.source) ? result : undefined
          const label = key === 'live_minutes' ? t('Minutes on air') : t(METRICS[key].label)
          if (key === 'est_sales') return <MoneyField key={key} label={label} value={sales} onChange={setSales} placeholder={MISSING} />
          const text = texts[key] ?? ''
          return (
            <TextField
              key={key}
              label={label}
              value={text}
              inputMode="numeric"
              mono
              placeholder={platform && !typed(key) ? (key === 'live_minutes' ? String(Math.round(platform.value / MINUTE)) : num(platform.value)) : MISSING}
              hint={platform && !typed(key) ? t('From {platform}. Type a number to replace it.', { platform: live.platformName }) : result?.said ? t('{platform} said {value}. Empty the field to get it back.', { platform: live.platformName, value: show(key, result.said.value) }) : undefined}
              wrong={wrong && readCount(text) === undefined ? t('Write a whole number.') : null}
              onChange={(value) => setTexts((old) => ({ ...old, [key]: value }))}
            />
          )
        })}
        <TextArea className="is-full" label={t('What worked, what did not')} value={notes} onChange={setNotes} maxLength={4000} rows={4} placeholder={t('For example: most questions were about the taste. The bundle sold best after the tasting.')} />
      </div>
    </Dialog>
  )
}
