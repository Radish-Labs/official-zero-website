import { useState } from 'react'
import { t, tn } from '../../app/i18n.ts'
import { useApi } from '../../app/api.ts'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { Button, Chip, IconButton, MoneyField } from '../../ui/controls.tsx'
import { Empty, Ready } from '../../ui/data.tsx'
import { Dialog, MoreMenu } from '../../ui/overlay.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { PLATFORMS, isPlatform, type Platform } from '../../../shared/platforms.ts'
import { OTHER_PLACEMENTS, type Placement } from '../../../shared/campaigns.ts'
import type { Account } from '../../../shared/types.ts'
import { CreativeDialog, mediaOf, type Creative } from './creatives.tsx'
import { Destination, checkPlace, placeLabel, usePlaces, type Place } from './destination.tsx'
import { linkName, placementName } from './words.tsx'

/** One place where the campaign is shared. It becomes one link, or one for each creative. */
export type Spot = { key: string; placement: Placement; platform: string; accountId: string | null; handle: string; label: string; files: Creative[]; budget: number | null; to: Place | null }

const OFFERS: Record<Platform, Placement[]> = {
  instagram: ['bio', 'post', 'story', 'live', 'ad'],
  tiktok: ['bio', 'post', 'story', 'live', 'ad'],
  facebook: ['bio', 'post', 'story', 'live', 'ad'],
  youtube: ['bio', 'post', 'live', 'ad'],
  threads: ['bio', 'post'],
  x: ['bio', 'post', 'ad'],
  linkedin: ['bio', 'post', 'ad'],
  shopee: ['post', 'live', 'ad'],
}
let last = 0
const spot = (placement: Placement, account?: Account): Spot => ({
  key: `s${++last}`,
  placement,
  platform: account?.platform ?? '',
  accountId: account?.id ?? null,
  handle: account?.handle ?? '',
  label: '',
  files: [],
  budget: null,
  to: null,
})
export const countLinks = (spots: Spot[]) => spots.reduce((n, s) => n + Math.max(1, s.files.length), 0)
/** What the server gets: one entry for each link. */
export const linksOf = (spots: Spot[]) =>
  spots.flatMap((s) =>
    (s.files.length ? s.files : [null]).map((file) => ({
      placement: s.placement,
      platform: s.platform || undefined,
      accountId: s.accountId,
      assetId: file?.id ?? null,
      label: s.label.trim() ? (s.files.length > 1 ? `${s.label.trim()}: ${file!.title}` : s.label.trim()) : linkName({ placement: s.placement, platform: s.platform, creative: file?.title }),
      // The plan is for the placement, so several creatives share it.
      budget: s.budget == null ? null : Math.round(s.budget / Math.max(1, s.files.length)),
      ...(s.to ? { to: s.to } : {}),
    })),
  )

