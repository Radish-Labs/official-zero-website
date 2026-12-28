import { useState, type ReactNode } from 'react'
import { Button, CopyButton, Select, TextField } from '../../ui/controls.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { toastError } from '../../ui/toast.tsx'
import { refresh, send, useAction, useApi } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import type { CampaignCard, TrackLink } from '../../../shared/campaigns.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import { BAD_LINK, adapt, isLink, linkFor, linkPlace, placementFor, shareAgain, type Checked, type Draft, type LinkPlace } from '../../../shared/compose.ts'
import { platformNames } from './bits.tsx'

type Props = { draft: Draft; setDraft: (change: (draft: Draft) => Draft) => void; checked: Checked[]; now: number }

/** Which campaign this belongs to, and the tracking link of that campaign for each account with one press. */
export function Campaign(props: Props) {
  const { draft, setDraft, checked } = props
  const at = useAt()
  const campaigns = useApi<{ items: CampaignCard[] }>(at('/campaigns')).data?.items ?? []
  // Without any campaign there is nothing to choose, so the field stays away.
  if (!campaigns.length) return null
  const order = { active: 0, draft: 1, paused: 2, ended: 3 }
  const open = campaigns.filter((one) => one.status !== 'ended' || one.id === draft.campaignId).sort((a, b) => order[a.status] - order[b.status])
  return (
    <div className="stack tight">
      <Select
        label={t('Campaign')}
        empty={t('No campaign')}
        value={draft.campaignId ?? ''}
        onChange={(id) => setDraft((old) => ({ ...withoutTracking(old), campaignId: id || null }))}
        options={open.map((one) => ({ value: one.id, label: one.name }))}
      />
      {draft.campaignId && checked.length > 0 && <Links key={draft.campaignId} campaignId={draft.campaignId} {...props} />}
    </div>
  )
}

function Links({ campaignId, setDraft, checked, now }: Props & { campaignId: string }) {
  const at = useAt()
  const campaign = useApi<{ links: TrackLink[] }>(at(`/campaigns/${campaignId}`))
  const links = campaign.data?.links ?? []
  const placed = checked.filter(({ version }) => version.linkId)
  // A link that somebody typed stays, and is not offered to be replaced.
  const free = checked.filter(({ version }) => !version.link).map((one) => ({ one, link: linkFor(one.version, links) }))
  const ready = free.filter(({ link }) => link)
  const without = free.filter(({ link }) => !link)
  const use = (list: { one: Checked; link: TrackLink | null }[]) => setDraft((old) => list.reduce((next, { one, link }) => (link ? put(next, one, link, now, checked.length === 1) : next), old))
  const [create, creating] = useAction(async () => {
    const wanted = without.map(({ one }) => ({ placement: placementFor(one.version), platform: one.target.platform, accountId: one.target.id }))
    const made = await send<{ links: TrackLink[] }>('POST', at(`/campaigns/${campaignId}/links`), { links: wanted })
    use(without.map(({ one }, i) => ({ one, link: made.links[i] ?? null })))
    refresh(at('/campaigns'))
    refresh(at('/links'))
  }, toastError)
  if (!campaign.data) return null
  return (
    <div className="cmp-links">
      {ready.length > 0 && (
        <Offer text={checked.length === 1 ? t('This campaign has a tracking link for this account.') : t('This campaign has tracking links for {platforms}.', { platforms: platformNames(ready.map(({ one }) => one.target)) })}>
          <Button small onClick={() => use(ready)}>
            {ready.length === 1 ? t('Use it') : t('Use them')}
          </Button>
        </Offer>
      )}
      {without.length > 0 && (
        <Offer text={checked.length === 1 ? t('This campaign has no tracking link for this account yet.') : t('No tracking link for {platforms} yet.', { platforms: platformNames(without.map(({ one }) => one.target)) })}>
          <Button small busy={creating} onClick={() => void create()}>
            {without.length === 1 ? t('Create it') : t('Create them')}
          </Button>
        </Offer>
      )}
      {placed.length > 0 && (
        <>
          <Offer text={placed.length === 1 ? t('The tracking link is in this post.') : t('The tracking links are in these posts.')} done>
            <Button kind="plain" small onClick={() => setDraft(withoutTracking)}>
              {t('Take out')}
            </Button>
          </Offer>
          <LinkPlaces checked={placed} />
        </>
      )}
    </div>
  )
}
const Offer = ({ text, done, children }: { text: string; done?: boolean; children: ReactNode }) => (
  <div className="cmp-link">
    <Icon name={done ? 'check' : 'link'} />
    <span>{text}</span>
    {children}
  </div>
)

