import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../ui/icons.tsx'
import { Button, IconButton, Segmented, Select, Switch, TextField, CopyButton, DangerButton } from '../ui/controls.tsx'
import { Dialog, Scrim, useLayer } from '../ui/overlay.tsx'
import { Alert, Dot, Ready, ago, initials } from '../ui/data.tsx'
import { Net } from '../ui/net.tsx'
import { toast, toastError } from '../ui/toast.tsx'
import { api, forgetAll, make, send, useAction, useApi } from './api.ts'
import { BrandContext, useAt, useBrand, useCan, useMe, useSession } from './session.tsx'
import { changeLang } from './lang.ts'
import { lang, t } from './i18n.ts'
import { today } from '../ui/dates.tsx'
import { ROLE, setTheme, type ThemeChoice } from './shell.tsx'
import type { Role } from '../../shared/access.ts'
import { BRANDS } from '../../shared/brands.ts'
import { dayLabel, dayOf, momentLabel } from '../../shared/time.ts'
import { AgentSettings } from '../features/agents/settings.tsx'
import type { Connection } from '../features/agents/connection.tsx'

const TABS = ['look', 'language', 'team', 'agents', 'account'] as const
export type SettingsTab = (typeof TABS)[number]
export const isTab = (id: string): id is SettingsTab => (TABS as readonly string[]).includes(id)

export function Settings({ start, close }: { start: SettingsTab; close: () => void }) {
  const me = useMe()
  const { accounts } = useSession()
  // The page with all brands belongs to none of them. There the parts that do belong to one ask for it.
  const here = useContext(BrandContext)
  const [brand, setBrand] = useState(here ?? me.brands[0].id)
  const which = !here && me.brands.length > 1 && <Segmented label={t('Which brand?')} value={brand} onChange={setBrand} options={me.brands.map((b) => ({ value: b.id, label: b.name }))} />
  const [tab, setTab] = useState(start)
  const tabs: { id: SettingsTab; label: string; note: string; icon: IconName; about?: string }[] = [
    { id: 'look', label: t('Theme'), note: t('Light or dark'), icon: 'moon', about: t('How the dashboard looks on this device.') },
    { id: 'language', label: t('Language'), note: t('English or Indonesian'), icon: 'globe', about: t('Your choice, on all your devices.') },
    { id: 'team', label: t('Team'), note: BRANDS[brand].name, icon: 'team' },
    { id: 'agents', label: 'Claude & ChatGPT', note: t('Apps that help you'), icon: 'bot', about: t('What Claude and ChatGPT may do here, and what they did.') },
    { id: 'account', label: t('Your account'), note: me.name, icon: 'person', about: accounts ? t('The same account opens all Zero Foods Dashboards.') : t('Your name, password and devices.') },
  ]
  const index = tabs.findIndex((one) => one.id === tab)
  const rail = useRef<HTMLElement>(null)
  const [top, setTop] = useState(0)
  useEffect(() => {
    const chosen = rail.current?.querySelector<HTMLElement>('[aria-selected=true]')
    if (chosen) setTop(chosen.offsetTop)
    chosen?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [tab])
  return (
    <Frame close={close}>
      <aside ref={rail}>
        <div className="settings-brand">
          <i>
            <Icon name="settings" />
          </i>
          <span>
            <strong>{t('Settings')}</strong>
            <small>Zero Foods Marketing</small>
          </span>
        </div>
        <span className="settings-rail" style={{ transform: `translateY(${top}px)` }} />
        <nav role="tablist" aria-label={t('Settings')} aria-orientation="vertical">
          {tabs.map((one, i) => (
            <button
              key={one.id}
              type="button"
              role="tab"
              className="settings-tab"
              aria-selected={one.id === tab}
              data-autofocus={one.id === tab || undefined}
              tabIndex={one.id === tab ? 0 : -1}
              onClick={() => setTab(one.id)}
              onKeyDown={(e) => {
                const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
                if (!step) return
                e.preventDefault()
                setTab(tabs[(i + step + tabs.length) % tabs.length].id)
                requestAnimationFrame(() => rail.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus())
              }}
            >
              <i>
                <Icon name={one.icon} />
              </i>
              <span>
                <strong>{one.label}</strong>
                <small>{one.note}</small>
              </span>
              <Icon name="next" />
            </button>
          ))}
        </nav>
      </aside>
      <section key={tab} role="tabpanel" aria-label={tabs[index].label}>
        <header>
          <div>
            <h3>{tabs[index].label}</h3>
            {tabs[index].about && <p>{tabs[index].about}</p>}
          </div>
          <IconButton icon="close" label={t('Close')} onClick={close} />
        </header>
        <div>
          <Net part at={brand}>
            <BrandContext.Provider value={brand}>
              {tab === 'look' && <Look />}
              {tab === 'language' && <Language />}
              {tab === 'team' && <Team which={which} />}
              {tab === 'agents' && <AgentSettings which={which} />}
              {tab === 'account' && <Account />}
            </BrandContext.Provider>
          </Net>
        </div>
      </section>
    </Frame>
  )
}

function Frame({ children, close }: { children: ReactNode; close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useLayer(box, close)
  return (
    <Scrim close={close}>
      <div ref={box} className="settings" role="dialog" aria-modal="true" aria-label={t('Settings')} tabIndex={-1}>
        {children}
      </div>
    </Scrim>
  )
}

function Choices({ value, onChange, options, label }: { value: string; onChange: (value: string) => void; label: string; options: { value: string; title: string; note?: string; picture?: ReactNode }[] }) {
  return (
    <div className={'choices' + (options.length === 2 ? ' is-two' : '')} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="choice" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.picture}
          <span>
            <strong>{o.title}</strong>
            {o.note && <small>{o.note}</small>}
          </span>
          <span className="tick">
            <Icon name="check" />
          </span>
        </button>
      ))}
    </div>
  )
}

