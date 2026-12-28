import { useState } from 'react'
import { t, tn } from '../../app/i18n.ts'
import { refresh, send, useAction } from '../../app/api.ts'
import { useAt, useCan, useSession } from '../../app/session.tsx'
import { Button, CopyButton, IconButton, MoneyField, Select, TextField, copyText, cx } from '../../ui/controls.tsx'
import { Table, type Column } from '../../ui/data.tsx'
import { Confirm, MoreMenu, Sheet, usePhone } from '../../ui/overlay.tsx'
import { Icon, PlatformIcon, type IconName } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { useApi } from '../../app/api.ts'
import { idr, idrShort, num } from '../../../shared/money.ts'
import { ACCOUNT_PLACEMENTS, PLACEMENTS, type CampaignPageData, type Placement, type TrackLink } from '../../../shared/campaigns.ts'
import { PLATFORMS, isPlatform } from '../../../shared/platforms.ts'
import { cleanUtm, placeName, readWhatsApp } from '../../../shared/links.ts'
import type { Account } from '../../../shared/types.ts'
import { useSeePage } from '../pages/words.ts'
import { CreativeDialog, mediaOf } from './creatives.tsx'
import { PlaceDialog } from './sharing.tsx'
import { QrDialog } from './qr.tsx'
import { Value, placementName, reason, useWrite } from './words.tsx'

export const isHandoff = (link: Pick<TrackLink, 'kind'>) => link.kind === 'marketplace' || link.kind === 'whatsapp'

export async function copyAll(links: TrackLink[]) {
  const active = links.filter((link) => link.active)
  await copyText(active.map((link) => `${link.label}\n${link.url}`).join('\n\n'))
  toast(tn(active.length, '1 link copied', '{n} links copied'))
}

const ICON: Partial<Record<Placement, IconName>> = { creator: 'star', whatsapp: 'whatsapp', email: 'send', print: 'qr', other: 'link', live: 'live', ad: 'target' }
/** The creative when there is one, otherwise the network or the kind of placement. */
export function LinkFace({ link }: { link: TrackLink }) {
  if (link.creative) return <Thumb className="cp-face" media={mediaOf(link.creative)} alt="" />
  return (
    <span className="cp-face is-plain" aria-hidden="true">
      {isPlatform(link.platform) ? <PlatformIcon platform={link.platform} size={17} /> : <Icon name={ICON[link.placement] ?? 'link'} />}
    </span>
  )
}
const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '')
const home = (link: TrackLink) => new URL(link.shortUrl).origin
export const leadsTo = (link: TrackLink) => (link.page ? link.page.title : link.destUrl === home(link) + '/' ? t('Home page') : placeName(link.destUrl))

/** Opens it as a visitor does. The links of the demo are not on the real website, so there only a page of ours can be seen. */
function OpenLink({ link, label = t('Open'), small }: { link: TrackLink; label?: string; small?: boolean }) {
  const demo = useSession().mode === 'demo'
  const see = useSeePage()
  if (demo && !link.page) return <IconButton icon="open" bare small={small} label={label} onClick={() => toast(t('This address exists only in the demo.'), { tone: 'info' })} />
  return <a className={cx('icb is-bare', small && 'is-small')} href={link.page ? see(link.page.id, link.url) : link.url} target="_blank" rel="noreferrer" aria-label={label} title={t('Open')}><Icon name="open" /></a>
}

/** Each link with its address and the three things people do with it. */
export function CopyLines({ links, campaign }: { links: TrackLink[]; campaign: string }) {
  const [qr, setQr] = useState<TrackLink | null>(null)
  return (
    <>
      <ul className="cp-lines">
        {links.map((link) => (
          <li key={link.id}>
            <LinkFace link={link} />
            <div className="grow">
              <strong className="clip">{link.label}</strong>
              <small className="clip mono">{short(link.url)}</small>
            </div>
            <span className="cp-line-tools">
              <IconButton icon="qr" bare label={t('QR code')} onClick={() => setQr(link)} />
              <OpenLink link={link} />
              <CopyButton small text={link.url} />
            </span>
          </li>
        ))}
      </ul>
      {qr && <QrDialog link={qr} campaign={campaign} close={() => setQr(null)} />}
    </>
  )
}

