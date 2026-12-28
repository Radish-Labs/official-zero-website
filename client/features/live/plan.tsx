import { useMemo, useState } from 'react'
import { send, useAction, useApi } from '../../app/api.ts'
import { useAt, useCan } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, IconButton, Segmented, Select, TextArea, TextField, cx } from '../../ui/controls.tsx'
import { Alert, Bone, Empty, Ready } from '../../ui/data.tsx'
import { MomentField, today } from '../../ui/dates.tsx'
import { Confirm, Sheet } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { LIVE_RULES, type LiveFull, type LivePlatform, type LivePrivacy } from '../../../shared/live.ts'
import { HOUR, addDays, at as momentOf, type Day } from '../../../shared/time.ts'
import { CoverField, howLabel, lengthLabel, renew, upper, whenLabel } from './parts.tsx'

type Options = {
  accounts: { id: string; platform: LivePlatform; handle: string; mode: 'api' | 'app'; connected: boolean; trouble: string }[]
  without: string[]
  campaigns: { id: string; code: string; name: string }[]
  links: { id: string; campaignId: string; label: string; url: string }[]
  hosts: string[]
}
type Step = { at: string; what: string; sku: string }
type Draft = {
  accountId: string
  title: string
  description: string
  startsAt: number | null
  minutes: number
  host: string
  campaignId: string
  linkId: string
  cover: LiveFull['cover']
  privacy: LivePrivacy
  rundown: Step[]
  /** null: the usual list of the platform. */
  checks: string[] | null
}
const LENGTHS = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720]

/** This evening at seven, or tomorrow when it is too late for that. */
const usual = (day?: Day) => {
  const evening = momentOf(day ?? today(), '19:00')
  if (evening > Date.now() + HOUR) return evening
  // Somebody who chose today means today: the next full hour, as long as there is one.
  const soon = Math.ceil((Date.now() + HOUR / 2) / HOUR) * HOUR
  return day === today() && soon < momentOf(addDays(today(), 1), '00:00') ? soon : momentOf(addDays(today(), 1), '19:00')
}
const fromLive = (live: LiveFull): Draft => ({
  accountId: live.accountId,
  title: live.title,
  description: live.description,
  startsAt: live.startsAt,
  minutes: live.minutes,
  host: live.host,
  campaignId: live.campaign?.id ?? '',
  linkId: live.linkId ?? '',
  cover: live.cover,
  privacy: live.privacy,
  rundown: live.rundown.map((item) => ({ at: String(item.at), what: item.what, sku: item.sku })),
  checks: live.checks.map((item) => item.text),
})