function Look() {
  const [choice, setChoice] = useState(document.documentElement.dataset.themeChoice ?? 'dark')
  return (
    <Choices
      label={t('Theme')}
      value={choice}
      onChange={(next) => (setChoice(next), setTheme(next as ThemeChoice))}
      options={[
        { value: 'dark', title: t('Dark'), picture: <span className="look"><i /></span> },
        { value: 'light', title: t('Light'), picture: <span className="look is-light"><i /></span> },
        { value: 'system', title: t('Like this device'), picture: <span className="look is-both"><i /></span> },
      ]}
    />
  )
}

function Language() {
  return (
    <Choices
      label={t('Language')}
      value={lang()}
      onChange={(next) => changeLang(next as 'en' | 'id')}
      options={[
        { value: 'id', title: 'Bahasa Indonesia', note: 'Semua menu dan pesan' },
        { value: 'en', title: 'English', note: 'All menus and messages' },
      ]}
    />
  )
}

type Member = { id: string; name: string; login: string | null; owner: boolean; role: Role; profit: boolean; joined: boolean; seen: number | null; invitedUntil: number | null }
const ABOUT: Record<Role, string> = {
  viewer: 'Looks at everything except profit',
  creator: 'Writes posts, pages and campaigns, and sends them for review',
  approver: 'Also approves, sends back, schedules and publishes',
  manager: 'Also runs accounts, connections and this team',
}
const roles = () => (Object.keys(ROLE) as Role[]).map((role) => ({ value: role, label: t(ROLE[role]) }))