export function LinkTables({ data, done }: { data: CampaignPageData; done: () => void }) {
  const at = useAt()
  const write = useWrite()
  const approver = useCan()('approve')
  const phone = usePhone()
  const [qr, setQr] = useState<TrackLink | null>(null)
  const [edit, setEdit] = useState<TrackLink | null>(null)
  const [gone, setGone] = useState<TrackLink | null>(null)
  const about = { links: data.links.length, fresh: data.fresh }
  const [flip] = useAction(async (link: TrackLink) => {
    const { uses } = await send<TrackLink>('PATCH', at(`/links/${link.id}`), { version: link.version, active: !link.active })
    done()
    toast(link.active ? t('Link switched off') : t('Link switched on'), { note: [link.active && t('People who still open it see the home page.'), usedBy(uses)].filter(Boolean).join(' ') })
  }, toastError)
  const [remove, removing] = useAction(async (link: TrackLink) => {
    await send('DELETE', at(`/links/${link.id}?version=${link.version}`))
    setGone(null)
    done()
    toast(t('Link deleted'))
  }, (error) => (setGone(null), toastError(error)))

  const first: Column<TrackLink> = {
    key: 'label',
    label: t('Link'),
    first: true,
    sort: (link) => link.label,
    render: (link) => (
      <div className={cx('row', !link.active && 'cp-off')}>
        <LinkFace link={link} />
        <div className="grow">
          <strong className="cp-name">{link.label}</strong>
          <small className="clip">
            {!link.active ? t('Switched off') : link.page && !link.page.online ? <span className="t-amber">{t('{page} is not online', { page: link.page.title })}</span> : `${link.handle || placementName(link.placement)} · ${leadsTo(link)}`}
          </small>
        </div>
      </div>
    ),
  }
  const tools: Column<TrackLink> = {
    key: 'tools',
    label: '',
    width: phone ? undefined : 210,
    render: (link) => (
      <span className="cp-line-tools">
        <CopyButton small text={link.url} />
        <IconButton icon="qr" small bare label={t('QR code of {name}', { name: link.label })} onClick={() => setQr(link)} />
        <OpenLink link={link} label={t('Open {name}', { name: link.label })} small />
        <MoreMenu
          small
          bare
          label={t('More about {name}', { name: link.label })}
          items={[
            { label: t('Copy the short address'), note: short(link.shortUrl), icon: 'link', onClick: () => void copyText(link.shortUrl).then(() => toast(t('Copied'))) },
            write && { label: t('Edit link'), icon: 'edit', onClick: () => setEdit(link) },
            write && 'line',
            write && { label: link.active ? t('Switch off') : t('Switch on'), icon: link.active ? 'pause' : 'play', onClick: () => void flip(link), ...(link.approved && !approver && { disabled: true, note: t('It is part of something that was approved. Only an approver can do this.') }) },
            write && !link.used && { label: t('Delete'), icon: 'trash', danger: true, onClick: () => setGone(link) },
          ]}
        />
      </span>
    ),
  }
  const number = (key: 'visits' | 'carts' | 'checkouts' | 'orders' | 'net_sales' | 'handoffs', label: string, format = num): Column<TrackLink> => ({
    key,
    label,
    num: true,
    sort: (link) => link.values?.[key],
    render: (link) => <Value of={link.values?.[key]} format={format} why={reason(key, about)} />,
  })
  const site = data.links.filter((link) => !isHandoff(link))
  const away = data.links.filter(isHandoff)
  // Some orders carry only the code of the campaign, and others were assigned by a person. Without this line the links seem to lose them.
  const left = (key: 'orders' | 'net_sales') => (data.values[key] ?? 0) - site.reduce((sum, link) => sum + (link.values?.[key] ?? 0), 0)
  const others = left('orders')
  return (
    <>
      {site.length > 0 && (
        <Table
          caption={t('Links to our website')}
          rows={site}
          id={(link) => link.id}
          columns={[first, number('visits', t('Visits')), number('carts', t('Carts')), number('checkouts', t('Checkouts')), number('orders', t('Paid orders')), number('net_sales', t('Net sales'), idrShort), tools]}
        />
      )}
      {others > 0 && (
        <p className="faint cp-small">
          {tn(others, '1 more paid order ({amount}) belongs to this campaign without a link of its own: its address had only the campaign code, or somebody assigned it.', '{n} more paid orders ({amount}) belong to this campaign without a link of their own: their address had only the campaign code, or somebody assigned them.', { amount: idr(left('net_sales')) })}
        </p>
      )}
      {away.length > 0 && (
        <div className="stack tight">
          <div className="section-head cp-sub">
            <h3>{t('To a marketplace or WhatsApp')}</h3>
            <p>{t('Clicks only. What people buy there is not known here.')}</p>
          </div>
          <Table caption={t('Links to a marketplace or WhatsApp')} rows={away} id={(link) => link.id} columns={[first, number('handoffs', t('Clicks')), tools]} />
        </div>
      )}
      {qr && <QrDialog link={qr} campaign={data.campaign.code} close={() => setQr(null)} />}
      {edit && <EditLink link={edit} close={() => setEdit(null)} done={done} />}
      {gone && <Confirm danger busy={removing} title={t('Delete “{name}”?', { name: gone.label })} note={t('Nobody has opened this link yet. If you already shared it, switch it off instead.')} yes={t('Delete')} onYes={() => void remove(gone)} close={() => setGone(null)} />}
    </>
  )
}

/** An approver who changes where a link leads changes it for everything that uses it. */
const usedBy = (uses = 0) => (uses ? tn(uses, '{n} approved post or page uses it.', '{n} approved posts and pages use it.') : undefined)

