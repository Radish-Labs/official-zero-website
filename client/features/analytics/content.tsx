import { useEffect, useState } from 'react'
import { useApi } from '../../app/api.ts'
import { navigate } from '../../app/router.tsx'
import { useAt, useGo } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, IconButton, Search, Select, cx } from '../../ui/controls.tsx'
import { Empty, Ready, Sorted, TableWrap, Typed } from '../../ui/data.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { Why, usePhone } from '../../ui/overlay.tsx'
import { METRICS, isMetric, type MetricKey } from '../../../shared/metrics.ts'
import { dayOf } from '../../../shared/time.ts'
import { POSTS_SHOWN, POST_KEYS, type ContentRow } from '../../../shared/analytics.ts'
import { MISSING, askText, formatName, num, plainDay, say, times, type Filters } from './bits.tsx'

const MAIN: MetricKey[] = ['views', 'reach', 'interactions', 'shares', 'saves', 'engagement']
const SORTS: MetricKey[] = [...POST_KEYS.filter((k) => !['plays', 'completions'].includes(k)), 'engagement', 'avg_watch_ms', 'completion', 'ctr']
const FIRST = 8

/** Every post of the period with what it collected until now. Sorted by the server, so the best one of all posts is on top. */
export function Content({ filters, sort, order, onSort }: { filters: Filters; sort: string; order: 'up' | 'down'; onSort: (sort: string, order: 'up' | 'down') => void }) {
  const at = useAt()
  const go = useGo()
  const phone = usePhone()
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [find, setFind] = useState(false)
  const [all, setAll] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 250)
    return () => clearTimeout(timer)
  }, [typed])
  const list = useApi<{ rows: ContentRow[]; total: number; shown: number }>(at(`/analytics/content${askText(filters, { sort, order, q, limit: String(all ? POSTS_SHOWN : FIRST) })}`), { keep: true })
  const columns = isMetric(sort) && !MAIN.includes(sort) ? [...MAIN.slice(0, 5), sort] : MAIN
  const open = (row: ContentRow) => navigate(go(`/analytics/post/${row.id}`))
  const head = (key: string, label: string, why?: string) => (
    <th key={key} className="num" aria-sort={sort === key ? (order === 'down' ? 'descending' : 'ascending') : undefined}>
      <span className="th">
        <button type="button" onClick={() => onSort(key, sort === key && order === 'down' ? 'up' : 'down')}>
          {label}
          {sort === key && <Sorted down={order === 'down'} />}
        </button>
        {why && <Why label={label}>{why}</Why>}
      </span>
    </th>
  )
  return (
    <section className="card an-content" aria-label={t('Posts')}>
      <header className="card-head">
        <div className="grow">
          <h2>{t('Posts')}</h2>
          <p>{t('Went live in this period, with everything they collected until now')}</p>
        </div>
        {find || q ? (
          <Search small value={typed} onChange={setTyped} placeholder={t('Search posts')} className="an-find" />
        ) : (
          (list.data?.total ?? 0) > FIRST && <IconButton icon="search" label={t('Search posts')} small bare onClick={() => setFind(true)} />
        )}
        {phone && (
          <Select small aria-label={t('Sort by')} value={sort} onChange={(key) => onSort(key, 'down')} options={[...SORTS.map((k) => ({ value: k as string, label: t(METRICS[k].label) })), { value: 'usual', label: t('Compared with usual') }, { value: 'live', label: t('Newest') }]} />
        )}
      </header>
      <Ready of={list}>
        {(data) =>
          !data.total ? (
            q ? (
              <Empty small icon="search" title={t('No post matches this')} />
            ) : (
              <Empty small icon="calendar" title={t('No posts went live in this period')} note={filters.campaign ? t('Choose a longer period, or another campaign.') : t('Choose a longer period, or other accounts.')} />
            )
          ) : (
            <>
              <TableWrap className={list.loading ? 'is-old' : undefined}>
                <table className="table an-posts">
                  <caption className="sr">{t('Posts')}</caption>
                  <thead>
                    <tr>
                      <th>{t('Post')}</th>
                      {columns.map((k) => head(k, t(METRICS[k].label), t(METRICS[k].about)))}
                      {head('usual', t('Usual'), t('Views compared with the usual post of the same account and format at the same age. 2× is twice as many.'))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.id} className="is-link" tabIndex={0} onClick={() => open(row)} onKeyDown={(e) => e.key === 'Enter' && open(row)}>
                        <td className="is-first">
                          <span className="an-post">
                            <Thumb media={row.cover} count={row.mediaCount} />
                            <span className="grow">
                              <strong className="clip">{row.title}</strong>
                              <span className="an-post-of">
                                <PlatformIcon platform={row.platform} size={13} named />
                                <span className="clip">
                                  {formatName(row.format)} · {plainDay(dayOf(row.liveAt))}
                                  {row.campaign && <> · {row.campaign.name}</>}
                                </span>
                              </span>
                            </span>
                          </span>
                        </td>
                        {columns.map((k) => (
                          <td key={k} className={cx('num', k === sort && 'an-sorted')} data-label={t(METRICS[k].label)} data-off={(phone && k !== sort && !['views', 'interactions'].includes(k)) || undefined}>
                            {row.values[k] == null ? <span className="faint" title={t('Not reported')}>{MISSING}</span> : <>{say(row.values[k], METRICS[k].unit)}{row.typed[k] && <Typed by={row.typed[k]} />}</>}
                          </td>
                        ))}
                        <td className={cx('num', sort === 'usual' && 'an-sorted')} data-label={t('Usual')}>
                          <Usual usual={row.usual} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              {data.total > FIRST && (
                <footer className="an-more">
                  {all && data.shown < data.total && <p className="faint an-small">{t('{n} of {of} posts. The export for Excel has all of them.', { n: num(data.shown), of: num(data.total) })}</p>}
                  <Button small kind="plain" onClick={() => setAll(!all)}>
                    {all ? t('Show fewer') : data.total > POSTS_SHOWN ? t('Show {n} of {of} posts', { n: num(POSTS_SHOWN), of: num(data.total) }) : t('Show all {n} posts', { n: num(data.total) })}
                  </Button>
                </footer>
              )}
            </>
          )
        }
      </Ready>
    </section>
  )
}

/** 1,8× means nearly twice as much as the usual post. Strong results are mint, weak ones stay quiet. */
export function Usual({ usual }: { usual: { times: number; n: number } | null }) {
  if (!usual) return <span className="faint" title={t('Too few posts to compare with')}>{MISSING}</span>
  return <span className={cx(usual.times >= 1.5 && 't-mint', usual.times < 0.6 && 'faint')} title={t('Compared with {n} posts', { n: usual.n })}>{times(Math.round(usual.times * 10) / 10)}</span>
}
