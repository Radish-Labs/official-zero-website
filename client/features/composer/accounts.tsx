import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button, Select, cx } from '../../ui/controls.tsx'
import { PublicArea, PublicField } from '../../ui/public.tsx'
import { MoreMenu, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { t } from '../../app/i18n.ts'
import type { Account } from '../../../shared/types.ts'
import { PLATFORMS, lengthOn, showsTitle, takesComment } from '../../../shared/platforms.ts'
import { optionsOf } from '../../../shared/publish.ts'
import { at as momentAt, clockOf } from '../../../shared/time.ts'
import { blocks, type MediaItem } from '../../../shared/posts.ts'
import { ONLY_VIDEOS, adapt, canTake, formatChoices, gather, isMissing, ownParts, shareAgain, startMoment, titleFrom, type Checked, type Draft, type Fix, type FormatChoice, type Own, type Part, type Spot, type Target } from '../../../shared/compose.ts'
import { Counters, Label, Remarks, ownWords } from './bits.tsx'
import { Files } from './files.tsx'
import { OptionsDialog, OptionsLine } from './options.tsx'
import { Moment } from './when.tsx'

/** 'Instagram', or 'Instagram · zfit.id' when the brand has two of them. */
export const accountName = (account: Pick<Account, 'platform' | 'platformName' | 'handle'>, all: Pick<Account, 'platform'>[]) =>
  all.filter((one) => one.platform === account.platform).length > 1 ? `${account.platformName} · ${account.handle}` : account.platformName

export function AccountChips({ accounts, chosen, media, onChange, wrong }: { accounts: Account[]; chosen: string[]; media: MediaItem[]; onChange: (ids: string[]) => void; wrong?: string | null }) {
  const id = useId()
  // Photos cannot go to YouTube, so “All” means every account that has a place for these files.
  const fits = accounts.filter((one) => canTake(one.platform, media))
  const full = fits.length > 0 && fits.every((one) => chosen.includes(one.id))
  return (
    <div className="stack tight">
      <Label
        action={
          accounts.length > 2 && (
            <Button kind="plain" small className="push tap" onClick={() => onChange(full ? [] : accounts.filter((one) => fits.includes(one) || chosen.includes(one.id)).map((one) => one.id))}>
              {full ? t('Choose none') : t('All')}
            </Button>
          )
        }
      >
        {t('Where it goes')}
      </Label>
      <div className="chips" role="group" aria-label={t('Where it goes')} aria-describedby={wrong ? id : undefined}>
        {accounts.map((account) => (
          <button
            key={account.id}
            type="button"
            className={cx('chip', !fits.includes(account) && 'cmp-unfit')}
            title={fits.includes(account) ? account.handle : t(ONLY_VIDEOS, { platform: account.platformName })}
            aria-pressed={chosen.includes(account.id)}
            onClick={() => onChange(chosen.includes(account.id) ? chosen.filter((one) => one !== account.id) : [...chosen, account.id])}
          >
            <PlatformIcon platform={account.platform} />
            {accountName(account, accounts)}
          </button>
        ))}
      </div>
      {wrong && (
        <span className="cmp-wrong" id={id} role="alert">
          {wrong}
        </span>
      )}
    </div>
  )
}

const NEEDS: Record<Exclude<FormatChoice['needs'], ''>, string> = { video: 'needs a video', photo: 'needs photos', several: 'needs more files', one: 'takes one file', none: 'takes no files' }

type RowProps = {
  account: Account
  accounts: Account[]
  checked: Checked
  draft: Draft
  setDraft: (change: (draft: Draft) => Draft) => void
  now: number
  /** Somebody pressed Send, so parts that are still missing are said out loud. */
  asked: boolean
  /** The only account of a post that exists: its fields are the form itself. */
  alone?: boolean
  /** Several accounts need a title, so each can have its own. */
  ownTitle?: boolean
  open: boolean
  onOpen: (open: boolean) => void
  onLook: () => void
  onLibrary: () => void
  onFix: (targets: Target[], fix: Fix) => void
  menu?: MenuItem[]
}
/** One account that gets this post: its format, what it has for itself, and the way to adapt it. */
export function AccountRow({ account, accounts, checked, draft, setDraft, now, asked, alone, ownTitle, open, onOpen, onLook, onLibrary, onFix, menu }: RowProps) {
  const { target, version, issues } = checked
  const phone = usePhone()
  const [asking, setAsking] = useState(false)
  const own = ownParts(draft, target.id).filter((part) => part !== 'format')
  const change = (patch: Own) => setDraft((old) => adapt(old, target, patch, Date.now()))
  const share = (part?: Part) => setDraft((old) => shareAgain(old, target.id, part))
  const loud = blocks(issues).filter((issue) => asked || !isMissing(issue, version))
  const choices = formatChoices(target.platform, version.media)
  const titled = showsTitle(target.platform, version.media)
  const title = (text: string) => (ownTitle && !alone && (open || own.includes('title')) ? change({ title: text }) : setDraft((old) => ({ ...old, shared: { ...old.shared, title: text } })))
  const spots = (spot: Spot) => gather([checked], spot, !asked)
  const remarks = (spot: Spot) => <Remarks list={spots(spot)} checked={[checked]} all={1} onFix={onFix} />
  const optional = optionsOf(version).length > 0
  // On a phone the row has no room for one more button, so the options are inside “Adapt” there.
  const more: MenuItem[] = [...(optional && (alone || !phone) ? [{ label: t('Options for {platform}', { platform: account.platformName }), icon: 'settings' as const, onClick: () => setAsking(true) }] : []), ...(menu ?? [])]
  const suggestion = titled && !version.title.trim() ? titleFrom(version.caption) : ''
  return (
    <section className={cx('cmp-row', open && 'is-open')} aria-label={accountName(account, accounts)}>
      <div className="cmp-row-head">
        <button type="button" className="cmp-who" onClick={onLook} title={t('Show the preview')}>
          <i>
            <PlatformIcon platform={account.platform} size={17} />
          </i>
          <span>
            <strong className="clip">{account.platformName}</strong>
            <small className="clip">
              {loud.length ? (
                <span className="t-red">{loud.length === 1 ? t('1 thing to fix') : t('{n} things to fix', { n: loud.length })}</span>
              ) : own.length && !alone ? (
                <span className="cmp-own">{ownWords(own)}</span>
              ) : (
                account.handle
              )}
            </small>
          </span>
        </button>
        <Select
          small
          aria-label={t('Format on {platform}', { platform: account.platformName })}
          value={version.format}
          onChange={(format) => change({ format: format as Own['format'] })}
          options={choices.map((choice) => ({ value: choice.id, label: t(choice.label) + (choice.needs && choice.id !== version.format ? ` – ${t(NEEDS[choice.needs])}` : ''), disabled: !choice.fits && choice.id !== version.format }))}
        />
        {!alone && (
          <Button small className="cmp-adapt" aria-expanded={open} aria-label={open ? undefined : t('Adapt for {platform}', { platform: account.platformName })} onClick={() => onOpen(!open)}>
            {open ? t('Done') : phone ? t('Adapt') : t('Adapt for {platform}', { platform: account.platformName })}
          </Button>
        )}
        {more.length > 0 && <MoreMenu items={more} small label={t('More for {platform}', { platform: account.platformName })} />}
      </div>
      <OptionsLine options={version.options} onOpen={() => setAsking(true)} />
      {asking && <OptionsDialog version={version} onChange={(options) => change({ options })} close={() => setAsking(false)} />}
      {remarks('format')}
      {!alone && !open && !!draft.own[target.id]?.media && remarks('media')}
      {titled && !open && (
        <div className="cmp-row-more">
          <TitleField version={version} suggestion={suggestion} onChange={title} />
          {remarks('title')}
        </div>
      )}
      {open && !alone && (
        <Adapt>
          <OwnPart part="caption" own={own} share={share} label={t('Caption for {platform}', { platform: account.platformName })}>
            {(id) => (
              <>
                <PublicArea id={id} rows={4} value={version.caption} onChange={(caption) => change({ caption })} />
                <Counters checked={[checked]} />
                {remarks('caption')}
              </>
            )}
          </OwnPart>
          {titled && (
            <div className="stack tight">
              <TitleField version={version} suggestion={suggestion} onChange={title} />
              {remarks('title')}
            </div>
          )}
          {(version.media.length > 0 || draft.shared.media.length > 0) && (
            <OwnPart part="media" own={own} share={share} label={t('Files for {platform}', { platform: account.platformName })}>
              {() => (
                <>
                  <Files small media={version.media} onChange={(media) => change({ media })} onLibrary={onLibrary} />
                  {remarks('media')}
                </>
              )}
            </OwnPart>
          )}
          {takesComment(target.platform, version.format) && (
            <OwnPart part="firstComment" own={own} share={share} label={t('First comment')}>
              {(id) => (
                <>
                  <PublicArea id={id} rows={2} value={version.firstComment} onChange={(firstComment) => change({ firstComment })} placeholder={t('For example more hashtags')} />
                  {remarks('firstComment')}
                </>
              )}
            </OwnPart>
          )}
          <OwnPart part="when" own={own} share={share} label={t('Time for {platform}', { platform: account.platformName })}>
            {() => (
              <>
                <Moment value={version.when} min={now} onDay={(day) => change({ when: day === null ? null : version.when === null ? startMoment(day, [target], now) : momentAt(day, clockOf(version.when)) })} onTime={(when) => change({ when })} />
                {remarks('when')}
              </>
            )}
          </OwnPart>
          {(own.length > 0 || (optional && phone)) && (
            <div className="cmp-back">
              {optional && phone && (
                <Button small icon="settings" onClick={() => setAsking(true)}>
                  {t('Options for {platform}', { platform: account.platformName })}
                </Button>
              )}
              {own.length > 0 && (
                <Button small icon="undo" onClick={() => share()}>
                  {t('Everything back to shared')}
                </Button>
              )}
            </div>
          )}
        </Adapt>
      )}
    </section>
  )
}

function Adapt({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector('textarea')?.focus({ preventScroll: true })
    box.current?.closest('section')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [])
  return (
    <div className="cmp-panel" ref={box}>
      {children}
    </div>
  )
}

/** A field of one account. It says whether the text is shared, and how to go back. */
function OwnPart({ part, own, share, label, children }: { part: Part; own: Part[]; share: (part: Part) => void; label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  const mine = own.includes(part)
  return (
    <div className="stack tight">
      <Label
        htmlFor={id}
        note={mine ? undefined : t('Shared')}
        action={
          mine && (
            <Button kind="plain" small icon="undo" className="push tap" onClick={() => share(part)}>
              {t('Back to shared')}
            </Button>
          )
        }
      >
        {label}
      </Label>
      {children(id)}
    </div>
  )
}

function TitleField({ version, suggestion, onChange }: { version: Checked['version']; suggestion: string; onChange: (title: string) => void }) {
  const max = PLATFORMS[version.platform].title
  return (
    <div className="stack tight">
      <PublicField label={t('Title that everybody sees')} count={max && version.title ? `${lengthOn(version.platform, version.title.trim())}/${max}` : undefined} value={version.title} onChange={onChange} maxLength={200} data-spot="title" />
      {suggestion && (
        <button type="button" className="cmp-suggest" onClick={() => onChange(suggestion)}>
          <span className="clip">{t('Use “{text}”', { text: suggestion })}</span>
        </button>
      )}
    </div>
  )
}

/** The accounts whose version of this part is the shared one. */
export const sharing = (draft: Draft, checked: Checked[], part: Part) => checked.filter(({ target }) => !ownParts(draft, target.id).includes(part))