function EditLink({ link, close, done }: { link: TrackLink; close: () => void; done: () => void }) {
  const at = useAt()
  const mayMove = useCan()('approve') || !(link.opened || link.approved)
  const accounts = useApi<Account[]>(at('/accounts'))
  const [label, setLabel] = useState(link.label)
  const [placement, setPlacement] = useState<Placement>(link.placement)
  const [accountId, setAccountId] = useState(link.accountId ?? '')
  const [file, setFile] = useState(link.creative)
  const [budget, setBudget] = useState(link.budget)
  const [to, setTo] = useState<Parameters<typeof PlaceDialog>[0]['value']>(null)
  const [utm, setUtm] = useState(link.utm)
  const [open, setOpen] = useState<'file' | 'to' | null>(null)
  const own = ACCOUNT_PLACEMENTS.includes(placement)
  const wa = link.kind === 'whatsapp' ? readWhatsApp(link.destUrl) : null
  const before = link.pageId ? { kind: 'page' as const, pageId: link.pageId } : wa ? { kind: 'whatsapp' as const, ...wa } : { kind: link.kind, url: link.destUrl }
  const [save, busy] = useAction(async () => {
    const changed = {
      ...(label.trim() !== link.label ? { label } : {}),
      ...(placement !== link.placement ? { placement } : {}),
      ...((accountId || null) !== link.accountId ? { accountId: accountId || null } : {}),
      ...((file?.id ?? null) !== link.assetId ? { assetId: file?.id ?? null } : {}),
      ...(budget !== link.budget ? { budget } : {}),
      ...(to ? { to } : {}),
    }
    const fields = Object.fromEntries((['source', 'medium', 'content', 'term'] as const).filter((name) => utm[name] !== link.utm[name]).map((name) => [name, utm[name]]))
    const { uses } = await send<TrackLink>('PATCH', at(`/links/${link.id}`), { version: link.version, ...changed, ...(Object.keys(fields).length ? { utm: fields } : {}) })
    refresh(at('/links'))
    done()
    toast(t('Saved'), { note: usedBy(uses) })
    close()
  }, toastError)
  const field = (name: 'source' | 'medium' | 'content' | 'term', title: string) => (
    <TextField label={title} mono small value={utm[name]} maxLength={60} onChange={(value) => setUtm({ ...utm, [name]: value })} onBlur={() => setUtm((old) => ({ ...old, [name]: cleanUtm(old[name]) || (name === 'content' || name === 'term' ? '' : link.utm[name]) }))} />
  )
  return (
    <Sheet
      title={t('Edit link')}
      note={short(link.shortUrl)}
      close={close}
      footer={
        <>
          <Button kind="plain" onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!label.trim() || (own && !accountId)} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      <div className="stack loose">
        <TextField label={t('Name')} value={label} maxLength={80} onChange={setLabel} />
        <div className="cp-two">
          <Select label={t('Kind of place')} value={placement} onChange={(value) => setPlacement(value as Placement)} options={PLACEMENTS.map((value) => ({ value, label: placementName(value) }))} />
          <Select label={t('Account')} value={accountId} onChange={setAccountId} empty={own ? t('Choose an account') : t('None')} options={(accounts.data ?? []).map((a) => ({ value: a.id, label: `${PLATFORMS[a.platform].name} · ${a.handle}` }))} />
        </div>
        <div className="setting">
          {file ? <Thumb className="cp-face" media={mediaOf(file)} alt="" /> : <span className="cp-face is-plain"><Icon name="image" /></span>}
          <div>
            <strong className="clip">{file?.title ?? t('No photo or video')}</strong>
            <small>{t('The creative that carries this link')}</small>
          </div>
          <Button small onClick={() => setOpen('file')}>{file ? t('Change') : t('Choose')}</Button>
        </div>
        <div className="setting">
          <div>
            <strong className="clip">{to ? t('New destination chosen') : leadsTo(link)}</strong>
            <small>{!mayMove ? t('This link is already in use, so only an approver can change where it leads. You can make a new link instead.') : link.used ? t('The full address that you already shared keeps its old page. The short address follows the change.') : t('Where this link leads')}</small>
          </div>
          {mayMove && <Button small onClick={() => setOpen('to')}>{t('Change')}</Button>}
        </div>
        <MoneyField label={t('Planned budget')} value={budget} onChange={setBudget} hint={budget == null ? t('Part of the campaign budget. Only a plan.') : idr(budget)} />
        <details className="cp-fields">
          <summary>
            <span className="grow">{t('Tracking fields')}</span>
            <Icon name="down" />
          </summary>
          <p className="soft cp-small">{t('These are filled in for you, and other tools such as Google Analytics read them. Orders are matched with the code of the link, not with these words.')}</p>
          <div className="cp-two">
            {field('source', t('Source'))}
            {field('medium', t('Medium'))}
            {field('content', t('Content'))}
            {field('term', t('Term'))}
          </div>
          <p className="faint cp-small">{t('Campaign: {code}. This one cannot change.', { code: link.utm.campaign })}</p>
        </details>
      </div>
      {open === 'file' && <CreativeDialog single chosen={file ? [file] : []} onDone={([one]) => setFile(one ?? null)} close={() => setOpen(null)} />}
      {open === 'to' && <PlaceDialog value={to ?? before} onDone={setTo} close={() => setOpen(null)} />}
    </Sheet>
  )
}
