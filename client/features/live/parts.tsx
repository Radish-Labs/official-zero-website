import { useEffect, useState, type ReactNode } from 'react'
import { useAt, useBrandId, useCan } from '../../app/session.tsx'
import { refresh, useApi } from '../../app/api.ts'
import { lang, t } from '../../app/i18n.ts'
import { Button, Search, cx } from '../../ui/controls.tsx'
import { Dot, Empty, Ready } from '../../ui/data.tsx'
import { today } from '../../ui/dates.tsx'
import { DropZone, Thumb, useUploads } from '../../ui/media.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { LIVE_RULES, PHASE_LABEL, phaseOf, type LiveCard, type LivePhase, type LivePlatform } from '../../../shared/live.ts'
import { addDays, clockOf, dayLabel, dayOf, daysBetween, DAY, HOUR, MINUTE } from '../../../shared/time.ts'
import { duration } from '../../../shared/money.ts'
import type { Asset } from '../../../shared/types.ts'

type Tone = { tone?: 'red' | 'amber' | 'mint' | 'cyan'; beat?: boolean; ring?: boolean }
const TONE: Record<LivePhase, Tone> = {
  planned: { ring: true },
  prepared: { tone: 'cyan' },
  created: { tone: 'amber' },
  ready: { tone: 'cyan' },
  starting: { tone: 'cyan', beat: true },
  live: { tone: 'mint', beat: true },
  ending: { tone: 'amber', beat: true },
  running: { tone: 'mint', beat: true },
  overtime: { tone: 'amber', beat: true },
  over: { tone: 'amber' },
  ended: {},
  cancelled: { ring: true },
  failed: { tone: 'red' },
}
type Timed = Pick<LiveCard, 'state' | 'asked' | 'clock' | 'startsAt' | 'startedAt' | 'minutes' | 'endedAt'>
export function StateWord({ live, now, strong }: { live: Timed; now: number; strong?: boolean }) {
  const phase = phaseOf(live, now)
  return (
    <span className={cx('state', strong && 'lv-state')}>
      <Dot {...TONE[phase]} />
      {t(PHASE_LABEL[phase])}
    </span>
  )
}

export const Where = ({ live, name }: { live: Pick<LiveCard, 'platform' | 'handle' | 'platformName'>; name?: boolean }) => (
  <span className="lv-where">
    <PlatformIcon platform={live.platform} size={15} />
    <span className="clip">{name ? `${live.platformName} · ${live.handle}` : live.handle}</span>
  </span>
)

/** today, 19:00 · tomorrow, 19:00 · Sat 3 Jan, 19:00 */
export function whenLabel(ms: number, withTime = true): string {
  const day = dayOf(ms)
  const now = today()
  const time = clockOf(ms)
  if (day === now) return withTime ? t('today, {time}', { time }) : t('today')
  if (day === addDays(now, 1)) return withTime ? t('tomorrow, {time}', { time }) : t('tomorrow')
  if (day === addDays(now, -1)) return withTime ? t('yesterday, {time}', { time }) : t('yesterday')
  // The year only matters when it is far away.
  const label = dayLabel(day, lang(), Math.abs(daysBetween(day, now)) < 200 ? day : now, true)
  return withTime ? `${label}, ${time}` : label
}
export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** How long until something. Seconds only show in the last hour, when they matter. */
export function untilLabel(ms: number): string {
  if (ms <= 0) return '0:00'
  if (ms < HOUR) return duration(Math.floor(ms / 1000) * 1000)
  if (ms < DAY) return t('{h} h {m} min', { h: Math.floor(ms / HOUR), m: Math.floor((ms % HOUR) / MINUTE) })
  const days = Math.floor(ms / DAY)
  const hours = Math.floor((ms % DAY) / HOUR)
  return days < 3 && hours ? t(days === 1 ? '{n} day {h} h' : '{n} days {h} h', { n: days, h: hours }) : t(days === 1 ? '{n} day' : '{n} days', { n: days })
}
export const lengthLabel = (minutes: number) =>
  minutes === 1 ? t('1 minute') : minutes < 60 || minutes % 30 ? t('{n} minutes', { n: minutes }) : minutes === 60 ? t('1 hour') : t('{n} hours', { n: String(minutes / 60).replace('.', ',') })