function Team({ which }: { which: ReactNode }) {
  const at = useAt()
  const brand = useBrand()
  const me = useMe()
  const { accounts } = useSession()
  const manager = useCan()('manage') && !accounts
  const team = useApi<Member[]>(at('/team'))
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<Member | null>(null)
  return (
    <div className="stack">
      {which}
      <div className="row">
        <p className="soft grow">{t('Everybody here works on {brand}. The other brands stay closed to them.', { brand: brand.name })}</p>
        {manager && (
          <Button kind="main" icon="plus" onClick={() => setAdding(true)}>
            {t('Add')}
          </Button>
        )}
        {accounts && me.owner && <Button kind="main" icon="team" href={accounts}>{t('Open the accounts page')}</Button>}
      </div>
      {accounts && <p className="soft">{me.owner ? t('You invite people and choose what they may do on the accounts page.') : t('Masters and Admins choose who works here and what they may do.')}</p>}
      <Ready of={team}>
        {(people) => (
          <div className="stack tight">
            {people.map((p) => {
              const inside = (
                <>
                  <span className="face" style={{ width: 38, height: 38 }}>{initials(p.name)}</span>
                  <div>
                    <strong>
                      {p.name} {p.id === me.id && <span className="faint">({t('you')})</span>}
                    </strong>
                    <small>{p.joined ? (p.seen ? t('Last here {when}', { when: ago(p.seen) }) : t('Has not signed in yet')) : p.invitedUntil && p.invitedUntil > Date.now() ? t('Has a link that was not opened yet') : t('The link has expired. Make a new one.')}</small>
                  </div>
                  {p.profit && <span className="pill">{t('Profit')}</span>}
                  <span className="pill">{p.owner ? t('Owner') : t(ROLE[p.role])}</span>
                </>
              )
              return manager && !p.owner && p.id !== me.id ? (
                <button key={p.id} type="button" className="setting" style={{ textAlign: 'left' }} onClick={() => setOpen(p)}>
                  {inside}
                </button>
              ) : (
                <div key={p.id} className="setting">{inside}</div>
              )
            })}
          </div>
        )}
      </Ready>
      {adding && <AddPerson close={() => setAdding(false)} done={() => void team.reload()} />}
      {open && <EditPerson person={open} close={() => setOpen(null)} done={() => void team.reload()} />}
    </div>
  )
}

type NewLink = { link: string; until: number }
function LinkToShare({ link, until, name }: NewLink & { name: string }) {
  return (
    <div className="stack">
      <p className="soft">{t('Send this link to {name}. It works once, until {when}.', { name, when: momentLabel(until, lang(), today()) })}</p>
      <div className="combo">
        <input readOnly value={link} className="mono" onFocus={(e) => e.target.select()} aria-label={t('Link')} />
        <CopyButton text={link} small kind="main" />
      </div>
    </div>
  )
}

function AddPerson({ close, done }: { close: () => void; done: () => void }) {
  const at = useAt()
  const brand = useBrand()
  const [name, setName] = useState('')
  const [login, setLogin] = useState('')
  const [role, setRole] = useState<Role>('creator')
  const [profit, setProfit] = useState(false)
  const [added, setAdded] = useState<(NewLink & { name: string }) | null>(null)
  // Somebody has this username already. The person that is added is that one, not whoever the form was filled in for.
  const [taken, setTaken] = useState<{ name: string; since: number } | null>(null)
  const mayProfit = useCan()('profit')
  const [save, busy] = useAction(async () => {
    const result = await make(at('/team'), { name, login, role, profit, known: taken?.name })
    done()
    if (result.link) return setAdded(result)
    toast(t('{name} can now open {brand}', { name: result.name, brand: brand.name }))
    close()
  }, (error) => (error.code === 'known' ? setTaken(error.vars as { name: string; since: number }) : toastError(error)))
  if (added) return <Dialog title={t('{name} is added', { name: added.name })} close={close} footer={<Button kind="main" onClick={close}>{t('Done')}</Button>}><LinkToShare {...added} /></Dialog>
  return (
    <Dialog title={t('Add somebody')} note={brand.name} close={close} footer={<><Button onClick={close}>{t('Cancel')}</Button><Button kind="main" busy={busy} disabled={!login.trim() || !!taken} onClick={() => void save()}>{t('Make a link')}</Button></>}>
      <TextField label={t('Name')} value={name} onChange={setName} data-autofocus maxLength={60} />
      <TextField label={t('Email or username')} value={login} onChange={(next) => (setLogin(next), setTaken(null))} hint={t('They sign in with this. No email is sent.')} maxLength={200} />
      {taken && (
        <Alert tone="amber" title={t('This username belongs to {name}.', { name: taken.name })} action={<Button small busy={busy} onClick={() => void save()}>{t('Add {name}', { name: taken.name })}</Button>}>
          {t('{name} has worked here since {day}. For somebody else, choose another username.', { name: taken.name, day: dayLabel(dayOf(taken.since), lang(), today()) })}
        </Alert>
      )}
      <Select label={t('May do')} value={role} onChange={(v) => setRole(v as Role)} options={roles()} hint={t(ABOUT[role])} />
      <div className="setting">
        <div>
          <strong>{t('Can see profit')}</strong>
          <small>{mayProfit ? t('Margins, product cost and campaign profit') : t('Only somebody who can see profit decides who else sees it.')}</small>
        </div>
        <Switch checked={profit} onChange={setProfit} label={t('Can see profit')} disabled={!mayProfit} />
      </div>
    </Dialog>
  )
}

