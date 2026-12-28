import { useEffect, useRef, useState } from 'react'
import { t, tn } from '../../app/i18n.ts'
import { refresh, send, useAction } from '../../app/api.ts'
import { navigate } from '../../app/router.tsx'
import { useAt, useGo } from '../../app/session.tsx'
import { Button, Chip, MoneyField, TextArea, TextField } from '../../ui/controls.tsx'
import { DayField, today } from '../../ui/dates.tsx'
import { Confirm, Sheet } from '../../ui/overlay.tsx'
import { Icon } from '../../ui/icons.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { GOALS, type CampaignFull, type CampaignPageData, type Goal, type TrackLink } from '../../../shared/campaigns.ts'
import { Destination, checkPlace, placeLabel, usePlaces, type Place } from './destination.tsx'
import { Sharing, countLinks, linksOf, type Spot } from './sharing.tsx'
import { CopyLines, copyAll } from './links.tsx'
import { goalName } from './words.tsx'
import { readWhatsApp } from '../../../shared/links.ts'

type Plan = { name: string; goal: Goal; startsOn: string | null; endsOn: string | null; budget: number | null; roas: string; brief: string }
const EMPTY: Plan = { name: '', goal: 'sales', startsOn: null, endsOn: null, budget: null, roas: '', brief: '' }
const readRoas = (text: string) => (text.trim() ? Number(text.trim().replace(',', '.')) : null)
const badRoas = (text: string) => {
  const value = readRoas(text)
  return value !== null && !(value >= 0.1 && value <= 100)
}
const bodyOf = (plan: Plan) => ({ name: plan.name.trim(), goal: plan.goal, startsOn: plan.startsOn, endsOn: plan.endsOn, budget: plan.budget, targetRoas: readRoas(plan.roas), brief: plan.brief })
/** `first` is the day that counts when no first day was chosen. */
const wrongDays = (plan: Plan, first: string | null = null) => !!plan.endsOn && (plan.startsOn ?? first ?? '') > plan.endsOn

function PlanFields({ plan, change, tried, all }: { plan: Plan; change: (next: Partial<Plan>) => void; tried: boolean; all?: boolean }) {
  const [more, setMore] = useState(!!all)
  const first = all ? null : today()
  return (
    <div className="stack loose">
      <TextField label={t('Name')} value={plan.name} maxLength={80} onChange={(name) => change({ name })} placeholder={t('For example: Ramadan without sugar')} autoFocus={!all} wrong={tried && plan.name.trim().length < 2 ? t('Give the campaign a name.') : null} />
      <div className="field">
        <span className="label">{t('What should it do?')}</span>
        <div className="chips" role="radiogroup" aria-label={t('What should it do?')}>
          {GOALS.map((goal) => (
            <Chip key={goal} pressed={plan.goal === goal} onClick={() => change({ goal })}>{goalName(goal)}</Chip>
          ))}
        </div>
      </div>
      <div className="cp-two">
        <DayField label={t('First day')} value={plan.startsOn} onChange={(startsOn) => change({ startsOn })} empty={all ? t('Not decided') : t('Today')} />
        <DayField label={t('Last day')} value={plan.endsOn} onChange={(endsOn) => change({ endsOn })} min={plan.startsOn ?? first ?? undefined} empty={t('Open end')} wrong={wrongDays(plan, first) ? t('The last day is before the first day.') : null} />
      </div>
      <MoneyField label={t('Budget')} value={plan.budget} onChange={(budget) => change({ budget })} placeholder={t('For example 5 jt')} hint={t('A plan to compare with. Nothing is paid or bought from here.')} />
      {more ? (
        <>
          <TextField label={t('Target ROAS')} value={plan.roas} onChange={(roas) => change({ roas })} inputMode="decimal" placeholder={t('For example 3')} hint={t('3 means: Rp3 of confirmed sales for each rupiah of ads.')} wrong={badRoas(plan.roas) ? t('Write the target as a number between 0,1 and 100.') : null} />
          <TextArea label={t('What is it about?')} value={plan.brief} maxLength={4000} onChange={(brief) => change({ brief })} hint={t('Only for the team.')} />
        </>
      ) : (
        <Button kind="plain" icon="plus" className="cp-start" onClick={() => setMore(true)}>{t('Target and notes')}</Button>
      )}
    </div>
  )
}

const Steps = ({ now, names, open, go }: { now: number; names: string[]; open: number; go: (step: number) => void }) => (
  <ol className="cp-steps" aria-label={t('Steps')}>
    {names.map((name, i) => (
      <li key={name} className={i === now ? 'is-now' : i < now ? 'is-done' : ''}>
        <button type="button" disabled={i > open} aria-current={i === now ? 'step' : undefined} onClick={() => go(i)}>
          <i>{i < now ? <Icon name="check" /> : i + 1}</i>
          <span>{name}</span>
        </button>
      </li>
    ))}
  </ol>
)

