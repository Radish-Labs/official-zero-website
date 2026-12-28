import { useEffect, useState } from 'react'
import { Page, Tool } from '../../app/shell.tsx'
import type { PlaceProps } from '../../app/app.tsx'
import { api, useAction, useApi } from '../../app/api.ts'
import { Link, navigate, useQuery } from '../../app/router.tsx'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, cx } from '../../ui/controls.tsx'
import { Alert, Bone, Dot, Empty, Meter, Ready, Table, type Column } from '../../ui/data.tsx'
import { usePhone } from '../../ui/overlay.tsx'
import { toastError } from '../../ui/toast.tsx'
import { Icon } from '../../ui/icons.tsx'
import { hasResults, isRunning, nextStep, phaseOf, type LiveCard, type LiveFull } from '../../../shared/live.ts'
import { idrShort, num } from '../../../shared/money.ts'
import { isDay } from '../../../shared/time.ts'
import { CoverThumb, StateWord, Where, lengthLabel, untilLabel, upper, useClock, whenLabel } from './parts.tsx'
import { LivePage } from './detail.tsx'
import { PlanForm } from './plan.tsx'
import { ConnectionSheet, useConnectAnswer } from './connection.tsx'
import './live.css'

type List = { next: LiveFull | null; upcoming: LiveCard[]; past: LiveCard[]; more: boolean; accounts: number }

export default function Place({ rest }: PlaceProps) {
  return rest[0] ? <LivePage key={rest[0]} id={rest[0]} /> : <Lives />
}

function Lives() {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const [query, change] = useQuery()
  const list = useApi<List>(at('/live'))
  const phone = usePhone()
  useConnectAnswer()
  const plan = query.get('plan')
  const setup = query.get('setup')
  const mayPlan = can('create') && !!list.data?.accounts
  return (
    <Page
      title={phone ? t('Lives') : t('Live streams')}
      actions={
        <>
          <Tool icon="plug" label={t('Connections')} onClick={() => change({ setup: 'all' }, { push: true })} />
          {mayPlan && <Tool icon="plus" label={t('Plan a live')} main={list.data?.next !== null} onClick={() => change({ plan: '1' }, { push: true })} />}
        </>
      }
    >
      <Ready of={list} wait={<Waiting />}>
        {(data) =>
          !data.accounts ? (
            can('manage') ? (
              <Empty icon="live" title={t('Add the account first')} note={t('Lives work on YouTube, Facebook, TikTok, Instagram and Shopee. Add the account of this brand, then plan the first live.')}>
                <Button kind="main" to={go('/connections')}>{t('Add an account')}</Button>
              </Empty>
            ) : (
              <Empty icon="live" title={t('There is no account yet.')} note={t('Ask the brand manager to add the accounts.')} />
            )
          ) : !data.next && !data.past.length ? (
            <Empty icon="live" title={t('No live is planned yet')} note={t('Plan one with date, host and rundown. The checklist, the clock and the results come along.')}>
              {mayPlan && <Button kind="main" icon="plus" onClick={() => change({ plan: '1' }, { push: true })}>{t('Plan a live')}</Button>}
            </Empty>
          ) : (
            <div className="stack loose">
              {data.next ? (
                <Next live={data.next} />
              ) : (
                <Empty small icon="live" title={t('No live is planned')} note={t('The next one shows up here with a countdown.')}>
                  {mayPlan && <Button kind="main" icon="plus" onClick={() => change({ plan: '1' }, { push: true })}>{t('Plan a live')}</Button>}
                </Empty>
              )}
              <Upcoming lives={data.upcoming.filter((live) => live.id !== data.next?.id)} />
              <Past first={data.past} more={data.more} />
            </div>
          )
        }
      </Ready>
      {plan && mayPlan && <PlanForm day={isDay(plan) ? plan : undefined} close={() => change({ plan: null })} done={(live) => navigate(go('/live/' + live.id))} />}
      {setup && <ConnectionSheet close={() => change({ setup: null })} only={setup === 'youtube' || setup === 'facebook' ? setup : undefined} />}
    </Page>
  )
}

const Waiting = () => (
  <div className="stack loose" role="status" aria-label={t('Loading')}>
    <Bone height={210} borderRadius={20} />
    <Bone height={64} borderRadius={20} />
    <Bone height={64} borderRadius={20} />
  </div>
)