export function PlanForm({ live, day, close, done }: { live?: LiveFull; day?: Day; close: () => void; done: (live: LiveFull) => void }) {
  const at = useAt()
  const options = useApi<Options>(at('/live/options'))
  const [first] = useState<Draft>(() =>
    live ? fromLive(live) : { accountId: '', title: '', description: '', startsAt: usual(day), minutes: 60, host: '', campaignId: '', linkId: '', cover: null, privacy: 'public', rundown: [], checks: null },
  )
  const [draft, setDraft] = useState(first)
  const [leaving, setLeaving] = useState(false)
  const [tried, setTried] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((old) => ({ ...old, [key]: value }))
  const dirty = JSON.stringify(draft) !== JSON.stringify(first)
  const leave = () => (dirty ? setLeaving(true) : close())

  const accounts = options.data?.accounts ?? []
  const accountId = draft.accountId || (accounts.length === 1 ? accounts[0].id : '')
  const platform = accounts.find((one) => one.id === accountId)?.platform ?? live?.platform
  const rule = platform ? LIVE_RULES[platform] : null
  const wrong = {
    account: !accountId ? t('Choose where the live runs.') : null,
    title: !draft.title.trim() ? t('Write a title.') : rule && [...draft.title.trim()].length > rule.title ? t('This title is too long for {platform}.', { platform: rule.name }) : platform === 'youtube' && /[<>]/.test(draft.title) ? t('YouTube does not accept < and > in a title.') : null,
    start: draft.startsAt === null ? t('Choose a day and a time.') : draft.startsAt !== first.startsAt && draft.startsAt <= Date.now() ? t('Choose a time in the future.') : null,
    length: rule?.longest && draft.minutes > rule.longest ? t('A live on {platform} can last {max} minutes at most.', { platform: rule.name, max: rule.longest }) : null,
    description: rule && [...draft.description.trim()].length > rule.description ? t('This description is too long for {platform}.', { platform: rule.name }) : platform === 'youtube' && /[<>]/.test(draft.description) ? t('YouTube does not accept < and > in a description.') : null,
    rundown: draft.rundown.some((step) => step.what.trim() && !/^\d{1,3}$/.test(step.at.trim())) ? t('Each step needs a minute, for example 15.') : null,
  }
  const bad = Object.values(wrong).some(Boolean)

  const [save, busy] = useAction(async () => {
    setTried(true)
    if (bad) {
      requestAnimationFrame(() => document.querySelector('.lv-plan [role=alert], .lv-plan .wrong')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
      return
    }
    const input: Record<string, unknown> = {
      accountId,
      title: draft.title,
      description: draft.description,
      startsAt: draft.startsAt,
      minutes: draft.minutes,
      host: draft.host,
      campaignId: draft.campaignId || null,
      linkId: draft.linkId || null,
      coverId: draft.cover?.assetId ?? null,
      privacy: rule?.privacy.includes(draft.privacy) ? draft.privacy : 'public',
      rundown: draft.rundown.filter((step) => step.what.trim()).map((step) => ({ at: Number(step.at), what: step.what, sku: step.sku })),
      ...(draft.checks ? { checks: draft.checks.filter((text) => text.trim()) } : {}),
    }
    if (live) {
      // Only what changed since the form was opened is sent, so two people can work on different things.
      const old = first
      const same: [string, boolean][] = [
        ['accountId', accountId === old.accountId], ['title', draft.title === old.title], ['description', draft.description === old.description], ['startsAt', draft.startsAt === old.startsAt], ['minutes', draft.minutes === old.minutes],
        ['host', draft.host === old.host], ['campaignId', draft.campaignId === old.campaignId], ['linkId', draft.linkId === old.linkId], ['coverId', draft.cover?.assetId === old.cover?.assetId], ['privacy', draft.privacy === old.privacy],
        ['rundown', JSON.stringify(draft.rundown) === JSON.stringify(old.rundown)], ['checks', JSON.stringify(draft.checks) === JSON.stringify(old.checks)],
      ]
      for (const [key, unchanged] of same) if (unchanged) delete input[key]
    }
    const next = live ? await send<LiveFull>('PATCH', at(`/live/${live.id}`), { version: live.version, ...input }) : await send<LiveFull>('POST', at('/live'), input)
    renew(at)
    toast(live ? t('Saved.') : t('The live is planned.'))
    close()
    done(next)
  }, (error) => {
    toastError(error)
    // What was written stays, and the page behind it shows what the other person changed. After that saving works.
    if (error.code === 'stale') renew(at)
  })

  return (
    <Sheet
      title={live ? t('Change the live') : t('Plan a live')}
      close={leave}
      wide
      tall
      className="lv-plan"
      footer={
        <>
          <Button onClick={leave}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} onClick={() => void save()}>{live ? t('Save') : t('Plan the live')}</Button>
        </>
      }
    >
      <Ready of={options} wait={<div className="stack"><Bone height={52} /><Bone height={52} /><Bone height={120} /></div>}>
        {(data) => (data.accounts.length ? <Fields {...{ live, draft, set, wrong, data, platform, accountId }} shown={tried} /> : <Empty small icon="live" title={t('Add the account first')} note={t('Lives work on YouTube, Facebook, TikTok, Instagram and Shopee. Add the account of this brand, then plan the first live.')} />)}
      </Ready>
      {leaving && <Confirm title={t('Leave without saving?')} note={t('What you wrote here is lost.')} yes={t('Leave')} danger close={() => setLeaving(false)} onYes={close} />}
    </Sheet>
  )
}