export function Sharing({ spots, onChange, to }: { spots: Spot[]; onChange: (spots: Spot[]) => void; to: string }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const accounts = useApi<Account[]>(at('/accounts'))
  const change = (key: string, next: Partial<Spot>) => onChange(spots.map((s) => (s.key === key ? { ...s, ...next } : s)))
  const press = (placement: Placement, account?: Account) => {
    const found = spots.filter((s) => s.placement === placement && s.accountId === (account?.id ?? null))
    // Pressing an account placement again takes it away. Creators, prints and mails can be there more than once.
    if (account && found.length) onChange(spots.filter((s) => !found.includes(s)))
    else onChange([...spots, spot(placement, account)])
  }
  return (
    <Ready of={accounts}>
      {(data) => {
        const list = data.filter((a) => !a.archived)
        return (
          <div className="stack loose">
            {!spots.length && <p className="soft">{t('Press every place where you will share it. Each place gets its own link, so you can see later what worked.')}</p>}
            <section className="stack tight">
              <h3 className="cp-label">{t('On your accounts')}</h3>
              {list.length ? (
                <ul className="cp-accounts">
                  {list.map((account) => (
                    <li key={account.id}>
                      <span className="cp-account">
                        <PlatformIcon platform={account.platform} size={18} />
                        <span className="grow">
                          <strong className="clip">{account.handle}</strong>
                          <small>{PLATFORMS[account.platform].name}</small>
                        </span>
                      </span>
                      <span className="chips">
                        {OFFERS[account.platform].map((placement) => (
                          <Chip key={placement} pressed={spots.some((s) => s.accountId === account.id && s.placement === placement)} onClick={() => press(placement, account)}>
                            {placementName(placement)}
                          </Chip>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty small icon="connections" title={t('No accounts yet')} note={t('You can still make links for creators, WhatsApp, email or print.')}>
                  {can('manage') && <Button small to={go('/connections')}>{t('Open connections')}</Button>}
                </Empty>
              )}
            </section>
            <section className="stack tight">
              <h3 className="cp-label">{t('Somewhere else')}</h3>
              <div className="chips">
                {OTHER_PLACEMENTS.map((placement) => (
                  <Chip key={placement} icon="plus" pressed={false} onClick={() => press(placement)}>
                    {placement === 'other' ? t('Other') : placementName(placement)}
                  </Chip>
                ))}
              </div>
            </section>
            {spots.length > 0 && (
              <section className="stack tight">
                <h3 className="cp-label">{tn(countLinks(spots), 'Your link', 'Your {n} links')}</h3>
                <ul className="cp-spots">
                  {spots.map((s) => (
                    <SpotRow key={s.key} of={s} to={to} change={(next) => change(s.key, next)} remove={() => onChange(spots.filter((one) => one.key !== s.key))} />
                  ))}
                </ul>
              </section>
            )}
          </div>
        )
      }}
    </Ready>
  )
}

/** What to write as the name of a place that is not one of our accounts. */
const ask = (placement: Placement): string =>
  placement === 'creator' ? t('Write the name of the creator') : placement === 'print' ? t('Write what it is, for example: card in the parcel') : placement === 'email' ? t('Write which one, for example: regular customers') : placement === 'whatsapp' ? t('Write which one, for example: broadcast in the morning') : t('Write where this is')

function SpotRow({ of: s, to, change, remove }: { of: Spot; to: string; change: (next: Partial<Spot>) => void; remove: () => void }) {
  const [open, setOpen] = useState<'files' | 'to' | null>(null)
  const places = usePlaces()
  const paid = s.placement === 'ad' || s.placement === 'creator'
  const free = !s.accountId
  const [money, setMoney] = useState(paid || s.budget != null)
  const first = s.files[0]
  return (
    <li className="cp-spot">
      <button type="button" className="cp-spot-file" aria-label={t('Choose a photo or video')} onClick={() => setOpen('files')}>
        {first ? (
          <Thumb media={mediaOf(first)} alt="">
            {s.files.length > 1 && <span className="cp-more">+{s.files.length - 1}</span>}
          </Thumb>
        ) : (
          <span className="cp-add"><Icon name="image" /></span>
        )}
      </button>
      <div className="grow">
        <div className="cp-spot-name">
          {isPlatform(s.platform) && <PlatformIcon platform={s.platform} size={14} />}
          <input aria-label={t('Name of the link')} value={s.label} maxLength={80} placeholder={linkName({ placement: s.placement, platform: s.platform, creative: s.files.length === 1 ? first?.title : undefined })} onChange={(e) => change({ label: e.target.value })} />
        </div>
        <small className="faint">
          {s.files.length > 1 ? tn(s.files.length, '1 creative', '{n} creatives, one link each') : s.handle || (s.label.trim() ? placementName(s.placement) : ask(s.placement))}
          {s.to && ` · ${t('leads to {place}', { place: placeLabel(s.to, places.data) })}`}
        </small>
      </div>
      <span className="cp-spot-tools">
        <MoreMenu
          small
          bare
          items={[
            { label: t('Choose a photo or video'), icon: 'image', onClick: () => setOpen('files') },
            { label: t('Lead somewhere else'), note: to ? t('Usually: {place}', { place: to }) : undefined, icon: 'open', onClick: () => setOpen('to') },
            !!s.to && { label: t('Lead to the usual page again'), icon: 'undo', onClick: () => change({ to: null }) },
            !money && { label: t('Add a planned budget'), icon: 'wallet', onClick: () => setMoney(true) },
          ]}
        />
        <IconButton icon="close" bare small label={t('Take this link away')} onClick={remove} />
      </span>
      {(money || (free && s.placement === 'creator')) && (
        <div className="cp-spot-more">
          {free && s.placement === 'creator' && (
            <div className="chips">
              {(['instagram', 'tiktok', 'youtube'] as const).map((p) => (
                <Chip key={p} pressed={s.platform === p} onClick={() => change({ platform: s.platform === p ? '' : p })}>
                  {PLATFORMS[p].name}
                </Chip>
              ))}
            </div>
          )}
          {money && (
            <div className="cp-spot-money">
              <MoneyField value={s.budget} onChange={(budget) => change({ budget })} aria-label={t('Planned budget for this link')} placeholder={t('Planned budget')} />
            </div>
          )}
        </div>
      )}
      {open === 'files' && <CreativeDialog chosen={s.files} onDone={(files) => change({ files })} close={() => setOpen(null)} />}
      {open === 'to' && <PlaceDialog value={s.to} onDone={(place) => change({ to: place })} close={() => setOpen(null)} />}
    </li>
  )
}

export function PlaceDialog({ value, onDone, close, busy }: { value: Place | null; onDone: (place: Place) => void; close: () => void; busy?: boolean }) {
  const [place, setPlace] = useState(value)
  const places = usePlaces()
  const ok = checkPlace(place, places.data).ok
  return (
    <Dialog
      title={t('Where does this link lead?')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" disabled={!ok} busy={busy} onClick={() => (onDone(place!), close())}>{t('Use this')}</Button>
        </>
      }
    >
      <Destination value={place} onChange={setPlace} />
    </Dialog>
  )
}
