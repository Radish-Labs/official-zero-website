import { useState } from 'react'
import { useApi } from '../../app/api.ts'
import { useAt, useGo } from '../../app/session.tsx'
import { Page } from '../../app/shell.tsx'
import { t } from '../../app/i18n.ts'
import { Search } from '../../ui/controls.tsx'
import { Empty, Ready } from '../../ui/data.tsx'
import { GROUPS, isStreamKey } from '../../../shared/analytics.ts'
import { LIVE_PLATFORMS, LIVE_RULES } from '../../../shared/live.ts'
import { REPORTED, type MetricKey } from '../../../shared/metrics.ts'
import { inWords, platformName } from './bits.tsx'

type Data = { metrics: { key: string; label: string; about: string; adding: string; from: string; estimate: boolean; parts: { top: string[]; bottom: string } | null }[]; custom: { key: string; label: string; formula: string; notes: string[]; note: string }[] }

const RULES: [string, string][] = [
  ['Unknown is not zero', 'A dash means that nobody reported the number. Zero means that it was counted and nothing happened.'],
  ['People are never added', 'The same person can see two posts and follow you on two networks. For reach you see the number of the network itself, or the highest single value with “≥”.'],
  ['Rates come from totals', 'A rate for a month is all clicks divided by all impressions, not the average of the daily rates. Only the days and accounts that report both are in it.'],
  ['Like with like', 'A change only uses the days and accounts that both periods know. A missing week never looks like a drop.'],
  ['Days are complete later', 'Networks need one to three days until a day is final. Until then the line is dashed.'],
  ['Whose day it is', 'Website and orders use the day in Jakarta. Instagram, Facebook and YouTube end their day in California, 14 or 15 hours later, and TikTok uses world time. A post late in the evening can therefore count on another day.'],
  ['Orders are only paid orders', 'They come from Executive. What a platform claims for itself has its own name and is never mixed in.'],
]

/** Every number in plain words, and the few rules by which they are put together. */
export function Definitions() {
  const at = useAt()
  const go = useGo()
  const [q, setQ] = useState('')
  const words = useApi<Data>(at('/analytics/definitions'))
  return (
    <Page title={t('What the numbers mean')} back={go('/analytics')}>
      <Ready of={words}>
        {(data) => {
          const wanted = q.trim().toLowerCase()
          const fits = (m: { label: string; about: string }) => !wanted || `${t(m.label)} ${t(m.about)}`.toLowerCase().includes(wanted)
          const groups = GROUPS.map((g) => ({ ...g, rows: g.keys.map((k) => data.metrics.find((m) => m.key === k)).filter((m): m is Data['metrics'][number] => !!m && fits(m)) })).filter((g) => g.rows.length)
          const own = data.custom.filter((m) => !wanted || m.label.toLowerCase().includes(wanted))
          return (
            <div className="stack loose an-page an-words">
              <Search value={q} onChange={setQ} placeholder={t('Search a number')} />
              {!wanted && (
                <dl className="an-rules">
                  {RULES.map(([title, text]) => (
                    <div key={title}>
                      <dt>{t(title)}</dt>
                      <dd>{t(text)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {groups.map((g) => (
                <section key={g.id} aria-label={t(g.label)}>
                  <h2>{t(g.label)}</h2>
                  <dl>
                    {g.rows.map((m) => {
                      const key = m.key as MetricKey
                      const networks = isStreamKey(key) ? LIVE_PLATFORMS.filter((p) => LIVE_RULES[p].gives.includes(key)) : Object.keys(REPORTED).filter((p) => REPORTED[p].includes(key))
                      return (
                        <div key={m.key}>
                          <dt>{t(m.label)}</dt>
                          <dd>
                            <p>{t(m.about)}</p>
                            <small>
                              {t(m.adding)}
                              {m.from === 'platform' && networks.length > 0 && <> {t('Reported by {names}.', { names: networks.map(platformName).join(', ') })}</>}
                              {isStreamKey(key) && <> {t('For the others somebody writes it down after the live.')}</>}
                              {m.from === 'site' && <> {t('Counted on our own website.')}</>}
                              {m.from === 'executive' && <> {t('From Executive.')}</>}
                              {m.estimate && <> {t('The platform’s own claim.')}</>}
                            </small>
                          </dd>
                        </div>
                      )
                    })}
                  </dl>
                </section>
              ))}
              {!!own.length && (
                <section aria-label={t('Own formulas')}>
                  <h2>{t('Own formulas')}</h2>
                  <dl>
                    {own.map((m) => (
                      <div key={m.key}>
                        <dt>{m.label}</dt>
                        <dd>
                          <p>{m.note || inWords(m.formula)}</p>
                          <small>{m.note && `${inWords(m.formula)}. `}{m.notes.map((n) => t(n)).join(' ')}</small>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              {!groups.length && !own.length && <Empty icon="search" title={t('No number matches this')} />}
            </div>
          )
        }}
      </Ready>
    </Page>
  )
}