function EditPerson({ person, close, done }: { person: Member; close: () => void; done: () => void }) {
  const at = useAt()
  const brand = useBrand()
  const [role, setRole] = useState(person.role)
  const [profit, setProfit] = useState(person.profit)
  const [link, setLink] = useState<NewLink | null>(null)
  const mayProfit = useCan()('profit')
  const [save, busy] = useAction(async () => {
    await send('PATCH', at(`/team/${person.id}`), { role, profit })
    toast(t('Saved'))
    done()
    close()
  }, toastError)
  const [remove, removing] = useAction(async () => {
    await send('DELETE', at(`/team/${person.id}`))
    toast(t('{name} can no longer open {brand}', { name: person.name, brand: brand.name }))
    done()
    close()
  }, toastError)
  const [renew, renewing] = useAction(async () => setLink(await send('POST', at(`/team/${person.id}/link`))), toastError)
  return (
    <Dialog
      title={person.name}
      note={person.login}
      close={close}
      footer={
        <>
          <DangerButton busy={removing} confirm={t('Remove {name}?', { name: person.name })} onConfirm={() => void remove()}>
            {t('Remove')}
          </DangerButton>
          <Button kind="main" busy={busy} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      <Select label={t('May do')} value={role} onChange={(v) => setRole(v as Role)} options={roles()} hint={t(ABOUT[role])} />
      <div className="setting">
        <div>
          <strong>{t('Can see profit')}</strong>
          <small>{mayProfit ? t('Margins, product cost and campaign profit') : t('Only somebody who can see profit decides who else sees it.')}</small>
        </div>
        <Switch checked={profit} onChange={setProfit} label={t('Can see profit')} disabled={!mayProfit} />
      </div>
      {link ? (
        <LinkToShare {...link} name={person.name} />
      ) : (
        <div className="setting">
          <div>
            <strong>{person.joined ? t('Forgot the password?') : t('Lost the link?')}</strong>
            <small>{person.joined ? t('Make a link to choose a new one.') : t('Make a new one. The old one stops working.')}</small>
          </div>
          <Button small busy={renewing} onClick={() => void renew()}>{t('Make a link')}</Button>
        </div>
      )}
    </Dialog>
  )
}

/** The apps that work for this person right now. The owner also sees those of others, under Claude & ChatGPT. */
function useMyApps() {
  const agents = useApi<{ connections: Connection[] }>('/api/agents')
  return { ...agents, data: agents.data?.connections.filter((c) => c.person.me && (c.state === 'on' || c.state === 'paused')) }
}

function Account() {
  const me = useMe()
  const { accounts } = useSession()
  const [name, setName] = useState(me.name)
  const [changing, setChanging] = useState(false)
  const devices = useApi<{ ref: string; device: string; since: number; seen: number; here: boolean }[]>(accounts ? null : '/api/me/devices')
  const [save, busy] = useAction(async () => {
    await send('PATCH', '/api/me', { name })
    toast(t('Saved'))
    window.dispatchEvent(new Event('zfm:me'))
  }, toastError)
  const [leave, leaving] = useAction(async () => {
    const { next } = await api<{ next: string | null }>('/api/sign-out', { method: 'POST' })
    forgetAll()
    // This signs out of all dashboards in this browser, and that ends in Executive.
    if (next) return location.assign(next)
    window.dispatchEvent(new Event('zfm:signed-out'))
  }, toastError)
  const drop = async (ref: string) => {
    await send('DELETE', `/api/me/devices/${ref}`).catch(toastError)
    void devices.reload()
  }
  const apps = useMyApps()
  const disconnect = async (app: Connection) => {
    await send('DELETE', `/api/agents/${app.id}`).then(() => toast(t('{app} is disconnected', { app: app.name })), toastError)
    void apps.reload()
  }
  return (
    <div className="stack loose">
      {accounts ? (
        <div className="stack">
          <p className="soft">{t('Your name, email, password and devices are on the accounts page.')}</p>
          <div className="row wrap">
            <Button kind="main" icon="person" href={accounts}>{t('Open the accounts page')}</Button>
            <Button icon="logout" busy={leaving} className="push" onClick={() => void leave()}>{t('Sign out')}</Button>
          </div>
        </div>
      ) : (
        <>
          <form className="stack" onSubmit={(e) => (e.preventDefault(), void save())}>
            <TextField label={t('Name')} value={name} onChange={setName} maxLength={60} />
            <div className="row wrap">
              <Button kind="main" type="submit" busy={busy} disabled={name.trim() === me.name || name.trim().length < 2}>{t('Save')}</Button>
              <Button icon="key" onClick={() => setChanging(true)}>{t('Change password')}</Button>
              <Button icon="logout" busy={leaving} className="push" onClick={() => void leave()}>{t('Sign out')}</Button>
            </div>
          </form>
          <div className="stack tight">
            <h4>{t('Signed in on')}</h4>
            <Ready of={devices}>
              {(list) =>
                list.map((d) => (
                  <div key={d.ref} className="setting">
                    <Icon name={/iphone|android|phone/i.test(d.device) ? 'phone' : 'computer'} size={19} />
                    <div>
                      <strong>{d.device || t('Unknown device')}</strong>
                      <small>
                        {d.here ? (
                          <>
                            <Dot tone="mint" /> {t('This device')}
                          </>
                        ) : (
                          t('Last used {when}', { when: ago(d.seen) })
                        )}
                      </small>
                    </div>
                    {!d.here && <Button small onClick={() => void drop(d.ref)}>{t('Sign out')}</Button>}
                  </div>
                ))
              }
            </Ready>
          </div>
        </>
      )}
      {!!apps.data?.length && (
        <div className="stack tight">
          <h4>{t('Apps that work for you')}</h4>
          {apps.data.map((app) => (
            <div key={app.id} className="setting">
              <Icon name="bot" size={19} />
              <div>
                <strong>{app.name}</strong>
                <small>{app.usedAt ? t('Last used {when}', { when: ago(app.usedAt) }) : t('not used yet')}</small>
              </div>
              <DangerButton small icon="plug" confirm={t('Disconnect {app}?', { app: app.name })} onConfirm={() => void disconnect(app)}>{t('Disconnect')}</DangerButton>
            </div>
          ))}
        </div>
      )}
      {changing && <NewPassword close={() => setChanging(false)} done={() => (void devices.reload(), void apps.reload())} />}
    </div>
  )
}

function NewPassword({ close, done }: { close: () => void; done: () => void }) {
  const me = useMe()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const apps = useMyApps().data ?? []
  const [save, busy] = useAction(
    async () => {
      await send('PATCH', '/api/me', { current, password })
      done()
      if (apps.length) return setSaved(true)
      toast(t('Your password is new. Other devices were signed out.'))
      close()
    },
    (e) => setWrong(e.message),
  )
  const [end, ending] = useAction(async () => {
    await send('DELETE', '/api/agents')
    toast(t('The apps are disconnected'))
    done()
    close()
  }, toastError)
  // The apps have keys of their own, so a new password does not stop them. Whoever changed it because it got around wants to know.
  if (saved)
    return (
      <Dialog title={t('Your password is new')} close={close} footer={<><Button onClick={close}>{t('Keep them')}</Button><Button kind="main" busy={ending} onClick={() => void end()}>{t('Disconnect all')}</Button></>}>
        <p className="soft">{t('Other devices were signed out. These apps still work for you: {apps}.', { apps: apps.map((app) => app.name).join(', ') })}</p>
        <p className="soft">{t('Did somebody else know the old password? Then disconnect them and connect them again.')}</p>
      </Dialog>
    )
  return (
    <Dialog title={t('Change password')} close={close} footer={<><Button onClick={close}>{t('Cancel')}</Button><Button kind="main" busy={busy} disabled={!current || password.length < 10} onClick={() => void save()}>{t('Save')}</Button></>}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), void save())}>
        <input type="text" name="username" autoComplete="username" value={me.login} readOnly hidden />
        <TextField label={t('Current password')} type="password" autoComplete="current-password" value={current} onChange={setCurrent} data-autofocus />
        <TextField label={t('New password')} type="password" autoComplete="new-password" value={password} onChange={setPassword} hint={t('At least 10 characters')} wrong={wrong} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