/** What the big button of the next live says. The live page asks again before anything goes out. */
function stepButton(live: LiveFull, key: string, can: ReturnType<typeof useCan>): { label: string; to: string } {
  const name = { platform: live.platformName }
  if (key === 'connect' && can('manage')) return { label: t('Connect {platform}', name), to: `/live?setup=${live.platform}` }
  if (key === 'make' && can('approve')) return { label: t('Make it at {platform}', name), to: `/live/${live.id}?do=make` }
  if (key === 'start' && can('approve')) return { label: t('Go live'), to: `/live/${live.id}?do=start` }
  if (key === 'results' && can('create')) return { label: t('Write down the results'), to: `/live/${live.id}?do=results` }
  if (key === 'checks' || key === 'early') return { label: t('Open the checklist'), to: `/live/${live.id}` }
  return { label: t('Open the live'), to: `/live/${live.id}` }
}

function Next({ live }: { live: LiveFull }) {
  const can = useCan()
  const go = useGo()
  const near = live.startsAt - Date.now() < 3_600_000
  const now = useClock(near)
  const phase = phaseOf(live, now)
  const step = nextStep(live, now, { create: can('create'), approve: can('approve'), manage: can('manage') })
  const running = isRunning(phase)
  const button = stepButton(live, step.key, can)
  return (
    <section className={cx('card lv-next', running && 'is-on')} aria-label={running ? t('On air now') : t('Next live')}>
      <Link to={go('/live/' + live.id)} className="lv-next-cover" aria-label={live.title} tabIndex={-1}>
        <CoverThumb cover={live.cover} />
      </Link>
      <div className="lv-next-text">
        <p className="lv-over">
          <StateWord live={live} now={now} strong />
        </p>
        <h2>
          <Link to={go('/live/' + live.id)} className="tap">{live.title}</Link>
        </h2>
        <p className="lv-meta">
          <Where live={live} />
          <span>{upper(whenLabel(live.startsAt))}</span>
          <span>{lengthLabel(live.minutes)}</span>
          {live.host && <span>{t('Host: {name}', { name: live.host })}</span>}
        </p>
        <p className="lv-step">{t(step.text, step.vars)}</p>
        <div className="row wrap">
          <Button kind="main" to={go(button.to)}>{button.label}</Button>
          {!running && live.ready.all > 0 && phase !== 'over' && (
            <span className="lv-ready">
              <Meter value={live.ready.done} max={live.ready.all} label={t('Checklist')} />
              {t('{done} of {all} ready', live.ready)}
            </span>
          )}
          {live.watchUrl && running && <Button href={live.watchUrl} icon="open">{t('Watch')}</Button>}
        </div>
      </div>
      <div className="lv-count" role="timer">
        {running ? (
          <>
            <strong>{untilLabel(Math.max(0, now - (live.startedAt ?? now)))}</strong>
            <span>{t(phase === 'overtime' ? 'since the start' : 'on air')}</span>
            {live.viewers !== null && <span>{t('{n} watching', { n: num(live.viewers) })}</span>}
          </>
        ) : now < live.startsAt ? (
          <>
            <strong>{untilLabel(live.startsAt - now)}</strong>
            <span>{t('until the start')}</span>
          </>
        ) : (
          <>
            <strong className="t-amber">{untilLabel(now - live.startsAt)}</strong>
            <span>{t('after the planned start')}</span>
          </>
        )}
      </div>
      {live.problem && <Alert tone="amber" title={t(live.problem.text, live.problem.vars)} />}
      {live.differs && <Alert tone="amber" title={t('Somebody changed this live at {platform}. Open it to see both sides.', { platform: live.platformName })} />}
    </section>
  )
}

