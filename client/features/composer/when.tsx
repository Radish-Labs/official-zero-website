import { useEffect } from 'react'
import { DayField } from '../../ui/dates.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { Dot } from '../../ui/data.tsx'
import { useApi } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { MINUTE, at as momentAt, clockOf, dayOf, type Day } from '../../../shared/time.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import type { PostCard } from '../../../shared/posts.ts'
import type { Account } from '../../../shared/types.ts'
import { gather, slotsOf, startMoment, usualMoment, type Checked, type Draft } from '../../../shared/compose.ts'
import { Remarks, accountName, platformNames } from './bits.tsx'

/** What is already planned on a day. Empty until the calendar answers, and also when it cannot. */
function useDay(when: number | null): PostCard[] {
  const at = useAt()
  const day = when === null ? null : dayOf(when)
  return useApi<{ posts: PostCard[] }>(day ? at(`/board?from=${day}&to=${day}`) : null).data?.posts.filter((post) => post.scheduledAt !== null) ?? []
}

/** A day, and beside it the time in Jakarta as soon as there is a day. */
export function Moment({ label, value, min, onDay, onTime, timeless }: { label?: string; value: number | null; min: number; onDay: (day: Day | null) => void; onTime: (moment: number) => void; timeless?: boolean }) {
  const day = value === null ? null : dayOf(value)
  return (
    <div className="cmp-when">
      <DayField label={label} value={day} empty={t('No date yet')} min={dayOf(min)} onChange={onDay} />
      {day && !timeless && <input className="input mono" type="time" aria-label={t('Time in Jakarta')} value={clockOf(value!)} onChange={(event) => event.target.value && onTime(momentAt(day, event.target.value))} />}
    </div>
  )
}

/** Day and time in Jakarta, with the usual times of the chosen accounts as one-press choices, or no date at all. `checked` holds what each of `accounts` gets. */
export function When({ draft, setDraft, checked, accounts, now, touched, setTouched, postId, label }: { draft: Draft; setDraft: (change: (draft: Draft) => Draft) => void; checked: Checked[]; accounts: Account[]; now: number; touched: boolean; setTouched: (touched: boolean) => void; postId?: string; label: string }) {
  const { when } = draft.shared
  const targets = checked.map((one) => one.target)
  const planned = useDay(when).filter((post) => post.id !== postId)
  const slots = slotsOf(targets)
  const differ = targets.length > 1 && new Set(targets.map((one) => one.slots.join())).size > 1 && slots.length > 1
  const clock = when === null ? null : clockOf(when)
  const set = (next: number | null, usual = false) => setDraft((old) => ({ ...old, usual, shared: { ...old.shared, when: next } }))
  const clashes = checked.filter(({ target, version }) => version.when !== null && planned.some((post) => post.accountId === target.id && Math.abs(post.scheduledAt! - version.when!) < 30 * MINUTE))
  // Until somebody picks a time, it is the first usual time of the first account that nothing else uses.
  const first = targets[0]
  const day = when === null ? null : dayOf(when)
  const busy = planned.filter((post) => post.accountId === first?.id).map((post) => post.scheduledAt!)
  useEffect(() => {
    if (touched || !day || !first || draft.usual) return
    const free = startMoment(day, [first], Date.now(), busy)
    if (free !== null && free !== when) set(free)
  }, [touched, day, first?.id, busy.join()])
  return (
    <div className="stack tight" data-spot="when">
      <Moment
        label={label}
        value={when}
        min={now}
        timeless={draft.usual}
        onDay={(next) => set(next === null ? null : touched && clock ? momentAt(next, clock) : (startMoment(next, targets, now) ?? now), draft.usual)}
        onTime={(moment) => (setTouched(true), set(moment))}
      />
      {when !== null && slots.length > 0 && (
        <div className="chips" role="group" aria-label={t('Usual times')}>
          {slots.map((slot) => {
            const users = targets.filter((one) => one.slots.includes(slot))
            const moment = momentAt(dayOf(when), slot)
            return (
              <button key={slot} type="button" className="chip" disabled={moment <= now} aria-pressed={!draft.usual && slot === clock} title={t('Usual time of {platforms}', { platforms: platformNames(users) })} onClick={() => (setTouched(true), set(moment))}>
                <b>{slot}</b>
                {differ && [...new Set(users.map((one) => one.platform))].map((platform) => <PlatformIcon key={platform} platform={platform} size={12} />)}
              </button>
            )
          })}
          {differ && (
            <button type="button" className="chip" aria-pressed={draft.usual} onClick={() => set(when, !draft.usual)}>
              {t('Each at its usual time')}
            </button>
          )}
        </div>
      )}
      {draft.usual && when !== null && (
        <p className="cmp-clocks">
          {accounts.map((one, i) => {
            const moment = checked[i].version.when
            const name = accountName(one, accounts)
            return (
              <span key={one.id} title={usualMoment(dayOf(when), one.slots, now, { near: when }) === null ? t('This account has no usual time.') : undefined}>
                <PlatformIcon platform={one.platform} size={13} />
                <span className={name === one.platformName ? 'sr' : 'soft'}>{name} </span>
                <span className="mono">{moment === null ? '–' : clockOf(moment)}</span>
              </span>
            )
          })}
        </p>
      )}
      <Remarks list={gather(checked, 'when')} checked={checked} all={checked.length} />
      {clashes.length > 0 && (
        <ul className="cmp-remarks">
          <li>
            <Dot tone="amber" />
            <span>
              {clashes.length === 1
                ? t('{platform} already has a post around {time} that day.', { platform: PLATFORMS[clashes[0].target.platform].name, time: clockOf(clashes[0].version.when!) })
                : t('{platforms} already have a post around that time.', { platforms: platformNames(clashes.map((one) => one.target)) })}
            </span>
          </li>
        </ul>
      )}
    </div>
  )
}