type FieldsProps = {
  live?: LiveFull
  draft: Draft
  set: <K extends keyof Draft>(key: K, value: Draft[K]) => void
  wrong: Record<'account' | 'title' | 'start' | 'length' | 'description' | 'rundown', string | null>
  data: Options
  platform?: LivePlatform
  accountId: string
  shown: boolean
}
function Fields({ live, draft, set, wrong, data, platform, accountId, shown }: FieldsProps) {
  const can = useCan()
  const rule = platform ? LIVE_RULES[platform] : null
  const account = data.accounts.find((one) => one.id === accountId)
  const over = !!live && (live.state === 'ended' || !!live.endedAt)
  const running = !!live && !over && (live.state === 'live' || !!live.startedAt)
  // At YouTube and Facebook these words are public already, so only somebody who may approve changes them.
  const there = !!live && ['created', 'ready', 'live'].includes(live.state)
  // While YouTube is asked for the live, nobody changes what was sent. Otherwise it would not be found again after a lost answer.
  const asking = live?.asked === 'create'
  const words = asking || (there && !can('approve'))
  const time = words || over || running
  const say = (text: string | null) => (shown ? text : null)
  const links = useMemo(() => data.links.filter((link) => !draft.campaignId || link.campaignId === draft.campaignId), [data.links, draft.campaignId])
  const checks = draft.checks ?? rule?.checks ?? []
  const lengths = [...new Set([...LENGTHS.filter((n) => !rule?.longest || n <= rule.longest), draft.minutes])].sort((a, b) => a - b)
  return (
    <div className="stack loose">
      <div className="field">
        <span className="label">{t('Where')}</span>
        {live && (live.state !== 'planned' || live.startedAt) ? (
          <p className="lv-where"><PlatformIcon platform={live.platform} size={16} /> {live.platformName} · {live.handle}</p>
        ) : (
          <div className="lv-choices" role="group" aria-label={t('Where')}>
            {data.accounts.map((one) => (
              <button key={one.id} type="button" className="chip" aria-pressed={one.id === accountId} onClick={() => set('accountId', one.id)}>
                <PlatformIcon platform={one.platform} size={15} />
                <span>{LIVE_RULES[one.platform].name}</span>
                <small>{one.handle}</small>
              </button>
            ))}
          </div>
        )}
        {say(wrong.account) ? <span className="wrong" role="alert">{wrong.account}</span> : platform && <span className="hint">{howLabel(platform)}{account?.mode === 'api' && !account.connected ? ` ${t('{platform} is not connected yet. You can plan now and connect it later.', { platform: rule!.name })}` : ''}</span>}
      </div>

      {words && <Alert title={t(asking ? 'We are asking {platform} for this live right now. Title, description, time, privacy and cover can change again in a few minutes.' : '{platform} shows this live already. A reviewer or manager changes title, description, time, cover and privacy.', { platform: live!.platformName })} />}

      <div className="lv-form">
        <TextField className="is-full" label={t('Title')} value={draft.title} disabled={words} wrong={say(wrong.title)} count={rule ? `${[...draft.title.trim()].length}/${rule.title}` : undefined} onChange={(value) => set('title', value)} placeholder={t('For example: Live bareng ahli gizi')} data-autofocus={live ? undefined : true} />
        <div>
          {time ? (
            <TextField label={t('Day and time in Jakarta')} value={draft.startsAt ? upper(whenLabel(draft.startsAt)) : ''} disabled onChange={() => {}} hint={over ? t('The live is over, so its time stays as it was.') : undefined} />
          ) : (
            <MomentField label={t('Day and time in Jakarta')} value={draft.startsAt} min={Date.now()} wrong={say(wrong.start)} slots={['12:00', '16:00', '19:00', '20:00']} onChange={(value) => set('startsAt', value)} />
          )}
        </div>
        <Select label={t('Length')} value={String(draft.minutes)} disabled={time} wrong={wrong.length} onChange={(value) => set('minutes', Number(value))} options={lengths.map((n) => ({ value: String(n), label: lengthLabel(n) }))} />
        <div>
          <TextField label={t('Host')} value={draft.host} onChange={(value) => set('host', value)} maxLength={80} list="lv-hosts" placeholder={t('Who is on camera')} />
          <datalist id="lv-hosts">
            {data.hosts.map((host) => (
              <option key={host} value={host} />
            ))}
          </datalist>
        </div>
        <Select
          label={t('Campaign')}
          value={draft.campaignId}
          empty={t('No campaign')}
          onChange={(value) => (set('campaignId', value), value && draft.linkId && !data.links.some((l) => l.id === draft.linkId && l.campaignId === value) && set('linkId', ''))}
          options={data.campaigns.map((one) => ({ value: one.id, label: one.name }))}
        />
        <div className="is-full">
          <CoverField cover={draft.cover} disabled={words || running || over} onChange={(cover) => set('cover', cover)} />
          {platform === 'facebook' && <p className="lv-hint">{t('Facebook takes its own picture out of the live. This cover only shows here.')}</p>}
          {platform === 'youtube' && draft.cover && <p className="lv-hint">{t('YouTube accepts JPG and PNG up to 2 MB.')}</p>}
        </div>
        <TextArea
          className="is-full"
          label={t('Description')}
          value={draft.description}
          disabled={words}
          rows={4}
          wrong={wrong.description}
          count={rule ? `${[...draft.description.trim()].length}/${rule.description}` : undefined}
          onChange={(value) => set('description', value)}
          placeholder={t('What people see and learn, the offer, and the link')}
        />
        {links.length > 0 && (
          <Select className="is-full" label={t('Link that counts visits and orders')} value={draft.linkId} empty={t('No link')} onChange={(value) => set('linkId', value)} options={links.map((link) => ({ value: link.id, label: `${link.label} · ${link.url.replace(/^https?:\/\//, '')}` }))} />
        )}
        {rule && rule.privacy.length > 1 && (
          <div className="field is-full">
            <span className="label">{t('Who can watch')}</span>
            <Segmented
              label={t('Who can watch')}
              value={draft.privacy}
              onChange={(value) => !words && !over && !running && set('privacy', value)}
              options={rule.privacy.map((one) => ({ value: one, label: t({ public: 'Everybody', unlisted: 'With the link', private: 'Only invited' }[one]) }))}
            />
          </div>
        )}
      </div>

      <RundownEditor steps={draft.rundown} minutes={draft.minutes} wrong={wrong.rundown} onChange={(rundown) => set('rundown', rundown)} />
      {!over && <ChecksEditor checks={checks} onChange={(next) => set('checks', next)} />}
    </div>
  )
}

