import { useState } from 'react'
import { useApi } from '../../app/api.ts'
import { Link } from '../../app/router.tsx'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { Page, Tool } from '../../app/shell.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, cx } from '../../ui/controls.tsx'
import { Empty, Ready, Table, Typed, ago, nameOf } from '../../ui/data.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { MoreMenu, Why } from '../../ui/overlay.tsx'
import { Figure } from '../../charts/figure.tsx'
import { LineChart, type Series } from '../../charts/plot.tsx'
import { REST } from '../../charts/scale.ts'
import { METRICS, type MetricKey } from '../../../shared/metrics.ts'
import { dayOf, momentLabel } from '../../../shared/time.ts'
import { POST_KEYS, type PostReport } from '../../../shared/analytics.ts'
import { lang } from '../../app/i18n.ts'
import { today } from '../../ui/dates.tsx'
import { MISSING, formatName, num, plainDay, platformName, say, times, wordOf } from './bits.tsx'
import { TypeDialog, useUndo } from './numbers.tsx'

const ORDER: MetricKey[] = ['views', 'reach', 'impressions', 'interactions', 'engagement', 'likes', 'comments', 'shares', 'saves', 'clicks', 'ctr', 'watch_ms', 'avg_watch_ms', 'completion', 'retention', 'follows', 'profile_visits']

/** One post: what it collected, how fast, and whether that is more than usual for this account. */
export function PostPage({ id }: { id: string }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const [typing, setTyping] = useState(false)
  const [metric, setMetric] = useState<MetricKey>('views')
  const report = useApi<PostReport>(at(`/analytics/post/${id}`))
  const post = report.data?.post
  return (
    <Page
      title={post?.title ?? t('Post')}
      back={go('/analytics')}
      note={post && `${platformName(post.platform)} · ${formatName(post.format)} · ${t('live since {when}', { when: momentLabel(post.liveAt, lang(), today()) })}`}
      actions={
        post && (
          <>
            {can('create') && <Tool icon="edit" label={t('Type numbers')} onClick={() => setTyping(true)} />}
            {post.liveUrl && (
              <a className="so-tool" href={post.liveUrl} target="_blank" rel="noreferrer" aria-label={t('Open the post')} title={t('Open the post')}>
                <Icon name="open" />
              </a>
            )}
          </>
        )
      }
    >
      <Ready of={report}>
        {(data) => (
          <div className="stack loose an-page">
            {Object.values(data.post.values).some((v) => v != null) ? (
              <>
                <PostStrip data={data} metric={metric} choose={setMetric} />
                <div className="split is-main">
                  <Curve data={data} metric={data.curves.some((c) => c.metric === metric) ? metric : (data.curves[0]?.metric as MetricKey)} />
                  <About data={data} />
                </div>
              </>
            ) : (
              <>
                <Empty icon="clock" title={t('No numbers for this post yet')} note={t('They arrive with the next reading of the account. Until then you can type them.')} />
                <About data={data} />
              </>
            )}
            {typing && <TypeDialog accounts={[]} post={{ id: data.post.id, title: data.post.title, platform: data.post.platform, born: dayOf(data.post.liveAt) }} close={() => setTyping(false)} />}
          </div>
        )}
      </Ready>
    </Page>
  )
}

function PostStrip({ data, metric, choose }: { data: PostReport; metric: MetricKey; choose: (key: MetricKey) => void }) {
  const shown = ORDER.filter((k) => data.post.values[k] != null)
  return (
    <div className="an-strip is-post" role="group" aria-label={t('Results')}>
      {shown.map((key) => {
        const word = wordOf(key)
        const usual = data.usual[key]
        const curve = data.curves.some((c) => c.metric === key)
        const typed = data.post.typed[key]
        return (
          <div key={key} className={cx('an-tile', key === metric && curve && 'is-on')}>
            {curve && <button type="button" className="an-tile-hit" aria-pressed={key === metric} aria-label={t('Show {name} in the chart', { name: word.label })} onClick={() => choose(key)} />}
            <span className="an-tile-label">
              <span className="clip">{word.label}</span>
              <Why label={word.label}>
                {word.about}
                {typed && <><br /><br />{t('{platform} did not report this. It was typed in by {name}.', { platform: platformName(data.post.platform), name: nameOf(typed) })}</>}
                {usual && <><br /><br />{t('Usual here: {value}. That is the middle of {n} posts of this account and format, {age} days after going live.', { value: say(usual.median, word.unit), n: usual.n, age: usual.age })}</>}
              </Why>
            </span>
            <strong>{say(data.post.values[key], word.unit)}{typed && <Typed by={typed} />}</strong>
            <small>{usual ? <span className={cx(usual.times >= 1.5 && 't-mint', usual.times < 0.6 && 't-amber')}>{t('{times} the usual', { times: times(Math.round(usual.times * 10) / 10) })}</span> : <span className="clip">{t('too few to compare')}</span>}</small>
          </div>
        )
      })}
    </div>
  )
}