/** The time now, every second while `fast`. */
export function useClock(fast: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), fast ? 1000 : 15_000)
    return () => clearInterval(timer)
  }, [fast])
  return now
}

/** Keeps the phone awake while a live runs, so that the rundown stays readable on the table. */
export function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let gone = false
    const hold = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock.request('screen').then(
        (got) => (gone ? void got.release() : (lock = got)),
        () => {},
      )
    }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', hold)
      void lock?.release().catch(() => {})
    }
  }, [on])
}

type Cover = LiveCard['cover']
export const CoverThumb = ({ cover, className, children }: { cover: Cover; className?: string; children?: ReactNode }) =>
  cover ? (
    <Thumb media={cover} className={cx('lv-cover', className)}>
      {children}
    </Thumb>
  ) : (
    <span className={cx('thumb lv-cover is-none', className)}>
      <Icon name="image" />
      {children}
    </span>
  )

/** One picture from the library, or a new one from this device. */
export function CoverPicker({ close, onPick }: { close: () => void; onPick: (cover: NonNullable<Cover>) => void }) {
  const at = useAt()
  const brand = useBrandId()
  const can = useCan()
  const [q, setQ] = useState('')
  const list = useApi<{ items: Asset[] }>(at(`/assets?kind=image${q.trim() ? '&q=' + encodeURIComponent(q.trim()) : ''}`), { keep: true })
  const pick = (asset: Asset) => (onPick({ assetId: asset.id, kind: asset.kind, thumb: asset.thumb }), close())
  const uploads = useUploads(brand, pick)
  return (
    <Dialog title={t('Choose a cover')} note={t('A wide picture looks best. Leave some room for the title.')} size="wide" close={close}>
      <div className="row wrap">
        <Search value={q} onChange={setQ} placeholder={t('Search the library')} className="grow" />
        {can('create') && <DropZone onFiles={(files) => void uploads.add(files.slice(0, 1))} accept="image/png,image/jpeg,image/webp" multiple={false} label={t('Upload a picture')} />}
      </div>
      {uploads.items.map((item) => (
        <p key={item.key} className={item.error ? 't-red' : 'soft'}>{item.error ?? t('Uploading {name}: {part}%', { name: item.name, part: Math.round(item.part * 100) })}</p>
      ))}
      <Ready of={list}>
        {({ items }) =>
          items.length ? (
            <div className="lv-pick">
              {items.map((asset) => (
                <button key={asset.id} type="button" onClick={() => pick(asset)} aria-label={asset.title}>
                  <Thumb media={{ assetId: asset.id, kind: asset.kind, thumb: asset.thumb }} alt={asset.alt} />
                  <span className="clip">{asset.title}</span>
                </button>
              ))}
            </div>
          ) : (
            <Empty small icon="image" title={q ? t('No picture with these words') : t('There are no pictures in the library yet')} />
          )
        }
      </Ready>
    </Dialog>
  )
}
export function CoverField({ cover, onChange, disabled }: { cover: Cover; onChange: (cover: Cover) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="field">
      <span className="label">{t('Cover')}</span>
      <div className="lv-coverfield">
        <CoverThumb cover={cover} />
        <div className="stack tight">
          <Button small icon="image" disabled={disabled} onClick={() => setOpen(true)}>{cover ? t('Change the picture') : t('Choose a picture')}</Button>
          {cover && !disabled && <Button small kind="plain" onClick={() => onChange(null)}>{t('Remove the picture')}</Button>}
        </div>
      </div>
      {open && <CoverPicker close={() => setOpen(false)} onPick={onChange} />}
    </div>
  )
}

/** 1.250 or 1250. null for an empty field, undefined for something that is no number. */
export function readCount(text: string): number | null | undefined {
  const plain = text.replace(/[\s.]/g, '')
  if (!plain) return null
  return /^\d{1,12}$/.test(plain) ? Number(plain) : undefined
}

/** What a platform can do from here, in one sentence. */
export const howLabel = (platform: LivePlatform) =>
  LIVE_RULES[platform].mode === 'api'
    ? t('You run it from here, with OBS on a computer.')
    : t('You go live in the {platform} app. Plan, checklist, clock and results are here.', { platform: LIVE_RULES[platform].name })

/** After a change: the list, the live and everything else that shows lives. */
export const renew = (at: (path: string) => string) => {
  refresh(at('/live'))
  refresh(at('/streams'))
  refresh(at('/overview'))
}