function Upcoming({ lives }: { lives: LiveCard[] }) {
  const go = useGo()
  const now = useClock(false)
  if (!lives.length) return null
  return (
    <section className="stack">
      <header className="section-head">
        <h2>{t('Coming up')}</h2>
      </header>
      <ul className="lv-list">
        {lives.map((live) => (
          <li key={live.id}>
            <Link to={go('/live/' + live.id)} className="lv-row">
              <CoverThumb cover={live.cover} />
              <span className="lv-row-text">
                <strong className="clip">{live.title}</strong>
                <span className="lv-meta">
                  <Where live={live} />
                  {live.host && <span className="clip">{live.host}</span>}
                </span>
              </span>
              <span className="lv-row-when">
                <b>{upper(whenLabel(live.startsAt))}</b>
                <small>{lengthLabel(live.minutes)}</small>
              </span>
              <span className="lv-row-state">
                <StateWord live={live} now={now} />
                {live.state !== 'live' && <small>{t('{done} of {all} ready', live.ready)}</small>}
              </span>
              <Icon name="next" size={15} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Past({ first, more }: { first: LiveCard[]; more: boolean }) {
  const at = useAt()
  const go = useGo()
  const phone = usePhone()
  const now = useClock(false)
  const [rest, setRest] = useState<{ past: LiveCard[]; more: boolean }>({ past: [], more })
  // The first page loads again by itself. Older ones are only kept while the same first page is on top.
  const top = first.at(-1)?.id ?? ''
  useEffect(() => setRest({ past: [], more }), [top, more])
  const [load, busy] = useAction(async () => {
    const last = rest.past.at(-1) ?? first.at(-1)
    if (!last) return
    const next = await api<{ past: LiveCard[]; more: boolean }>(at(`/live/past?before=${last.id}`))
    setRest((old) => ({ past: [...old.past, ...next.past], more: next.more }))
  }, toastError)
  const rows = [...first, ...rest.past.filter((one) => !first.some((f) => f.id === one.id))]
  if (!rows.length) return null
  const value = (key: keyof LiveCard['results']) => (live: LiveCard) => live.results[key]?.value ?? null
  const missing = (live: LiveCard) => live.state === 'ended' && !hasResults(live.results)
  const state = (live: LiveCard) =>
    missing(live) ? (
      <span className="state">
        <Dot tone="amber" />
        {t('Results are missing')}
      </span>
    ) : (
      <StateWord live={live} now={now} />
    )
  if (phone)
    return (
      <section className="stack">
        <header className="section-head">
          <h2>{t('Past lives')}</h2>
        </header>
        <ul className="lv-list">
          {rows.map((live) => (
            <li key={live.id}>
              <Link to={go('/live/' + live.id)} className="lv-row">
                <CoverThumb cover={live.cover} />
                <span className="lv-row-text">
                  <strong className="clip">{live.title}</strong>
                  <span className="lv-meta">
                    <Where live={live} />
                  </span>
                </span>
                <span className="lv-row-when">
                  <small>{upper(whenLabel(live.startedAt ?? live.startsAt))}</small>
                  {state(live)}
                </span>
                {hasResults(live.results) && <span className="lv-row-state">{summary(live)}</span>}
              </Link>
            </li>
          ))}
        </ul>
        {rest.more && <Button onClick={() => void load()} busy={busy}>{t('Show older ones')}</Button>}
      </section>
    )
  const columns: Column<LiveCard>[] = [
    {
      key: 'live',
      label: t('Live stream'),
      first: true,
      render: (live) => (
        <span className="lv-cell">
          <CoverThumb cover={live.cover} />
          <span>
            <strong className="lines2">{live.title}</strong>
            <Where live={live} />
          </span>
        </span>
      ),
    },
    { key: 'when', label: t('Date'), render: (live) => upper(whenLabel(live.startedAt ?? live.startsAt)), sort: (live) => live.startsAt },
    { key: 'state', label: t('State'), render: state },
    {
      key: 'viewers',
      label: t('Viewers'),
      num: true,
      // YouTube and Facebook only say how often a live was watched, not by how many different people.
      render: (live) => (
        <>
          {num(value('live_viewers')(live) ?? value('views')(live))}
          {value('live_viewers')(live) === null && value('views')(live) !== null && <small>{t('views')}</small>}
        </>
      ),
      sort: (live) => value('live_viewers')(live) ?? value('views')(live),
    },
    { key: 'peak', label: t('Most at once'), num: true, render: (live) => num(value('live_peak')(live)), sort: value('live_peak') },
    { key: 'comments', label: t('Comments'), num: true, render: (live) => num(value('comments')(live)), sort: value('comments') },
    { key: 'orders', label: t('Orders'), num: true, why: t('What the platform says. It can include unpaid or cancelled orders.'), render: (live) => num(value('est_orders')(live)), sort: value('est_orders') },
    { key: 'sales', label: t('Sales'), num: true, why: t('What the platform says. This is not confirmed money.'), render: (live) => idrShort(value('est_sales')(live)), sort: value('est_sales') },
  ]
  return (
    <section className="stack">
      <header className="section-head">
        <h2>{t('Past lives')}</h2>
      </header>
      <div className="card lv-past">
        <Table rows={rows} columns={columns} id={(live) => live.id} onOpen={(live) => navigate(go('/live/' + live.id))} start={{ key: 'when' }} caption={t('Past lives')} />
      </div>
      {rest.more && <Button onClick={() => void load()} busy={busy} className="lv-more">{t('Show older ones')}</Button>}
    </section>
  )
}

/** The two or three numbers that people ask for first. */
function summary(live: LiveCard) {
  const { live_viewers: viewers, views, live_peak: peak, est_sales: sales } = live.results
  const parts = [
    viewers ? t('{n} viewers', { n: num(viewers.value) }) : views ? t('{n} views', { n: num(views.value) }) : '',
    peak ? t('{n} at once', { n: num(peak.value) }) : '',
    sales ? t('{amount} sales', { amount: idrShort(sales.value) }) : '',
  ]
  // The line may break between two numbers, not inside one.
  return <small>{parts.filter(Boolean).map((part) => part.replaceAll(' ', '\u00a0')).join(' · ')}</small>
}