function Curve({ data, metric }: { data: PostReport; metric: MetricKey | undefined }) {
  const curve = data.curves.find((c) => c.metric === metric)
  if (!curve) return <section className="card"><Empty small icon="analytics" title={t('No history yet')} note={t('The line starts with the second reading.')} /></section>
  const word = wordOf(curve.metric)
  const say2 = (v: number) => say(v, word.unit)
  const steps = curve.ages.map((age, i) => ({ key: String(age), label: age ? t('Day {n}', { n: age }) : t('Day 0'), full: `${plainDay(curve.days[i], true)} · ${age ? tn(age, '{n} day later', '{n} days later') : t('the first day')}` }))
  const series: Series[] = [{ key: 'post', label: t('This post'), values: curve.values, color: 'var(--c1)' }, ...(curve.usual ? [{ key: 'usual', label: t('Usual post'), values: curve.usual, before: true }] : [])]
  return (
    <Figure
      title={t('{name} since going live', { name: word.label })}
      note={curve.usual ? t('Gray: the middle of up to {n} other posts of this account and format at the same age', { n: curve.n }) : t('Not enough other posts of this format to compare with')}
      legend={[{ label: t('This post'), color: 'var(--c1)', shape: 'line' }, ...(curve.usual ? [{ label: t('Usual post'), color: REST, shape: 'line' as const }] : [])]}
      table={
        <div className="an-scroll">
          <Table
            rows={curve.ages.map((age, i) => ({ age, i }))}
            id={(r) => String(r.age)}
            caption={word.label}
            columns={[
              { key: 'day', label: t('Day'), first: true, render: (r) => steps[r.i].full },
              { key: 'post', label: t('This post'), num: true, render: (r) => (curve.values[r.i] == null ? MISSING : say2(curve.values[r.i]!)) },
              ...(curve.usual ? [{ key: 'usual', label: t('Usual post'), num: true, render: (r: { i: number }) => (curve.usual![r.i] == null ? MISSING : say2(curve.usual![r.i]!)) }] : []),
            ]}
          />
        </div>
      }
    >
      <LineChart label={t('{name} since going live', { name: word.label })} steps={steps} series={series} format={say2} short={(v) => say(v, word.unit, true)} height={270} />
    </Figure>
  )
}

function About({ data }: { data: PostReport }) {
  const go = useGo()
  const can = useCan()
  const undo = useUndo()
  const { post, link, campaign } = data
  const line = (label: string, value: string, why?: string) => (
    <p className="an-side">
      <span>{label} {why && <Why label={label}>{why}</Why>}</span>
      <b className="mono">{value}</b>
    </p>
  )
  const amount = (key: MetricKey) => (campaign?.values[key] == null ? null : line(t(METRICS[key].label), say(campaign.values[key], METRICS[key].unit), t(METRICS[key].about)))
  return (
    <aside className="stack">
      <section className="card an-about">
        <Thumb media={post.cover} count={post.mediaCount} durationMs={post.durationMs} className="an-cover" />
        <div className="stack tight">
          <span className="an-account">
            <PlatformIcon platform={post.platform} />
            <strong className="clip">{post.handle}</strong>
          </span>
          {post.excerpt && <p className="an-excerpt">{post.excerpt}</p>}
          <small className="faint">{post.readAt ? t('Last read {when}', { when: ago(post.readAt) }) : t('Never read')}</small>
          {!!data.silent.length && <small className="faint">{t('{name} does not report: {list}.', { name: platformName(post.platform), list: data.silent.filter((k) => (POST_KEYS as string[]).includes(k)).map((k) => t(METRICS[k as MetricKey].label).toLowerCase()).join(', ') })}</small>}
        </div>
      </section>
      {!!data.typed.length && (
        <section className="card">
          <header className="card-head">
            <div className="grow">
              <h2>{t('Typed in')}</h2>
              <p>{t('{platform} did not report these numbers', { platform: platformName(post.platform) })}</p>
            </div>
          </header>
          <ul className="an-files">
            {data.typed.map((one) => (
              <li key={one.run}>
                <div className="grow">
                  <strong>{one.keys.map((k) => t(METRICS[k].label)).join(', ')}</strong>
                  <small>{t('Total until {day}', { day: plainDay(one.day) })} · {nameOf(one.by)}, {ago(one.at)}</small>
                </div>
                {can('create') && <Button small kind="plain" onClick={() => void undo({ id: one.run, typed: true })}>{t('Undo')}</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="card">
        <header className="card-head">
          <div className="grow">
            <h2>{t('Visits and orders')}</h2>
            {link && <p>{link.posts > 1 ? t('{label}, shared by {n} posts', { label: link.label, n: link.posts }) : link.label}</p>}
          </div>
        </header>
        {link?.handoffs != null ? (
          line(t(METRICS.handoffs.label), num(link.handoffs), t(METRICS.handoffs.about))
        ) : link ? (
          <>
            {line(t('Visits'), num(link.visits), t(METRICS.visits.about))}
            {line(t('Paid orders'), num(link.orders), t(METRICS.orders.about))}
            {line(t('Net sales'), say(link.net_sales, 'idr'), t(METRICS.net_sales.about))}
          </>
        ) : (
          <p className="faint an-small">{t('This post has no tracking link, so visits and orders cannot be told apart from others.')}</p>
        )}
      </section>
      {campaign && (
        <section className="card">
          <header className="card-head">
            <div className="grow">
              <h2><Link to={go(`/campaigns/${campaign.id}`)} className="an-link">{campaign.name}</Link></h2>
              <p>{t('The whole campaign since this post went live')}</p>
            </div>
            <MoreMenu small bare label={t('More for {name}', { name: campaign.name })} items={[{ label: t('Open campaign'), icon: 'campaigns', to: go(`/campaigns/${campaign.id}`) }, { label: t('Results of this campaign'), icon: 'analytics', to: go(`/analytics?campaign=${campaign.id}`) }]} />
          </header>
          {amount('visits')}
          {amount('orders')}
          {amount('new_customers')}
          {amount('net_sales')}
          {amount('cac')}
          {amount('contribution')}
          {Object.values(campaign.values).every((v) => v == null) && <p className="faint an-small">{t('No visits or orders are known for this campaign yet.')}</p>}
        </section>
      )}
    </aside>
  )
}