/** Three calm steps, and at the end every link is there to copy. */
export function Builder({ close }: { close: () => void }) {
  const at = useAt()
  const go = useGo()
  const places = usePlaces()
  const [step, setStep] = useState(0)
  const [plan, setPlan] = useState(EMPTY)
  const [place, setPlace] = useState<Place | null>(null)
  const [spots, setSpots] = useState<Spot[]>([])
  const [tried, setTried] = useState(false)
  const [asking, setAsking] = useState(false)
  const [made, setMade] = useState<CampaignPageData | null>(null)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    body.current?.closest('.sheet-body')?.scrollTo({ top: 0 })
    setTried(false)
  }, [step, made])

  const planOk = plan.name.trim().length >= 2 && !wrongDays(plan, today()) && !badRoas(plan.roas)
  const placeOk = checkPlace(place, places.data).ok
  const [create, busy] = useAction(async (start: boolean) => {
    const page = await send<CampaignPageData>('POST', at('/campaigns'), { ...bodyOf(plan), landing: placeOk ? place : null, links: placeOk ? linksOf(spots) : [], start })
    refresh(at('/campaigns'))
    refresh(at('/links'))
    if (page.links.length) setMade(page)
    else (toast(start ? t('Campaign created') : t('Draft saved')), navigate(go(`/campaigns/${page.campaign.id}`)))
  }, toastError)

  const touched = plan.name.trim() !== '' || !!place || spots.length > 0
  const leave = () => (made || !touched ? close() : setAsking(true))
  const next = () => {
    if (step === 0 && !planOk) return setTried(true)
    if (step === 1 && !placeOk) return setTried(true)
    if (step === 2) return void create(true)
    setStep(step + 1)
  }
  const count = countLinks(spots)
  const later = !!plan.startsOn && plan.startsOn > today()

  if (made)
    return (
      <Sheet
        wide
        tall
        title={t('Your links are ready')}
        note={`${made.campaign.name} · ${made.campaign.code}`}
        close={() => navigate(go(`/campaigns/${made.campaign.id}`))}
        footer={
          <>
            <Button icon="copy" onClick={() => void copyAll(made.links)}>{t('Copy all')}</Button>
            <Button kind="main" to={go(`/campaigns/${made.campaign.id}`)}>{t('Open the campaign')}</Button>
          </>
        }
      >
        <div ref={body} className="stack">
          <p className="soft">{t('Use each link only in its own place. That is how you can see later which place worked.')}</p>
          <CopyLines links={made.links} campaign={made.campaign.code} />
        </div>
      </Sheet>
    )

  return (
    <Sheet
      wide
      tall
      title={t('New campaign')}
      close={leave}
      footer={
        <>
          {step > 0 && <Button kind="plain" className="cp-back" onClick={() => setStep(step - 1)}>{t('Back')}</Button>}
          {planOk && <Button kind="plain" busy={busy} onClick={() => void create(false)}>{t('Save as draft')}</Button>}
          <Button kind="main" busy={busy && step === 2} onClick={next}>
            {step < 2 ? t('Next') : count ? tn(count, 'Create with 1 link', 'Create with {n} links') : t('Create without links')}
          </Button>
        </>
      }
    >
      <div ref={body} className="stack loose">
        <Steps now={step} names={[t('The plan'), t('Where people land'), t('Where you share it')]} open={planOk ? (placeOk ? 2 : 1) : 0} go={setStep} />
        {step === 0 && <PlanFields plan={plan} change={(change) => setPlan({ ...plan, ...change })} tried={tried} />}
        {step === 1 && (
          <>
            <Destination value={place} onChange={setPlace} />
            {tried && !placeOk && <p className="t-red cp-small" role="alert">{t('Choose where people land.')}</p>}
          </>
        )}
        {step === 2 && (
          <>
            <Sharing spots={spots} onChange={setSpots} to={placeLabel(place, places.data)} />
            {later && <p className="faint cp-small">{t('The links work right away, also before the first day.')}</p>}
          </>
        )}
      </div>
      {asking && <Confirm title={t('Close without saving?')} note={t('What you filled in will be lost.')} yes={t('Close')} danger onYes={close} close={() => setAsking(false)} />}
    </Sheet>
  )
}

