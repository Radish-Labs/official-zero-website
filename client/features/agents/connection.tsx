import { useState } from 'react'
import { api, refresh, send, useAction, useApi } from '../../app/api.ts'
import { t } from '../../app/i18n.ts'
import { Button, Chip, DangerButton, Switch } from '../../ui/controls.tsx'
import { Alert, Empty, Ready, ago } from '../../ui/data.tsx'
import { today } from '../../ui/dates.tsx'
import { Icon, type IconName } from '../../ui/icons.tsx'
import { Sheet } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { lang } from '../../app/i18n.ts'
import { SCOPES, type Scope } from '../../../shared/access.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import { dayLabel, dayOf } from '../../../shared/time.ts'

export type Connection = {
  id: string
  name: string
  via: string
  person: { id: string; name: string; me: boolean }
  brands: { id: BrandId; works: boolean }[]
  scopes: { id: Scope; works: boolean }[]
  createdAt: number
  usedAt: number | null
  expiresAt: number
  calls: number
  state: 'on' | 'paused' | 'expired' | 'off'
}
type Call = { id: number; at: number; title: string; area: string; reads: boolean; brand: BrandId | null; about: string; ok: boolean; why: { message: string; vars: Record<string, string | number> } | null }

export const day = (ms: number) => dayLabel(dayOf(ms), lang(), today())
const AREA: Record<string, IconName> = { context: 'info', briefing: 'bell', posts: 'calendar', assets: 'library', accounts: 'person', campaigns: 'campaigns', links: 'link', page: 'pages', pages: 'pages', live: 'live', analytics: 'analytics', metrics: 'analytics', profit: 'profit', orders: 'receipt' }

/** One connection: what it may do, what it did, and the way to end it. Rights can only be taken away here. */
export function ConnectionSheet({ connection: c, close }: { connection: Connection; close: () => void }) {
  const [brands, setBrands] = useState<BrandId[]>(c.brands.map((b) => b.id))
  const [scopes, setScopes] = useState<Scope[]>(c.scopes.map((s) => s.id))
  const open = c.state === 'on' || c.state === 'paused'
  const changed = brands.length !== c.brands.length || scopes.length !== c.scopes.length
  const reload = () => refresh('/api/agents')
  const [save, saving] = useAction(async () => {
    await send('PATCH', `/api/agents/${c.id}`, { brands, scopes })
    toast(t('Saved. It counts from now on.'))
    reload()
    close()
  }, toastError)
  const [end, ending] = useAction(async () => {
    await send('DELETE', `/api/agents/${c.id}`)
    toast(t('{app} is disconnected', { app: c.name }))
    reload()
    close()
  }, toastError)
  return (
    <Sheet
      title={c.name}
      note={c.person.me ? t('Your connection since {day}', { day: day(c.createdAt) }) : t('Connection of {name} since {day}', { name: c.person.name, day: day(c.createdAt) })}
      close={close}
      footer={
        open ? (
          <>
            <DangerButton icon="plug" busy={ending} confirm={t('Disconnect {app}?', { app: c.name })} onConfirm={() => void end()}>{t('Disconnect')}</DangerButton>
            {changed && <Button kind="main" busy={saving} disabled={!brands.length} onClick={() => void save()}>{t('Save')}</Button>}
          </>
        ) : undefined
      }
    >
      <div className="stack loose">
        {c.state === 'paused' && <Alert tone="amber" title={t('It cannot do anything right now')}>{t('{name} is no longer in the team of these brands.', { name: c.person.name })}</Alert>}
        {c.state === 'expired' && <Alert title={t('This connection reached its end')}>{t('Connect again in {app} to go on.', { app: c.name })}</Alert>}
        {c.state === 'off' && <Alert title={t('This connection has ended')}>{t('{app} can no longer open anything here.', { app: c.name })}</Alert>}
        <section className="ag-part">
          <h4>{t('Brands')}</h4>
          <div className="chips">
            {c.brands.map((b) =>
              open && c.brands.length > 1 ? (
                <Chip key={b.id} pressed={brands.includes(b.id)} icon={brands.includes(b.id) ? 'check' : undefined} onClick={() => setBrands(brands.includes(b.id) ? brands.filter((x) => x !== b.id) : [...brands, b.id])}>
                  {BRANDS[b.id].name}
                </Chip>
              ) : (
                <span key={b.id} className="pill">{BRANDS[b.id].name}</span>
              ),
            )}
          </div>
        </section>
        <section className="ag-part">
          <h4>{t('It may')}</h4>
          <ul className="ag-list is-tight">
            {c.scopes.map((s) => {
              const about = SCOPES.find((x) => x.id === s.id)!
              return (
                <li key={s.id}>
                  <div>
                    <strong>{t(about.label)}</strong>
                    {!s.works && <small>{t('Not now, because {name} may not do it either', { name: c.person.name })}</small>}
                  </div>
                  {open && (s.id === 'read' ? <span className="ag-always">{t('Always')}</span> : <Switch label={t(about.label)} checked={scopes.includes(s.id)} onChange={(on) => setScopes(on ? [...scopes, s.id] : scopes.filter((x) => x !== s.id))} />)}
                </li>
              )
            })}
          </ul>
          <p className="faint">
            {t('It can never approve or publish.')} {open && t('To give it more, connect again in {app}.', { app: c.name })}
          </p>
        </section>
        {open && <p className="soft">{t('Works until {day}.', { day: day(c.expiresAt) })}</p>}
        <Calls id={c.id} many={c.brands.length > 1} />
      </div>
    </Sheet>
  )
}

/** Every request, also the ones that were refused. */
function Calls({ id, many }: { id: string; many: boolean }) {
  const first = useApi<{ items: Call[]; more: boolean }>(`/api/agents/${id}/calls`)
  const [older, setOlder] = useState<Call[]>([])
  const [more, setMore] = useState<boolean | null>(null)
  const [next, busy] = useAction(async (before: number) => {
    const page = await api<{ items: Call[]; more: boolean }>(`/api/agents/${id}/calls?before=${before}`)
    setOlder((old) => [...old, ...page.items])
    setMore(page.more)
  }, toastError)
  return (
    <section className="ag-part">
      <h4>{t('What it asked for')}</h4>
      <Ready of={first}>
        {(data) => {
          const all = [...data.items, ...older.filter((one) => one.id < (data.items.at(-1)?.id ?? Infinity))]
          if (!all.length) return <Empty small icon="history" title={t('Nothing yet')} />
          return (
            <>
              <ul className="ag-calls">
                {all.map((one) => (
                  <li key={one.id} className={one.ok ? undefined : 'is-refused'}>
                    <Icon name={one.ok ? (AREA[one.area] ?? 'text') : 'lock'} />
                    <div>
                      <strong>{one.title ? t(one.title) : t('Something that does not exist')}</strong>
                      {(one.about || (many && one.brand)) && <span>{[one.about, many && one.brand && BRANDS[one.brand].name].filter(Boolean).join(' · ')}</span>}
                      {!one.ok && <small>{t('Refused')}{one.why && <>: {t(one.why.message, one.why.vars)}</>}</small>}
                    </div>
                    <time>{ago(one.at)}</time>
                  </li>
                ))}
              </ul>
              {(more ?? data.more) && <Button small busy={busy} onClick={() => void next(all.at(-1)!.id)}>{t('Show older')}</Button>}
            </>
          )
        }}
      </Ready>
    </section>
  )
}