/** What happens in which minute. The order follows the minutes when it is saved. */
function RundownEditor({ steps, minutes, wrong, onChange }: { steps: Step[]; minutes: number; wrong: string | null; onChange: (steps: Step[]) => void }) {
  const change = (i: number, part: Partial<Step>) => onChange(steps.map((step, n) => (n === i ? { ...step, ...part } : step)))
  const add = () => {
    const last = Number(steps.at(-1)?.at ?? -10)
    onChange([...steps, { at: String(steps.length ? Math.min(minutes - 1, (Number.isFinite(last) ? last : 0) + 10) : 0), what: '', sku: '' }])
  }
  const example = () => {
    const part = (share: number) => String(Math.round((minutes * share) / 5) * 5)
    onChange([
      { at: '0', what: t('Say hello and tell what is coming'), sku: '' },
      { at: part(0.1), what: t('Show the first product and try it'), sku: '' },
      { at: part(0.4), what: t('Answer questions from the comments'), sku: '' },
      { at: part(0.6), what: t('Show the offer and how to order'), sku: '' },
      { at: String(Math.max(0, minutes - 5)), what: t('Repeat the offer and say goodbye'), sku: '' },
    ])
  }
  return (
    <section className="stack">
      <header className="section-head">
        <h2>{t('Rundown')}</h2>
        <p>{t('What happens in which minute')}</p>
      </header>
      {steps.length > 0 && (
        <ol className="lv-edit">
          <li className="lv-edit-head" aria-hidden="true">
            <span>{t('Minute')}</span>
            <span>{t('What happens')}</span>
            <span>{t('Product')}</span>
          </li>
          {steps.map((step, i) => (
            <li key={i}>
              <input className={cx('input mono', wrong && !/^\d{1,3}$/.test(step.at.trim()) && 'is-wrong')} inputMode="numeric" maxLength={3} value={step.at} aria-label={t('Minute')} onChange={(e) => change(i, { at: e.target.value })} />
              <textarea className="area" rows={1} value={step.what} maxLength={200} aria-label={t('What happens')} placeholder={t('What happens')} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} onChange={(e) => change(i, { what: e.target.value.replace(/\s*\n\s*/g, ' ') })} />
              <input className="input" value={step.sku} maxLength={40} aria-label={t('Product')} placeholder={t('Product')} onChange={(e) => change(i, { sku: e.target.value })} />
              <IconButton icon="close" label={t('Remove this step')} bare onClick={() => onChange(steps.filter((_, n) => n !== i))} />
            </li>
          ))}
        </ol>
      )}
      {wrong && <span className="wrong" role="alert">{wrong}</span>}
      <div className="row wrap">
        <Button small icon="plus" disabled={steps.length >= 60} onClick={add}>{t('Add a step')}</Button>
        {!steps.length && <Button small kind="plain" onClick={example}>{t('Start with an example')}</Button>}
      </div>
    </section>
  )
}

function ChecksEditor({ checks, onChange }: { checks: string[]; onChange: (checks: string[]) => void }) {
  return (
    <section className="stack">
      <header className="section-head">
        <h2>{t('Checklist')}</h2>
        <p>{t('What somebody ticks off before the live')}</p>
      </header>
      {checks.length > 0 && (
        <ul className="lv-edit is-checks">
          {checks.map((text, i) => (
            <li key={i}>
              <input className="input" value={t(text)} maxLength={120} aria-label={t('Point {n}', { n: i + 1 })} onChange={(e) => onChange(checks.map((one, n) => (n === i ? e.target.value : one)))} />
              <IconButton icon="close" label={t('Remove this point')} bare onClick={() => onChange(checks.filter((_, n) => n !== i))} />
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <Button small icon="plus" disabled={checks.length >= 30} onClick={() => onChange([...checks, ''])}>{t('Add a point')}</Button>
      </div>
    </section>
  )
}
