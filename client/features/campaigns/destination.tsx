import { useState } from 'react'
import { t } from '../../app/i18n.ts'
import { useAt, useBrand, useGo } from '../../app/session.tsx'
import { useApi } from '../../app/api.ts'
import { Button, Search, Segmented, TextArea, TextField, cx } from '../../ui/controls.tsx'
import { Ready } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { MESSAGE_MAX, ownAddress, placeName, readWhatsApp, shopAddress, whatsAppAddress, type Checked } from '../../../shared/links.ts'
import type { CampaignPage, LinkKind } from '../../../shared/campaigns.ts'

export type Place = { kind: LinkKind; pageId?: string | null; url?: string; phone?: string; message?: string }
export type Places = { site: string; hosts: string[]; pages: CampaignPage[]; recent: { url: string[]; marketplace: string[]; whatsapp: string[] } }
export const usePlaces = () => useApi<Places>(useAt()('/links/places'))

/** The same check as on the server, so that people see what is wrong while they type. */
export function checkPlace(place: Place | null, places: Places | undefined): Checked {
  if (!place || !places) return { ok: false, message: '' }
  if (place.kind === 'page') {
    const page = places.pages.find((p) => p.id === place.pageId)
    return page ? { ok: true, url: page.url } : { ok: false, message: '' }
  }
  if (place.kind === 'url') return ownAddress(place.url ?? '', places.site, places.hosts)
  if (place.kind === 'marketplace') return shopAddress(place.url ?? '')
  return whatsAppAddress(place.phone ?? '', place.message ?? '')
}
/** 'Kopi susu', 'Home page', 'Shopee', '+62 812 …' */
export function placeLabel(place: Place | null, places: Places | undefined): string {
  const checked = checkPlace(place, places)
  if (!place || !checked.ok) return ''
  if (place.kind === 'page') return places!.pages.find((p) => p.id === place.pageId)!.title
  return checked.url === places!.site + '/' ? t('Home page') : placeName(checked.url)
}
export const trouble = (checked: Checked, shown: boolean) => (!checked.ok && checked.message && shown ? t(checked.message, checked.vars) : null)

type Tab = 'site' | 'marketplace' | 'whatsapp'
const tabOf = (place: Place | null): Tab => (place?.kind === 'marketplace' || place?.kind === 'whatsapp' ? place.kind : 'site')

/** Where people land: a page made here, any page of the own website, a shop on a marketplace, or a WhatsApp chat. */
export function Destination({ value, onChange }: { value: Place | null; onChange: (place: Place | null) => void }) {
  const places = usePlaces()
  const [tab, setTab] = useState<Tab>(tabOf(value))
  // What somebody typed under one tab is still there when they come back to it.
  const [kept, setKept] = useState<Partial<Record<Tab, Place | null>>>({})
  return (
    <div className="stack">
      <Segmented
        label={t('Kind of destination')}
        value={tab}
        onChange={(next) => {
          setKept({ ...kept, [tab]: value })
          setTab(next)
          onChange(kept[next] ?? (next === 'site' ? null : { kind: next }))
        }}
        options={[
          { value: 'site', label: t('Our website') },
          { value: 'marketplace', label: t('Marketplace') },
          { value: 'whatsapp', label: 'WhatsApp' },
        ]}
      />
      <Ready of={places}>
        {(data) => (tab === 'site' ? <Website data={data} value={value} onChange={onChange} /> : tab === 'marketplace' ? <Shop data={data} value={value} onChange={onChange} /> : <Chat data={data} value={value} onChange={onChange} />)}
      </Ready>
    </div>
  )
}

type PartProps = { data: Places; value: Place | null; onChange: (place: Place | null) => void }

function Choice({ on, title, note, mark, onClick }: { on: boolean; title: string; note: string; mark?: string; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className="cp-choice" onClick={onClick}>
      <i className="cp-radio" />
      <span className="grow">
        <strong className="clip">{title}</strong>
        <small className="clip">{note}</small>
      </span>
      {mark && <span className="pill is-amber">{mark}</span>}
    </button>
  )
}

