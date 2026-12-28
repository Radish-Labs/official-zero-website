import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Page, Tool } from '../../app/shell.tsx'
import { api, send, useAction, useApi } from '../../app/api.ts'
import { useRead } from '../../app/read.ts'
import { Link, navigate, useQuery } from '../../app/router.tsx'
import { useAt, useCan, useGo, useMe } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, Check, CopyButton, IconButton, Segmented, cx } from '../../ui/controls.tsx'
import { Alert, Bone, Dot, Meter, Ready, Timeline, ago, nameOf } from '../../ui/data.tsx'
import { Confirm, Dialog, MoreMenu, Why, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { MomentField } from '../../ui/dates.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { Icon, type IconName } from '../../ui/icons.tsx'
import {
  ABILITIES, ABILITY_LABEL, KEYFRAME, LIVE_RULES, PRESETS, SIGNAL_FROM, isRunning, itemAt, nextStep, phaseOf,
  type Ability, type AutoCheck, type LiveEvent, type LiveFull, type LivePhase, type NextStep, type Shown,
} from '../../../shared/live.ts'
import { MISSING, num } from '../../../shared/money.ts'
import { HOUR, MINUTE, clockOf } from '../../../shared/time.ts'
import { Marked } from '../review/changes.tsx'
import '../review/review.css'
import { CoverThumb, StateWord, Where, howLabel, lengthLabel, renew, untilLabel, upper, useAwake, useClock, whenLabel } from './parts.tsx'
import { PlanForm } from './plan.tsx'
import { Results, ResultsForm, ViewersChart } from './results.tsx'

type Ask = 'make' | 'start' | 'end' | 'stopped' | 'cancel' | 'results' | 'edit' | null
const ASKS = ['make', 'start', 'results', 'edit'] as const
/** Everything that the public gets to see. */
const print = (live: LiveFull) => JSON.stringify([live.title, live.description, live.accountId, live.startsAt, live.minutes, live.privacy, live.cover?.assetId])
const newest = (live: LiveFull) => live.events.find((event) => event.kind === 'changed' || event.kind === 'moved')

export function LivePage({ id }: { id: string }) {
  const at = useAt()
  const go = useGo()
  const loaded = useApi<LiveFull>(at(`/live/${id}`))
  if (loaded.data) return <Loaded live={loaded.data} reload={loaded.reload} set={loaded.set} />
  return (
    <Page title={t('Live streams')} back={go('/live')}>
      <Ready of={loaded} wait={<div className="stack"><Bone height={190} borderRadius={20} /><Bone height={320} borderRadius={20} /></div>}>
        {() => null}
      </Ready>
    </Page>
  )
}

function Loaded({ live, reload, set }: { live: LiveFull; reload: () => Promise<void>; set: (live: LiveFull) => void }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const phone = usePhone()
  const [query, change] = useQuery()
  const [ask, open] = useState<Ask>(null)
  // A question keeps what it showed when it was opened. When somebody changes the live meanwhile, the server says so, and nobody says
  // yes to something that they never read.
  const [asked, setAsked] = useState(live)
  const setAsk = (next: Ask) => (setAsked(live), open(next))
  const me = useMe()
  const { base: read, theirs, seen } = useRead(live, print, (next) => { const by = newest(next)?.by; return by?.type === 'user' && by.id === me.id })
  // A question about the old words closes. The person looks at the new ones first.
  useEffect(() => {
    if (read) open((old) => (old === 'make' || old === 'start' ? null : old))
  }, [!!read]) // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setSpeed] = useSpeed(live)
  const phase = phaseOf(live, now)
  const running = isRunning(phase)
  const over = live.state === 'ended'
  useAwake(running)
  useEffect(() => setSpeed(running || Math.abs(live.startsAt - Date.now()) < HOUR), [running, live.startsAt, setSpeed])

  // A link such as “Go live” on the list opens the same question here.
  const wanted = query.get('do')
  useEffect(() => {
    if (!wanted) return
    if ((ASKS as readonly string[]).includes(wanted)) setAsk(wanted as Ask)
    change({ do: null })
  }, [wanted]) // eslint-disable-line react-hooks/exhaustive-deps

  // Around the time of a live the platform is asked every half minute, so the page looks more often than usual.
  const awake = live.mode === 'api' && (live.asked !== '' || ['created', 'ready', 'live'].includes(live.state)) && Math.abs(live.startsAt - now) < 12 * HOUR
  const pace = live.asked ? 0 : phase === 'live' || Math.abs(live.startsAt - now) < 2 * HOUR ? 8000 : 0
  useEffect(() => {
    if (!awake || !pace) return
    const timer = setInterval(() => !document.hidden && void reload(), pace)
    return () => clearInterval(timer)
  }, [awake, pace, reload])
  // While it starts or ends everybody watches this page, so it asks the platform every few seconds until the platform has confirmed.
  const turning = live.mode === 'api' && live.asked !== ''
  const latest = useRef(set)
  latest.current = set
  useEffect(() => {
    if (!turning) return
    let gone = false
    const look = async () => {
      if (document.hidden) return
      const next = await api<LiveFull>(at(`/live/${live.id}/look`), { body: { auto: true } }).catch(() => null)
      if (!gone && next) latest.current(next)
    }
    const timer = setInterval(look, 4000)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [turning, live.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const [act, busy] = useAction(async (path: string, body: unknown = {}, say: string = '') => {
    const next = await send<LiveFull>('POST', at(`/live/${live.id}/${path}`), body)
    set(next)
    setAsk(null)
    if (say) toast(say)
    renew(at)
    return next
  }, (error) => {
    toastError(error)
    // What the question showed is no longer true, so it closes and the page shows what is new.
    if (error.code === 'stale') open(null)
    if (error.status === 409) void reload()
  })

  const editable = can('create') && live.state !== 'cancelled'
  const name = { platform: live.platformName }
  const cancellable = ['planned', 'created', 'ready', 'failed'].includes(live.state) && !running && can(live.cancel)
  const menu: (MenuItem | false)[] = [
    live.watchUrl !== '' && { label: t('Open it at {platform}', name), icon: 'open', href: live.watchUrl },
    live.studioUrl !== '' && live.encoder?.made === true && { label: live.platform === 'youtube' ? t('Open YouTube Studio') : t('Open Live Producer'), icon: 'open', href: live.studioUrl },
    (phase === 'running' || phase === 'overtime') && can('create') && { label: t('We have not started yet'), note: t('Sets the clock back'), icon: 'undo', onClick: () => void act('clock/reset') },
    live.mode === 'api' && live.connection !== null && ['created', 'ready', 'live'].includes(live.state) && { label: t('Ask {platform} now', name), icon: 'refresh', onClick: () => void act('look') },
    over && editable && { label: t('Change title, host or rundown'), icon: 'edit', onClick: () => setAsk('edit') },
    cancellable && 'line',
    cancellable && { label: t('Cancel this live'), icon: 'close', danger: true, onClick: () => setAsk('cancel') },
  ]
  // The line belongs between two groups, not above a single entry.
  const items = menu.filter((item): item is MenuItem => !!item).filter((item, i) => item !== 'line' || i > 0)

  const sections: Record<string, ReactNode> = {
    results: over && <Results key="results" live={live} edit={can('create') ? () => setAsk('results') : undefined} read={live.mode === 'api' && live.clock !== 'person' && can('create') ? () => act('results/read', {}, t('The latest numbers are in.')) : undefined} busy={busy} />,
    chart: live.samples.length > 2 && <ViewersChart key="chart" live={live} />,
    rundown: <Rundown key="rundown" live={live} now={now} running={running} edit={editable ? () => setAsk('edit') : undefined} move={can('create') ? (step) => void act('step', { step }) : undefined} />,
    checks: !over && live.state !== 'cancelled' && !running && <Checklist key="checks" live={live} edit={editable ? () => setAsk('edit') : undefined} />,
    encoder: !over && live.state !== 'cancelled' && (live.mode === 'api' ? <Encoder key="encoder" live={live} now={now} /> : <InApp key="encoder" live={live} />),
    words: <Words key="words" live={live} />,
    platform: !over && live.state !== 'cancelled' && <Abilities key="platform" live={live} />,
    history: <History key="history" live={live} />,
  }
  const order = (keys: string[]) => keys.map((key) => sections[key])

  return (
    <Page
      title={phone ? t('Live stream') : live.title}
      name={live.title}
      back={go('/live')}
      actions={
        <>
          {editable && !over && <Tool icon="edit" label={t('Change')} onClick={() => setAsk('edit')} />}
          {items.length > 0 && <MoreMenu items={items} label={t('More')} />}
        </>
      }
    >
      <div className="stack">
        {phone && running && phase !== 'overtime' && <Strip live={live} now={now} />}
        {read && <Changed before={read} live={live} by={theirs ?? live} seen={seen} />}
        <Now live={live} now={now} phase={phase} busy={busy} ask={setAsk} act={act} set={(next) => (set(next), renew(at))} unread={read ? seen : undefined} />
        {phone ? (
          <div className="stack">{order(over ? ['results', 'chart', 'rundown', 'words', 'history'] : running ? ['rundown', 'chart', 'words', 'encoder', 'platform', 'history'] : ['checks', 'encoder', 'rundown', 'words', 'platform', 'history'])}</div>
        ) : (
          <div className="split is-main">
            <div className="stack">{order(running ? ['rundown', 'chart', 'words'] : ['results', 'chart', 'checks', 'rundown', 'words'])}</div>
            <div className="stack">{order(['encoder', 'platform', 'history'])}</div>
          </div>
        )}
      </div>

      {ask === 'make' && !read && live.connection && (
        <Confirm
          title={t(asked.state === 'failed' ? 'Make the live again?' : 'Make the live at {platform}?', name)}
          yes={t('Make the live')}
          busy={busy}
          close={() => setAsk(null)}
          onYes={() => void act('make', { version: asked.version }, t('{platform} has the live. The address and the key for OBS are ready.', name))}
        >
          <MakeNote live={asked} />
        </Confirm>
      )}
      {ask === 'start' && !read && <GoLive live={{ ...asked, ...asked.differs, signal: live.signal }} busy={busy} close={() => setAsk(null)} yes={(of) => void act('start', { title: of.title, accountId: of.accountId, privacy: of.privacy })} />}
      {ask === 'stopped' && <Stopped live={live} busy={busy} close={() => setAsk(null)} yes={(endedAt) => void act('clock', { on: false, ...(endedAt === undefined ? {} : { endedAt }) })} />}
      {ask === 'end' && (
        <Confirm
          title={t('End the live?')}
          note={t('It ends for everybody on {platform} at once. An ended live cannot start again.', name)}
          yes={t('End the live')}
          danger
          busy={busy}
          close={() => setAsk(null)}
          onYes={() => void act('end')}
        />
      )}
      {ask === 'cancel' && (
        // “Cancel” next to “Cancel this live” would be a riddle, so both answers have their own words.
        <Dialog
          title={t('Cancel this live?')}
          close={() => setAsk(null)}
          footer={
            <>
              <Button onClick={() => setAsk(null)}>{t('No, keep it')}</Button>
              <Button kind="danger" className="is-armed" busy={busy} onClick={() => void act('cancel', { version: asked.version }, t('The live is cancelled.'))}>{t('Yes, cancel it')}</Button>
            </>
          }
        >
          <p className="soft">
            {!live.encoder?.made
              ? t('The plan stays in the list as cancelled.')
              : live.platform === 'youtube' && live.privacy === 'public'
                ? t('It disappears from {platform}, too. People who set a reminder do not hear from us, so tell them with a post.', name)
                : t('It disappears from {platform}, too.', name)}
          </p>
        </Dialog>
      )}
      {ask === 'results' && <ResultsForm live={live} close={() => setAsk(null)} saved={(next) => (set(next), renew(at))} />}
      {ask === 'edit' && editable && <PlanForm live={live} close={() => setAsk(null)} done={(next) => (set(next), renew(at), navigate(go('/live/' + next.id), { replace: true }))} />}
    </Page>
  )
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Every second when it matters, otherwise four times a minute. */
function useSpeed(live: LiveFull): [number, (fast: boolean) => void] {
  const [fast, setFast] = useState(() => Math.abs(live.startsAt - Date.now()) < HOUR || !!(live.startedAt && !live.endedAt))
  return [useClock(fast), setFast]
}

/** What somebody else changed since this person read the plan. `by` is the version of that person. */
function Changed({ before, live, by, seen }: { before: LiveFull; live: LiveFull; by: LiveFull; seen: () => void }) {
  const last = newest(by)
  const when = (one: LiveFull) => `${upper(whenLabel(one.startsAt))} · ${lengthLabel(one.minutes)}`
  const rows: [string, string, string][] = [
    [t('Title'), before.title, live.title],
    [t('Description'), before.description, live.description],
    [t('Account'), `${before.platformName} · ${before.handle}`, `${live.platformName} · ${live.handle}`],
    [t('Day and time'), when(before), when(live)],
    [t('Who can watch'), t(PRIVACY[before.privacy]), t(PRIVACY[live.privacy])],
  ]
  return (
    <>
      <Alert tone="amber" title={t('This live changed while you were looking at it.')} action={<Button small onClick={seen}>{t('I have seen it')}</Button>}>
        {t('{name} saved a new version {when}. The changes are marked below.', { name: nameOf(last?.by), when: ago(last?.at ?? by.updatedAt) })}
      </Alert>
      <section className="card">
        <header className="card-head">
          <h2>{t('What changed just now')}</h2>
        </header>
        <dl className="rv-diff">
          {rows.filter(([, a, b]) => a !== b).map(([label, a, b]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd><Marked before={a} now={b} /></dd>
            </div>
          ))}
          {before.cover?.assetId !== live.cover?.assetId && (
            <div>
              <dt>{t('Cover')}</dt>
              <dd className="lv-swap"><CoverThumb cover={before.cover} /><Icon name="next" /><CoverThumb cover={live.cover} /></dd>
            </div>
          )}
        </dl>
      </section>
    </>
  )
}

/* ---- What happens now ---- */

/** On a phone the clock stays on top while the rundown scrolls. */
const Strip = ({ live, now }: { live: LiveFull; now: number }) => (
  <div className="lv-strip" role="timer">
    <StateWord live={live} now={now} strong />
    <strong>{untilLabel(Math.max(1000, now - (live.startedAt ?? now)))}</strong>
    <span>{live.viewers === null ? t('of {length}', { length: lengthLabel(live.minutes) }) : t('{n} watching', { n: num(live.viewers) })}</span>
  </div>
)

type Act = (path: string, body?: unknown, say?: string) => Promise<LiveFull | undefined>

/** `unread`: somebody else changed the live, and this says that the person has looked at it. Making it public waits for that. */
function Now({ live, now, phase, busy, ask, act, set, unread }: { live: LiveFull; now: number; phase: LivePhase; busy: boolean; ask: (ask: Ask) => void; act: Act; set: (live: LiveFull) => void; unread?: () => void }) {
  const can = useCan()
  const go = useGo()
  const approve = can('approve')
  const step = nextStep(live, now, { create: can('create'), approve, manage: can('manage') })
  const name = { platform: live.platformName }
  const running = isRunning(phase)
  const lookLate = async () => (await act('look'))?.state === 'created' && toast(t('{platform} does not receive a picture yet. Start the stream in OBS first.', name), { tone: 'info' })
  const main = ((): ReactNode => {
    if (unread && approve && ['make', 'again', 'start'].includes(step.key)) return <Button kind="main" tall onClick={unread}>{t('I have seen the changes')}</Button>
    switch (step.key) {
      case 'connect':
        return can('manage') ? <Button kind="main" tall icon="plug" to={go(`/live?setup=${live.platform}`)}>{t('Connect {platform}', name)}</Button> : null
      case 'make':
        return approve ? <Button kind="main" tall onClick={() => ask('make')}>{t('Make it at {platform}', name)}</Button> : null
      case 'again':
        return approve ? <Button kind="main" tall onClick={() => ask('make')}>{t('Make it again')}</Button> : null
      case 'encoder':
        return <Button kind="main" tall icon="refresh" busy={busy} onClick={() => void act('look')}>{t('Look for the picture')}</Button>
      case 'start':
        return approve ? <Button kind="main" tall icon="live" onClick={() => ask('start')}>{t('Go live')}</Button> : null
      case 'wait':
        return <Button tall icon="refresh" busy={busy} onClick={() => void act('look')}>{t('Ask {platform} now', name)}</Button>
      case 'end':
        return approve ? <Button kind="danger" tall onClick={() => ask('end')}>{t('End the live')}</Button> : null
      case 'begin':
        return can('create') ? <Button kind="main" tall icon="play" busy={busy} onClick={() => void act('clock', { on: true })}>{t('We have started')}</Button> : null
      case 'finish':
        // While the rundown runs, “Next step” is the main button. Towards the end this one is.
        return can('create') ? <Button kind={live.rundown.length > 1 && now - (live.startedAt ?? now) < (live.minutes - 5) * MINUTE ? undefined : 'main'} tall icon="check" busy={busy} onClick={() => void act('clock', { on: false })}>{t('We are done')}</Button> : null
      case 'stopped':
        return can('create') ? <Button kind="main" tall icon="check" onClick={() => ask('stopped')}>{t('We are done')}</Button> : null
      case 'late':
        return can('create') ? (
          <>
            <Button kind="main" tall onClick={() => ask('results')}>{t('Yes, write down the results')}</Button>
            {can(live.cancel) && <Button tall onClick={() => ask('cancel')}>{t('No, it did not')}</Button>}
            {/* Many lives begin much later than planned. As long as nobody has answered, this one still can. */}
            {live.mode === 'app' && <Button tall icon="play" busy={busy} onClick={() => void act('clock', { on: true })}>{t('We have started')}</Button>}
            {live.state === 'created' && <Button tall icon="refresh" busy={busy} onClick={() => void lookLate()}>{t('Look for the picture')}</Button>}
          </>
        ) : null
      case 'results':
        return can('create') ? <Button kind="main" tall onClick={() => ask('results')}>{t('Write down the results')}</Button> : null
      default:
        return null
    }
  })()
  const start = live.startedAt
  return (
    <section className={cx('card lv-now', running && phase !== 'overtime' && 'is-on', !live.cover && 'is-bare')} aria-label={t('What happens now')}>
      {live.cover && <CoverThumb cover={live.cover} />}
      <div className="lv-now-text">
        <h2 className="lv-now-title">{live.title}</h2>
        <p className="lv-over">
          <StateWord live={live} now={now} strong />
          {live.state === 'live' && live.checkedAt && <span className="faint">{t('{platform} said so {when}', { ...name, when: ago(live.checkedAt, now) })}</span>}
          {phase === 'running' && <span className="faint">{t('says your team')}</span>}
        </p>
        <p className="lv-meta">
          <Where live={live} name />
          <span>{upper(whenLabel(live.startsAt))}</span>
          <span>{lengthLabel(live.minutes)}</span>
          {live.host && <span>{t('Host: {name}', { name: live.host })}</span>}
          {live.privacy !== 'public' && <span className="t-amber">{t(PRIVACY[live.privacy])}</span>}
        </p>
        <p className="lv-step">{t(step.text, step.vars)}</p>
        {live.problem && step.key !== 'connect' && <Problem live={live} act={act} busy={busy} ask={ask} main={step.key} />}
        {live.differs && <Differs live={live} set={set} />}
        <div className="row wrap lv-now-do">
          {main}
          {running && live.watchUrl && <Button tall href={live.watchUrl} icon="open">{t('Watch')}</Button>}
        </div>
      </div>
      {live.state !== 'ended' && live.state !== 'cancelled' && (
        <div className="lv-count" role="timer">
          {running && start ? (
            <>
              <strong>{untilLabel(Math.max(1000, now - start))}</strong>
              <span>{phase === 'overtime' ? t('since the start') : t('on air of {length}', { length: lengthLabel(live.minutes) })}</span>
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
          {live.state === 'live' && (
            <dl className="lv-two">
              <div>
                <dt>{t('Watching')}</dt>
                <dd>{live.viewers === null ? MISSING : num(live.viewers)}</dd>
              </div>
              <div>
                <dt>{t('Most at once')}</dt>
                <dd>{live.peak === null ? MISSING : num(live.peak)}</dd>
              </div>
            </dl>
          )}
        </div>
      )}
      {live.encoder?.made && ['created', 'ready', 'live'].includes(live.state) && phase !== 'over' && (live.signal || (live.startsAt - now < SIGNAL_FROM && !(live.state === 'live' && live.problem))) && <Signal live={live} now={now} />}
    </section>
  )
}
export const PRIVACY = { public: 'Everybody can watch', unlisted: 'Only people with the link', private: 'Only people you invite' } as const

/** `main` is what the big button below already does, so that nothing is offered twice. */
function Problem({ live, act, busy, ask, main }: { live: LiveFull; act: Act; busy: boolean; ask: (ask: Ask) => void; main: NextStep['key'] }) {
  const can = useCan()
  const go = useGo()
  const { problem } = live
  if (!problem) return null
  const action =
    problem.fix === 'connect' ? (
      can('manage') && <Button small to={go(`/live?setup=${live.platform}`)}>{t('Connect again')}</Button>
    ) : problem.fix === 'look' && main !== 'wait' && main !== 'encoder' ? (
      <Button small busy={busy} onClick={() => void act('look')}>{t('Look now')}</Button>
    ) : problem.fix === 'studio' && live.studioUrl ? (
      <Button small href={live.studioUrl} icon="open">{live.platform === 'youtube' ? t('YouTube Studio') : t('Live Producer')}</Button>
    ) : problem.fix === 'create' && main !== 'make' && main !== 'again' && can('approve') && ['planned', 'failed'].includes(live.state) ? (
      <Button small onClick={() => ask('make')}>{t('Make it again')}</Button>
    ) : null
  return <Alert tone={live.state === 'failed' || live.state === 'live' ? 'red' : 'amber'} title={t(problem.text, problem.vars)} action={action || undefined} />
}

/** Somebody changed the live at the platform. Both sides show, and an approver decides which one counts. */
function Differs({ live, set }: { live: LiveFull; set: (live: LiveFull) => void }) {
  const at = useAt()
  const can = useCan()
  const theirs = live.differs!
  const name = { platform: live.platformName }
  const rows: [string, string][] = []
  if (theirs.title !== undefined) rows.push([t('Title'), theirs.title])
  if (theirs.startsAt !== undefined) rows.push([t('Start'), upper(whenLabel(theirs.startsAt))])
  if (theirs.privacy !== undefined) rows.push([t('Who can watch'), t(PRIVACY[theirs.privacy])])
  if (theirs.description !== undefined) rows.push([t('Description'), theirs.description || t('There is no description yet.')])
  const [save, busy] = useAction(async (to: Partial<Shown>, say: string) => {
    set(await send<LiveFull>('PATCH', at(`/live/${live.id}`), { version: live.version, ...to }))
    toast(say)
  }, toastError)
  const ours = Object.fromEntries(Object.keys(theirs).map((key) => [key, live[key as keyof Shown]]))
  return (
    <div className="alert is-amber lv-differs">
      <Icon name="alert" />
      <div>
        <strong>{t('Somebody changed this live at {platform}. This is what it says there:', name)}</strong>
        <dl>
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {can('approve') ? (
          <div className="row wrap">
            <Button small busy={busy} onClick={() => void save(theirs, t('The plan is now the same as at {platform}.', name))}>{t('Take that over')}</Button>
            <Button small busy={busy} onClick={() => void save(ours, t('{platform} shows the plan again.', name))}>{t('Send ours again')}</Button>
          </div>
        ) : (
          <p>{t('A reviewer or manager decides whether that counts or the plan.')}</p>
        )}
      </div>
    </div>
  )
}

const HEALTH = { good: ['mint', 'Picture and sound are good'], ok: ['cyan', 'Picture and sound are fine'], bad: ['amber', 'The platform reports a problem'], none: [undefined, 'No picture arrives'] } as const
function Signal({ live, now }: { live: LiveFull; now: number }) {
  const { health, signal } = live
  const [tone, word] = signal === false || !health ? (signal ? (['mint', 'The picture arrives'] as const) : HEALTH.none) : HEALTH[health.level]
  const size = signal && health?.height ? `${health.width ? `${health.width} × ` : ''}${health.height}${health.fps ? ` · ${health.fps} fps` : ''}` : ''
  return (
    <div className="lv-signal">
      <span className="state">
        <Dot tone={tone} ring={!tone} beat={!!signal && live.state === 'live'} />
        {t(word)}
      </span>
      {size && <span className="mono faint">{size}</span>}
      {live.checkedAt && <span className="faint push">{t('Checked {when}', { when: ago(live.checkedAt, now) })}</span>}
      {!!health?.issues.length && signal && (
        <ul>
          {health.issues.map((issue) => (
            <li key={issue.text + JSON.stringify(issue.vars ?? {})}>{t(issue.text, issue.vars)}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

const MakeNote = ({ live }: { live: LiveFull }) => (
  <div className="stack">
    <div className="lv-go">
      {live.cover && live.platform === 'youtube' && <CoverThumb cover={live.cover} />}
      <Facts live={live} quiet={live.platform === 'facebook'} />
    </div>
    <Said live={live} />
    <p className="soft">
      {live.platform === 'youtube'
        ? live.privacy === 'public'
          ? t('YouTube shows a page with title, cover and time. People can set a reminder. The picture only starts when you go live.')
          : live.privacy === 'unlisted'
            ? t('YouTube makes a page that only you and people with the link can see.')
            : t('YouTube makes a page that only you and the people you invite can see.')
        : t('Facebook makes a hidden preview. Nobody sees it until you go live. The address for OBS works for 24 hours.')}
    </p>
  </div>
)
/** What a person has to see before something becomes public: which live, which account, when and for whom. */
const Facts = ({ live, quiet }: { live: LiveFull; quiet?: boolean }) => (
  <span className="lv-facts">
    <b>{live.title}</b>
    <Where live={live} name />
    <span>{upper(whenLabel(live.startsAt))} · {lengthLabel(live.minutes)}</span>
    {!quiet && <span>{t(PRIVACY[live.privacy])}</span>}
  </span>
)
const Said = ({ live }: { live: LiveFull }) => <p className="lv-go-words" tabIndex={0}>{live.description || t('There is no description yet.')}</p>

/** The clock ran on because nobody pressed “We are done”. The planned end is the best guess, and the person knows better. */
function Stopped({ live, busy, close, yes }: { live: LiveFull; busy: boolean; close: () => void; yes: (endedAt?: number) => void }) {
  const start = live.startedAt ?? live.startsAt
  const [end, setEnd] = useState<number | null>(start + live.minutes * MINUTE)
  const wrong = end === null || end <= start || end > Date.now()
  return (
    <Dialog
      title={t('When did the live end?')}
      note={t('It started {when}. Nobody has pressed “We are done” yet.', { when: whenLabel(start) })}
      close={close}
      footer={
        <>
          <Button onClick={() => yes()} busy={busy}>{t('It ended just now')}</Button>
          <Button kind="main" busy={busy} disabled={wrong} onClick={() => yes(end!)}>{t('It ended at this time')}</Button>
        </>
      }
    >
      <MomentField label={t('Day and time in Jakarta')} value={end} onChange={setEnd} wrong={wrong ? t('Choose a time between the start of the live and now.') : null} />
    </Dialog>
  )
}

function GoLive({ live, busy, close, yes }: { live: LiveFull; busy: boolean; close: () => void; yes: (live: LiveFull) => void }) {
  const [sure, setSure] = useState(false)
  const name = { platform: live.platformName }
  const early = live.startsAt - Date.now() > 10 * MINUTE
  return (
    <Dialog
      title={t('Go live now?')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Not yet')}</Button>
          <Button kind="main" icon="live" disabled={!sure} busy={busy} onClick={() => yes(live)}>{t('Go live on {platform}', name)}</Button>
        </>
      }
    >
      <div className="lv-go">
        {live.cover && <CoverThumb cover={live.cover} />}
        <Facts live={live} />
      </div>
      <Said live={live} />
      {early && <Alert tone="amber" title={t('The live is planned for {when}. You are early.', { when: whenLabel(live.startsAt) })} />}
      {!live.signal && <Alert tone="amber" title={t('No picture arrives from OBS yet. {platform} says no until it does.', name)} />}
      <Check checked={sure} onChange={setSure}>
        {live.privacy === 'public'
          ? t('Title and account are right. From now on everybody can see and hear us.')
          : live.privacy === 'unlisted'
            ? t('Title and account are right. From now on people with the link can see and hear us.')
            : t('Title and account are right. From now on the people we invited can see and hear us.')}
      </Check>
    </Dialog>
  )
}

/* ---- Checklist ---- */

function Checklist({ live, edit }: { live: LiveFull; edit?: () => void }) {
  const at = useAt()
  const can = useCan()
  const page = useApi<LiveFull>(at(`/live/${live.id}`))
  const [tick] = useAction(async (item: string, done: boolean) => {
    // The tick shows at once. When the server says no, the real state comes back.
    page.set((old) => ({ ...old, checks: old.checks.map((c) => (c.id === item ? { ...c, done: done ? { by: { type: 'user', id: '', name: t('You') }, at: Date.now() } : null } : c)) }))
    try {
      page.set(await send<LiveFull>('POST', at(`/live/${live.id}/tick`), { item, done }))
      renew(at)
    } catch (error) {
      void page.reload()
      throw error
    }
  }, toastError)
  const done = live.auto.filter((c) => c.ok).length + live.checks.filter((c) => c.done).length
  const all = live.auto.length + live.checks.length
  return (
    <section className="card" id="checks">
      <header className="card-head">
        <h2>{t('Ready for the live')}</h2>
        <span className="push lv-ready">
          <Meter value={done} max={all} tone={done === all ? 'mint' : undefined} label={t('Checklist')} />
          {t('{done} of {all}', { done, all })}
        </span>
        {edit && <IconButton icon="edit" label={t('Change the checklist')} small bare onClick={edit} />}
      </header>
      <div className="lv-checks">
        <ul>
          {live.auto.map((check) => (
            <Auto key={check.key} check={check} />
          ))}
        </ul>
        <ul>
          {live.checks.map((item) => (
            <li key={item.id}>
              <Check checked={!!item.done} disabled={!can('create')} onChange={(on) => void tick(item.id, on)}>
                {t(item.text)}
                {item.done && <small>{t('{name}, {when}', { name: nameOf(item.done.by), when: ago(item.done.at) })}</small>}
              </Check>
            </li>
          ))}
          {!live.checks.length && <li className="faint">{t('No points of your own yet.')}</li>}
        </ul>
      </div>
    </section>
  )
}
function Auto({ check }: { check: AutoCheck }) {
  const word = check.ok ? t('Done') : check.ok === null ? t('Later') : check.soft ? t('Optional') : t('To do')
  return (
    <li className={cx('lv-auto', check.ok ? 'is-done' : check.ok === null || check.soft ? 'is-later' : 'is-open')}>
      <i aria-hidden="true">{check.ok && <Icon name="check" size={12} />}</i>
      <span>
        {t(check.label, check.vars)}
        {check.note && <small>{t(check.note, check.vars)}</small>}
      </span>
      <em>{word}</em>
    </li>
  )
}

/* ---- What goes into OBS ---- */

function Encoder({ live, now }: { live: LiveFull; now: number }) {
  const at = useAt()
  const can = useCan()
  const [quality, setQuality] = useState('0')
  const [open, setOpen] = useState<{ server: string; key: string; until: number | null } | null>(null)
  const [show, busy] = useAction(async () => {
    setOpen(await send('POST', at(`/live/${live.id}/key`)))
    renew(at)
  }, toastError)
  // The key does not stay on a screen that everybody in the studio can see.
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => setOpen(null), 2 * MINUTE)
    return () => clearTimeout(timer)
  }, [open])
  // Once the picture arrives, OBS has the key and nobody needs to see it any more.
  useEffect(() => {
    if (live.signal) setOpen(null)
  }, [live.signal])
  const preset = PRESETS[Number(quality)]
  const encoder = live.encoder!
  const name = { platform: live.platformName }
  const rows: [string, string][] = [
    [t('Resolution'), preset.size],
    [t('Frames per second'), String(preset.fps)],
    [t('Video bitrate'), `${num(preset.video)} Kbps`],
    [t('Audio bitrate'), `${preset.audio} Kbps`],
    [t('Keyframe interval'), t('{n} seconds', { n: KEYFRAME })],
    [t('Upload speed you need'), t('{n} Mbps or more', { n: preset.upload })],
  ]
  return (
    <section className="card" id="encoder">
      <header className="card-head">
        <h2>{t('Settings for OBS')}</h2>
        <Why label={t('What is OBS?')}>{t('OBS is a free program for the computer. It takes the camera and the microphone and sends them to {platform}. {platform} has no way to go live from this page alone.', name)}</Why>
      </header>
      {encoder.made ? (
        <div className="stack">
          <Secret label={t('Server')} value={open?.server || encoder.server} />
          <div className="lv-secret">
            <span className="label">{t('Stream key')}</span>
            <div>
              <code className={open ? undefined : 'is-hidden'}>{open ? open.key : '•••• •••• •••• ••••'}</code>
              {open ? (
                <>
                  <CopyButton text={open.key} small />
                  <Button small kind="plain" onClick={() => setOpen(null)}>{t('Hide')}</Button>
                </>
              ) : (
                can('approve') && <Button small icon="key" busy={busy} onClick={() => void show()}>{t('Show')}</Button>
              )}
            </div>
            <small>{can('approve') ? t('Whoever has this key can broadcast on this account. Never send it in a chat. We write down who looked at it.') : t('A reviewer or manager can show the key.')}</small>
          </div>
          {encoder.until !== null && (
            <p className={cx('lv-hint', encoder.until < live.startsAt + live.minutes * MINUTE && 't-amber')}>
              {now < encoder.until ? t('The address from {platform} works until {when}.', { ...name, when: whenLabel(encoder.until) }) : t('The address from {platform} has expired.', name)}
            </p>
          )}
        </div>
      ) : (
        <p className="lv-hint">{t('The address and the key show up here after the live is made at {platform}. You can enter the other settings now.', name)}</p>
      )}
      <div className="lv-presets">
        <Segmented value={quality} onChange={setQuality} label={t('Internet speed')} options={PRESETS.map((one, i) => ({ value: String(i), label: t(one.label) }))} />
        <dl className="lv-dl">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className="mono">{value}</dd>
            </div>
          ))}
        </dl>
        {live.state !== 'live' && <ol className="lv-steps">
          <li>{t('In OBS open Settings, then Stream, and choose “Custom”. Paste the server and the key.')}</li>
          <li>{t('In Output and Video enter the numbers above. Choose CBR and H.264.')}</li>
          <li>{t('Press “Start Streaming”. Only you see the picture until you go live here.')}</li>
        </ol>}
      </div>
    </section>
  )
}
function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div className="lv-secret">
      <span className="label">{label}</span>
      <div>
        <code>{value}</code>
        <CopyButton text={value} small />
      </div>
    </div>
  )
}

/** TikTok, Instagram and Shopee: a person does it in the app, and the page says so instead of showing dead buttons. */
function InApp({ live }: { live: LiveFull }) {
  const rule = LIVE_RULES[live.platform]
  return (
    <section className="card" id="encoder">
      <header className="card-head">
        <h2>{t('In the {platform} app', { platform: rule.name })}</h2>
      </header>
      <p className="lv-hint">{t('{platform} does not let this dashboard start a live. A person goes live in the app.', { platform: rule.name })}</p>
      <ol className="lv-steps">
        {rule.steps.map((step) => (
          <li key={step}>{t(step)}</li>
        ))}
      </ol>
      <p className="lv-hint">
        <b>{t('With OBS')}: </b>
        {t(rule.abilities.address.note)}
      </p>
    </section>
  )
}

/* ---- What works and what does not ---- */

const WORD: Record<Ability, { label: string; tone?: 'mint'; ring?: boolean }> = {
  yes: { label: 'From here', tone: 'mint' },
  hand: { label: 'By hand' },
  access: { label: 'Needs access', ring: true },
  no: { label: 'Not possible', ring: true },
}
function Abilities({ live }: { live: LiveFull }) {
  const rule = LIVE_RULES[live.platform]
  const [all, setAll] = useState(false)
  const groups = (Object.keys(WORD) as Ability[]).map((can) => ({ can, keys: ABILITIES.filter((key) => rule.abilities[key].can === can) })).filter((group) => group.keys.length)
  const Word = ({ can }: { can: Ability }) => (
    <span className={cx('state', can === 'no' && 'faint')}>
      <Dot tone={WORD[can].tone} ring={WORD[can].ring} />
      {t(WORD[can].label)}
    </span>
  )
  return (
    <section className="card">
      <header className="card-head">
        <h2>{t('What {platform} allows', { platform: rule.name })}</h2>
      </header>
      <p className="lv-hint">{howLabel(live.platform)}</p>
      {all ? (
        <ul className="lv-abilities">
          {ABILITIES.map((key) => (
            <li key={key}>
              <span>
                {t(ABILITY_LABEL[key])}
                {rule.abilities[key].note && <small>{t(rule.abilities[key].note)}</small>}
              </span>
              <Word can={rule.abilities[key].can} />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="lv-groups">
          {groups.map(({ can, keys }) => (
            <li key={can}>
              <Word can={can} />
              <span>{upper(keys.map((key) => lower(t(ABILITY_LABEL[key]))).join(', '))}</span>
            </li>
          ))}
        </ul>
      )}
      {all && (
        <div className="lv-needs">
          <h3>{t('Before the first live')}</h3>
          <ul>
            {rule.needs.map((need) => (
              <li key={need}>{t(need)}</li>
            ))}
          </ul>
        </div>
      )}
      <Button small kind="plain" className="lv-all" icon={all ? 'up' : 'down'} onClick={() => setAll(!all)}>{all ? t('Show less') : t('Show the details')}</Button>
    </section>
  )
}

/* ---- Rundown ---- */

function Rundown({ live, now, running, edit, move }: { live: LiveFull; now: number; running: boolean; edit?: () => void; move?: (step: number | null) => void }) {
  const { rundown } = live
  const minute = running && live.startedAt ? (now - live.startedAt) / MINUTE : -1
  const byClock = running ? Math.max(0, itemAt(rundown, minute)) : -1
  const current = running ? (live.step ? Math.min(live.step.n, rundown.length - 1) : byClock) : -1
  const from = rundown[current]
  const ends = rundown[current + 1]?.at ?? live.minutes
  const left = running && from ? ends - minute : 0
  if (!rundown.length)
    return (
      <section className="card">
        <header className="card-head"><h2>{t('Rundown')}</h2></header>
        <p className="lv-hint">{t('Write down what happens in which minute. During the live this page shows what comes now and what comes next.')}</p>
        {edit && <Button small icon="plus" onClick={edit}>{t('Write the rundown')}</Button>}
      </section>
    )
  return (
    <section className={cx('card lv-rundown', running && 'is-on')}>
      <header className="card-head">
        <h2>{t('Rundown')}</h2>
        {running && live.step ? (
          <p className="push">{t('Set by {name}', { name: nameOf(live.step.by) })}</p>
        ) : running ? (
          <p className="push">{t('Follows the clock')}</p>
        ) : (
          <p className="push">{tn(rundown.length, '{n} step', '{n} steps')}</p>
        )}
        {edit && !running && <IconButton icon="edit" label={t('Change the rundown')} small bare onClick={edit} />}
      </header>
      {running && from && (
        <div className="lv-current">
          <small>{t('Now')}</small>
          <strong aria-live="polite">{from.what}</strong>
          {from.sku && <span className="mono">{from.sku}</span>}
          <Meter value={Math.max(0, minute - from.at)} max={Math.max(1, ends - from.at)} tone={left < 0 ? 'amber' : undefined} label={t('Time for this step')} />
          <p>
            {left >= 0 ? (
              <span>{t('{time} left', { time: untilLabel(Math.max(1000, left * MINUTE)) })}</span>
            ) : (
              <span className="t-amber">{t('{time} behind the plan', { time: untilLabel(Math.max(1000, -left * MINUTE)) })}</span>
            )}
            {rundown[current + 1] && <span className="clip">{t('Next: {what}', { what: rundown[current + 1].what })}</span>}
          </p>
          {move && (
            <div className="row">
              <Button icon="back" disabled={current <= 0} onClick={() => move(current - 1)}>{t('Back')}</Button>
              <Button kind="main" icon="next" className="grow" disabled={current >= rundown.length - 1} onClick={() => move(current + 1)}>{t('Next step')}</Button>
              {live.step && <IconButton icon="clock" label={t('Follow the clock again')} onClick={() => move(null)} />}
            </div>
          )}
        </div>
      )}
      <ol className="lv-run">
        {rundown.map((item, i) => (
          <li key={i} className={cx(running && i < current && 'is-past', i === current && 'is-now')} aria-current={i === current ? 'step' : undefined}>
            <time>{running && live.startedAt ? clockOf(live.startedAt + item.at * MINUTE) : clockOf(live.startsAt + item.at * MINUTE)}</time>
            <i aria-hidden="true" />
            <span>
              {item.what}
              {item.sku && <small className="mono">{item.sku}</small>}
            </span>
            <em>{t('{n} min', { n: Math.max(0, (rundown[i + 1]?.at ?? live.minutes) - item.at) })}</em>
          </li>
        ))}
      </ol>
    </section>
  )
}

/* ---- Texts to copy, and what belongs to it ---- */

function Words({ live }: { live: LiveFull }) {
  const go = useGo()
  return (
    <section className="card">
      <header className="card-head">
        <h2>{t('Title and description')}</h2>
      </header>
      <div className="stack">
        <div className="lv-words">
          <p><b>{live.title}</b></p>
          <CopyButton text={live.title} small />
        </div>
        {live.description ? (
          <div className="lv-words">
            <p>{live.description}</p>
            <CopyButton text={live.description} small />
          </div>
        ) : (
          <p className="lv-hint">{t('There is no description yet.')}</p>
        )}
        {live.link && (
          <div className="lv-words">
            <p>
              <small>{t('Link for the comments and the description')}</small>
              <span className="mono">{live.link.url}</span>
            </p>
            <CopyButton text={live.link.url} small />
          </div>
        )}
        {live.campaign && (
          <p className="lv-hint">
            {t('Campaign')}: <Link to={go('/campaigns/' + live.campaign.id)} className="tap">{live.campaign.name}</Link>
          </p>
        )}
      </div>
    </section>
  )
}

/* ---- History ---- */

const TOLD: Record<string, [IconName, string]> = {
  planned: ['plus', 'Planned'],
  changed: ['edit', 'Changed'],
  moved: ['clock', 'Moved to {when}'],
  'sent-again': ['cloud', 'Sent the plan to {platform} again'],
  'make-asked': ['cloud', 'Asked {platform} to make the live'],
  created: ['check', '{platform} made the live'],
  refused: ['alert', '{platform} said no'],
  unsure: ['alert', '{platform} did not answer'],
  'not-made': ['alert', '{platform} did not make the live'],
  ready: ['video', 'The picture arrives'],
  lost: ['alert', 'The picture stopped'],
  'start-asked': ['live', 'Asked {platform} to go live'],
  live: ['live', '{platform} says: on air'],
  'end-asked': ['pause', 'Asked {platform} to end the live'],
  ended: ['check', '{platform} says: the live is over'],
  failed: ['alert', 'The live failed'],
  cancelled: ['close', 'Cancelled'],
  'key-shown': ['key', 'Looked at the stream key'],
  'clock-started': ['play', 'Said that the live has started'],
  'clock-ended': ['check', 'Said that the live is over'],
  'clock-reset': ['undo', 'Set the clock back'],
  'took-place': ['check', 'Said that the live took place'],
  results: ['analytics', 'Wrote down the results'],
}
const CHANGED: Record<string, string> = { title: 'title', description: 'description', host: 'host', rundown: 'rundown', minutes: 'length', cover_asset_id: 'cover', privacy: 'who can watch', checks: 'checklist', campaign_id: 'campaign', link_id: 'link', account_id: 'account' }
function History({ live }: { live: LiveFull }) {
  const [all, setAll] = useState(false)
  const events = all ? live.events : live.events.slice(0, 6)
  const body = (event: LiveEvent) => {
    if (event.kind === 'changed') return upper(((event.data?.what as string[]) ?? []).map((what) => CHANGED[what] && t(CHANGED[what])).filter(Boolean).join(', '))
    // What the platform wrote is shown as it is. Everything else is a sentence of ours.
    return event.kind === 'refused' ? event.note : undefined
  }
  return (
    <section className="card">
      <header className="card-head">
        <h2>{t('What happened')}</h2>
      </header>
      <Timeline
        items={events.map((event) => {
          const [icon, text] = TOLD[event.kind] ?? (['info', event.kind] as [IconName, string])
          return {
            key: event.id,
            icon,
            title: t(text, { platform: live.platformName, when: event.kind === 'moved' && typeof event.data?.to === 'number' ? whenLabel(event.data.to) : '' }),
            by: event.by.type === 'system' ? null : event.by,
            at: event.at,
            body: body(event) || undefined,
          }
        })}
      />
      {live.events.length > 6 && <Button small kind="plain" className="lv-all" onClick={() => setAll(!all)}>{all ? t('Show less') : t('Show everything')}</Button>}
    </section>
  )
}