/** The same fields again for a campaign that exists. */
export function EditCampaign({ campaign: c, close, done }: { campaign: CampaignFull; close: () => void; done: (page: CampaignPageData) => void }) {
  const at = useAt()
  const [first] = useState<Plan>({ name: c.name, goal: c.goal, startsOn: c.startsOn, endsOn: c.endsOn, budget: c.budget, roas: c.targetRoas == null ? '' : String(c.targetRoas).replace('.', ','), brief: c.brief })
  const [plan, setPlan] = useState(first)
  const wa = c.landing?.kind === 'whatsapp' ? readWhatsApp(c.landing.url) : null
  const [place, setPlace] = useState<Place | null>(!c.landing ? null : c.pageId ? { kind: 'page', pageId: c.pageId } : wa ? { kind: 'whatsapp', phone: wa.phone, message: wa.message } : { kind: c.landing.kind, url: c.landing.url })
  const [moved, setMoved] = useState(false)
  const [tried, setTried] = useState(false)
  const places = usePlaces()
  const placeOk = checkPlace(place, places.data).ok
  const ok = plan.name.trim().length >= 2 && !wrongDays(plan) && !badRoas(plan.roas) && (!moved || placeOk)
  const [save, busy] = useAction(async () => {
    // Only what changed since the form was opened is sent, so two people can work on different things.
    const old: Record<string, unknown> = bodyOf(first)
    const changed = Object.fromEntries(Object.entries(bodyOf(plan)).filter(([name, value]) => value !== old[name]))
    done(await send<CampaignPageData>('PATCH', at(`/campaigns/${c.id}`), { version: c.version, ...changed, ...(moved ? { landing: place } : {}) }))
    toast(t('Saved'))
    close()
  }, toastError)
  return (
    <Sheet
      title={t('Edit campaign')}
      note={c.code}
      close={close}
      footer={
        <>
          <Button kind="plain" onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} onClick={() => (ok ? void save() : setTried(true))}>{t('Save')}</Button>
        </>
      }
    >
      <div className="stack loose">
        <PlanFields all plan={plan} change={(change) => setPlan({ ...plan, ...change })} tried={tried} />
        <section className="stack tight">
          <h3 className="cp-label">{t('Where new links lead')}</h3>
          <p className="faint cp-small">{t('Links that you already shared stay as they are.')}</p>
          <Destination value={place} onChange={(next) => (setPlace(next), setMoved(true))} />
          {tried && moved && !placeOk && <p className="t-red cp-small" role="alert">{t('Choose where people land.')}</p>}
        </section>
      </div>
    </Sheet>
  )
}

/** More links for a campaign that exists. */
export function AddLinks({ campaign, close, done }: { campaign: CampaignFull; close: () => void; done: () => void }) {
  const at = useAt()
  const places = usePlaces()
  const [spots, setSpots] = useState<Spot[]>([])
  const [place, setPlace] = useState<Place | null>(null)
  const [made, setMade] = useState<TrackLink[] | null>(null)
  const usual = campaign.landing
  const ready = !!usual || checkPlace(place, places.data).ok
  const [create, busy] = useAction(async () => {
    const links = linksOf(spots).map((link) => ('to' in link || usual ? link : { ...link, to: place }))
    const result = await send<{ links: TrackLink[] }>('POST', at(`/campaigns/${campaign.id}/links`), { links })
    refresh(at('/links'))
    done()
    setMade(result.links)
  }, toastError)
  const count = countLinks(spots)
  if (made)
    return (
      <Sheet wide title={t('Your links are ready')} note={campaign.name} close={close} footer={<><Button icon="copy" onClick={() => void copyAll(made)}>{t('Copy all')}</Button><Button kind="main" onClick={close}>{t('Done')}</Button></>}>
        <CopyLines links={made} campaign={campaign.code} />
      </Sheet>
    )
  return (
    <Sheet
      wide
      tall
      title={t('New links')}
      note={campaign.name}
      close={close}
      footer={
        <>
          <Button kind="plain" onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!count || !ready} onClick={() => void create()}>{count ? tn(count, 'Create 1 link', 'Create {n} links') : t('Create links')}</Button>
        </>
      }
    >
      <div className="stack loose">
        {usual ? (
          <p className="soft">{t('People land on {place}. You can choose another place for a single link in its menu.', { place: usual.title.includes('/') || usual.kind !== 'url' ? usual.title : t('Home page') })}</p>
        ) : (
          <section className="stack tight">
            <h3 className="cp-label">{t('Where people land')}</h3>
            <Destination value={place} onChange={setPlace} />
          </section>
        )}
        <Sharing spots={spots} onChange={setSpots} to={usual?.title ?? placeLabel(place, places.data)} />
      </div>
    </Sheet>
  )
}