function Website({ data, value, onChange }: PartProps) {
  const go = useGo()
  const brand = useBrand()
  const [q, setQ] = useState('')
  const home = value?.kind === 'url' && (value.url === '/' || value.url === data.site + '/')
  const other = value?.kind === 'url' && !home
  const [blurred, setBlurred] = useState(false)
  const checked = checkPlace(value, data)
  const words = q.trim().toLowerCase()
  const found = data.pages.filter((p) => !words || `${p.title} ${p.slug}`.toLowerCase().includes(words))
  const host = new URL(data.site).host
  const shown = found.slice(0, words ? 40 : 6)
  const chosen = value?.kind === 'page' ? data.pages.find((p) => p.id === value.pageId) : undefined
  const list = chosen && !shown.includes(chosen) ? [chosen, ...shown] : shown
  return (
    <>
      {data.pages.length > 6 && <Search value={q} onChange={setQ} placeholder={t('Find a page')} small />}
      <div className="cp-choices" role="radiogroup" aria-label={t('Page')}>
        {!words && <Choice on={home} title={t('Home page')} note={host} onClick={() => onChange({ kind: 'url', url: '/' })} />}
        {list.map((page) => (
          <Choice
            key={page.id}
            on={value?.pageId === page.id}
            title={page.title}
            note={`${page.kind === 'article' ? t('Article') : t('Landing page')} · ${page.url.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '')}`}
            mark={page.online ? undefined : t('Not online yet')}
            onClick={() => onChange({ kind: 'page', pageId: page.id })}
          />
        ))}
        {!words && <Choice on={other} title={t('Another page')} note={t('Any page of {site}', { site: host })} onClick={() => onChange(other ? value : { kind: 'url', url: '' })} />}
      </div>
      {found.length > shown.length && <p className="faint cp-small">{t('{n} more. Search to find them.', { n: found.length - shown.length })}</p>}
      {other && (
        <div className="stack tight">
          <TextField label={t('Address of the page')} value={value!.url ?? ''} onChange={(url) => onChange({ kind: 'url', url })} onBlur={() => setBlurred(true)} placeholder={`${host}/…`} inputMode="url" autoCapitalize="none" spellCheck={false} autoFocus wrong={trouble(checked, blurred && !!value!.url)} />
          <Recent list={data.recent.url.filter((url) => url !== data.site + '/')} onPick={(url) => onChange({ kind: 'url', url })} />
        </div>
      )}
      {chosen && !chosen.online && <p className="soft cp-small">{t('People who open a link before this page is online see the home page instead.')}</p>}
      {!data.pages.length && (
        <div className="setting">
          <div>
            <strong>{t('No landing page yet')}</strong>
            <small>{t('A page about one offer of {brand} usually sells better than the home page.', { brand: brand.name })}</small>
          </div>
          <Button small to={go('/pages')}>{t('Make one')}</Button>
        </div>
      )}
    </>
  )
}

const Recent = ({ list, onPick }: { list: string[]; onPick: (url: string) => void }) =>
  list.length ? (
    <div className="chips" aria-label={t('Used before')}>
      {list.map((url) => (
        <button key={url} type="button" className="chip" title={url} onClick={() => onPick(url)}>
          <span className="clip cp-chip">{url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</span>
        </button>
      ))}
    </div>
  ) : null

const Trail = ({ children }: { children: string }) => (
  <p className="cp-trail">
    <Icon name="info" size={15} />
    <span>{children}</span>
  </p>
)

function Shop({ data, value, onChange }: PartProps) {
  const [blurred, setBlurred] = useState(false)
  const checked = checkPlace(value, data)
  return (
    <>
      <TextField label={t('Link to the product or shop')} value={value?.url ?? ''} onChange={(url) => onChange({ kind: 'marketplace', url })} onBlur={() => setBlurred(true)} placeholder="shopee.co.id/…" inputMode="url" autoCapitalize="none" spellCheck={false} autoFocus wrong={trouble(checked, blurred && !!value?.url)} hint={checked.ok ? t('This leads to {place}.', { place: placeName(checked.url) }) : t('Shopee, Tokopedia or TikTok Shop')} />
      <Recent list={data.recent.marketplace} onPick={(url) => onChange({ kind: 'marketplace', url })} />
      <Trail>{t('You will see how many people went there. A marketplace does not tell us what they bought, so these clicks never count as sales.')}</Trail>
    </>
  )
}

function Chat({ data, value, onChange }: PartProps) {
  const [blurred, setBlurred] = useState(false)
  const checked = checkPlace(value, data)
  const phone = value?.phone ?? ''
  const message = value?.message ?? ''
  const set = (change: Partial<Place>) => onChange({ kind: 'whatsapp', phone, message, ...change })
  const numbers = [...new Map(data.recent.whatsapp.map((url) => [readWhatsApp(url)?.phone ?? '', url])).entries()].filter(([number]) => number)
  return (
    <>
      <div className="stack tight">
        <TextField label={t('WhatsApp number')} value={phone} onChange={(next) => set({ phone: next })} onBlur={() => setBlurred(true)} type="tel" inputMode="tel" placeholder="0812 3456 7890" autoFocus wrong={trouble(checked, blurred && !!phone)} />
        {!phone && numbers.length > 0 && (
          <div className="chips" aria-label={t('Used before')}>
            {numbers.map(([number, url]) => (
              <button key={number} type="button" className="chip mono" onClick={() => set({ phone: placeName(url) })}>{placeName(url)}</button>
            ))}
          </div>
        )}
      </div>
      <TextArea label={t('First message')} count={`${[...message].length}/${MESSAGE_MAX}`} value={message} onChange={(next) => set({ message: next })} hint={t('It is already written in the chat. People only have to send it.')} className={cx('cp-message')} />
      <Trail>{t('You will see how many people opened the chat. Orders that you agree on in WhatsApp are not matched with this campaign.')}</Trail>
    </>
  )
}