/** With one account the link belongs to the post itself. With several, each account has the link that was made for it. */
const put = (draft: Draft, one: Checked, link: TrackLink, now: number, alone: boolean): Draft =>
  alone ? { ...shareAgain(draft, one.target.id, 'link'), shared: { ...draft.shared, link: link.url, linkId: link.id } } : adapt(draft, one.target, { link: link.url, linkId: link.id }, now)
/** The links of one campaign do not count for another one, so they leave together with it. What somebody typed stays. */
const withoutTracking = (draft: Draft): Draft => {
  const next = Object.keys(draft.own).reduce((all, id) => (all.own[id]?.linkId ? shareAgain(all, id, 'link') : all), draft)
  return next.shared.linkId ? { ...next, shared: { ...next.shared, link: '', linkId: null } } : next
}

const PLACE: Record<LinkPlace, string> = {
  caption: 'At the end of the caption',
  card: 'As a card under the text',
  product: 'As the product of the video',
  bio: 'Nobody can tap a link in this caption. Put it in the bio.',
  none: 'A story has no place for it. Put it in the bio.',
}
/** What becomes of the link on each network. */
export function LinkPlaces({ checked }: { checked: Checked[] }) {
  const groups = new Map<string, { place: LinkPlace; link: string; list: Checked[] }>()
  for (const one of checked) {
    const link = one.version.link.trim()
    const place = linkPlace(one.version)
    // Only a link that somebody has to put somewhere by hand is shown one by one.
    const key = place === 'bio' || place === 'none' ? place + link : place
    const group = groups.get(key) ?? { place, link, list: [] }
    group.list.push(one)
    groups.set(key, group)
  }
  return (
    <ul className="cmp-places">
      {[...groups].map(([key, { place, link, list }]) => (
        <li key={key}>
          <span className="cmp-marks">
            {[...new Set(list.map((one) => one.target.platform))].map((platform) => (
              <i key={platform}>
                <PlatformIcon platform={platform} size={14} />
                <span className="sr">{PLATFORMS[platform].name} </span>
              </i>
            ))}
          </span>
          <span>{t(PLACE[place])}</span>
          {(place === 'bio' || place === 'none') && <CopyButton small text={link} />}
        </li>
      ))}
    </ul>
  )
}

/** Any other address. Only complete https addresses work, so a missing beginning is added. */
export function LinkField({ value, onChange, asked, autoFocus }: { value: string; onChange: (link: string) => void; asked: boolean; autoFocus?: boolean }) {
  const [left, setLeft] = useState(false)
  const text = value.trim()
  return (
    <TextField
      label={t('Link')}
      value={value}
      onChange={onChange}
      inputMode="url"
      placeholder="https://"
      maxLength={2000}
      autoFocus={autoFocus}
      data-spot="link"
      onFocus={() => setLeft(false)}
      onBlur={() => {
        setLeft(true)
        if (text && !/^[a-z]+:/i.test(text) && text.includes('.')) onChange('https://' + text.replace(/^\/+/, ''))
      }}
      wrong={(left || asked) && text && !isLink(text) ? t(BAD_LINK) : null}
    />
  )
}
