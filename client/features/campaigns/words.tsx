import { useCallback, useState, type ReactNode } from 'react'
import { lang, t, tn } from '../../app/i18n.ts'
import { useCan } from '../../app/session.tsx'
import { Dot } from '../../ui/data.tsx'
import { Popover } from '../../ui/overlay.tsx'
import { today } from '../../ui/dates.tsx'
import { MISSING, num } from '../../../shared/money.ts'
import { dayLabel, daysBetween } from '../../../shared/time.ts'
import { PLATFORMS, isPlatform } from '../../../shared/platforms.ts'
import { phaseOf, type CampaignCard, type CampaignPageData, type Goal, type Note, type Phase, type Placement } from '../../../shared/campaigns.ts'
import type { MetricKey, Values } from '../../../shared/metrics.ts'
import { judge } from '../../../shared/overview.ts'
import { cut } from '../../../shared/text.ts'

export const goalName = (goal: Goal): string =>
  ({ sales: t('Sell more'), launch: t('Launch something new'), traffic: t('Bring visitors'), awareness: t('Get known'), retention: t('Bring customers back') })[goal]

export const placementName = (placement: Placement): string =>
  ({ bio: t('Bio'), post: t('Post'), story: t('Story'), live: t('Live stream'), ad: t('Ad'), creator: t('Creator'), whatsapp: t('WhatsApp message'), email: t('Email'), print: t('Print'), other: t('Somewhere else') })[placement]

/** 'Instagram story: es kopi', in the order that the language wants. */
export function linkName({ placement, platform, creative }: { placement: Placement; platform?: string; creative?: string }): string {
  const network = platform && isPlatform(platform) ? PLATFORMS[platform].name : ''
  const place = placementName(placement)
  const name = !network ? place : placement === 'other' ? network : lang() === 'id' ? `${place} ${network}` : `${network} ${place.toLowerCase()}`
  return cut(creative ? `${name}: ${creative}` : name, 80)
}

const TONE: Record<Phase, { tone?: 'mint' | 'amber' | 'cyan'; ring?: boolean; beat?: boolean }> = {
  draft: { ring: true },
  planned: { tone: 'cyan' },
  running: { tone: 'mint', beat: true },
  over: { tone: 'amber' },
  paused: { tone: 'amber', ring: true },
  ended: {},
}
export const phaseName = (phase: Phase): string =>
  ({ draft: t('Draft'), planned: t('Starts later'), running: t('Running'), over: t('Should have ended'), paused: t('Paused'), ended: t('Ended') })[phase]
export function State({ of }: { of: Pick<CampaignCard, 'status' | 'startsOn' | 'endsOn' | 'archived'> }) {
  const phase = phaseOf(of, today())
  return (
    <span className="state">
      <Dot {...TONE[phase]} />
      {of.archived ? t('Archived') : phaseName(phase)}
    </span>
  )
}

const day = (value: string) => dayLabel(value, lang(), today())
export function dates({ startsOn, endsOn }: Pick<CampaignCard, 'startsOn' | 'endsOn'>): string {
  if (startsOn && endsOn) return startsOn === endsOn ? day(startsOn) : `${day(startsOn)} – ${day(endsOn)}`
  if (startsOn) return startsOn > today() ? t('from {day}', { day: day(startsOn) }) : t('since {day}', { day: day(startsOn) })
  if (endsOn) return t('until {day}', { day: day(endsOn) })
  return t('No dates yet')
}
/** '12 days left', 'Starts in 3 days'. Empty when the dates say enough. */
export function countdown(c: CampaignCard): string {
  const now = today()
  const phase = phaseOf(c, now)
  if (phase === 'planned') return tn(daysBetween(now, c.startsOn!), 'Starts tomorrow', 'Starts in {n} days')
  if (phase === 'running' && c.endsOn) return c.endsOn === now ? t('Last day today') : tn(daysBetween(now, c.endsOn), '1 day left', '{n} days left')
  if (phase === 'over') return tn(daysBetween(c.endsOn!, now), 'Its last day was yesterday', 'Its last day was {n} days ago')
  return ''
}

export const say = (note: Note) => t(note.text, note.vars)

/** Why a number is not there. A dash without a reason makes people think that something is broken. */
export function reason(key: MetricKey, about: { links: number; fresh?: CampaignPageData['fresh']; spend?: number | null; orders?: number | null }): string {
  if (key === 'visits' || key === 'carts' || key === 'checkouts' || key === 'handoffs') return about.links ? t('The website has not reported any visits yet.') : t('This campaign has no tracking link yet.')
  if (!about.fresh || about.fresh.state === 'never') return t('Executive is not connected yet, so paid orders and costs are not known.')
  if (key === 'roas' || key === 'ad_spend' || key === 'contribution') return about.spend === 0 ? t('Nothing was spent on ads in this period.') : t('No ad spend is assigned to this campaign in Executive yet.')
  if (key === 'cost_per_order') return about.spend == null ? t('No ad spend is assigned to this campaign in Executive yet.') : t('There is no paid order in this period yet.')
  return t('Executive has not reported this yet.')
}

/** A dash that explains itself when somebody taps it. */
export function Missing({ why }: { why: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const close = useCallback(() => setAnchor(null), [])
  return (
    <>
      <button type="button" className="cp-missing" aria-label={t('Not known. Why?')} title={why} onClick={(e) => (e.stopPropagation(), setAnchor(anchor ? null : e.currentTarget))}>
        {MISSING}
      </button>
      {anchor && (
        <Popover anchor={anchor} close={close} label={t('Not known. Why?')}>
          <p className="soft cp-reason">{why}</p>
        </Popover>
      )}
    </>
  )
}
export const Value = ({ of, format = num, why }: { of: number | null | undefined; format?: (value: number) => string; why: string }): ReactNode => (of == null ? <Missing why={why} /> : format(of))

/** A ROAS that loses money is red and one below the goal amber, by the same rule as on the overview. */
export function roasTone(values: Values | undefined, goal: number | null): 'red' | 'amber' | undefined {
  const verdict = values && judge(values, false, goal).verdict
  return verdict === 'loses' ? 'red' : verdict === 'below' ? 'amber' : undefined
}

/** Whether this person may change campaigns. The server decides again. */
export const useWrite = () => useCan()('create')
