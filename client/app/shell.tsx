import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Link, useAddress, useQuery } from './router.tsx'
import { useBrand, useBrandId, useCan, useMe, useSession } from './session.tsx'
import { refresh, useApi } from './api.ts'
import { t } from './i18n.ts'
import { Icon, PanelIcon, type IconName } from '../ui/icons.tsx'
import { cx } from '../ui/controls.tsx'
import { Menu, usePhone, type MenuItem } from '../ui/overlay.tsx'
import { initials, Worm } from '../ui/data.tsx'
import { Settings, isTab, type SettingsTab } from './settings.tsx'
import { LangHint } from './lang-hint.tsx'

export type NavItem = { id: string; label: string; icon: IconName; path: string; profit?: boolean; count?: 'review' | 'attention' }
/** The places of one brand. A thin line separates the daily work, the plans and the results. */
export const nav = (): (NavItem | null)[] => [
  { id: 'overview', label: t('Overview'), icon: 'overview', path: '' },
  { id: 'calendar', label: t('Calendar'), icon: 'calendar', path: '/calendar', count: 'review' },
  { id: 'library', label: t('Library'), icon: 'library', path: '/library' },
  null,
  { id: 'campaigns', label: t('Campaigns'), icon: 'campaigns', path: '/campaigns' },
  { id: 'pages', label: t('Pages'), icon: 'pages', path: '/pages' },
  { id: 'live', label: t('Live streams'), icon: 'live', path: '/live' },
  null,
  { id: 'analytics', label: t('Analytics'), icon: 'analytics', path: '/analytics' },
  { id: 'profit', label: t('Profit'), icon: 'profit', path: '/profit', profit: true },
  null,
  { id: 'connections', label: t('Connections'), icon: 'connections', path: '/connections' },
]

const NARROW = 'zfm-side'
/** What somebody chose counts. Without a choice, tablets and small windows get the narrow sidebar, because the page needs the room. */
function useNarrow() {
  const small = () => innerWidth < 1100
  const [chosen, setChosen] = useState(() => localStorage.getItem(NARROW))
  const [tight, setTight] = useState(small)
  useEffect(() => {
    const look = () => setTight(small())
    addEventListener('resize', look)
    return () => removeEventListener('resize', look)
  }, [])
  const narrow = chosen ? chosen === 'narrow' : tight
  const toggle = () => {
    const next = narrow ? 'wide' : 'narrow'
    localStorage.setItem(NARROW, next)
    setChosen(next)
  }
  return [narrow, toggle] as const
}
const ShellContext = createContext<{ openSettings: (tab?: SettingsTab) => void }>({ openSettings: () => {} })
export const useShell = () => useContext(ShellContext)

/** Watches the small numbers of the server and loads only what changed. */
export function usePulse(brand: string) {
  const seen = useRef<Record<string, number> | null>(null)
  useEffect(() => {
    let stop = false
    const look = async () => {
      if (document.hidden) return
      const response = await fetch(`/api/b/${brand}/pulse`, { headers: { 'X-ZFM': '1' } }).catch(() => null)
      if (stop || !response) return
      if (response.status === 401) return void window.dispatchEvent(new Event('zfm:signed-out'))
      if (!response.ok) return
      const now = (await response.json()) as Record<string, number>
      const before = seen.current
      seen.current = now
      if (!before) return
      const changed = Object.keys(now).filter((area) => now[area] !== before[area])
      if (!changed.length) return
      for (const area of changed) for (const part of AREAS[area] ?? [area]) refresh(`/api/b/${brand}/${part}`)
      refresh(`/api/b/${brand}/overview`)
    }
    seen.current = null
    void look()
    const timer = setInterval(look, 20_000)
    const back = () => !document.hidden && void look()
    document.addEventListener('visibilitychange', back)
    return () => {
      stop = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
    }
  }, [brand])
}
/** Which addresses show something from which part of the data. */
const AREAS: Record<string, string[]> = {
  posts: ['board', 'posts', 'counts', 'connections'],
  accounts: ['accounts', 'connections', 'board'],
  assets: ['assets'],
  campaigns: ['campaigns', 'links'],
  pages: ['pages'],
  live: ['live', 'streams'],
  metrics: ['analytics', 'metrics'],
  profit: ['profit', 'campaigns'],
  team: ['team'],
  agents: ['agents', 'activity'],
}

function Side({ open, close, active, narrow, toggle, counts, onSettings, onBrand }: { open: boolean; close: () => void; active: string; narrow: boolean; toggle: () => void; counts: Record<string, number>; onSettings: (tab?: SettingsTab) => void; onBrand: (anchor: HTMLElement) => void }) {
  const me = useMe()
  const brand = useBrand()
  const { build, mode } = useSession()
  const can = useCan()
  const phone = usePhone()
  const box = useRef<HTMLElement>(null)
  const [glide, setGlide] = useState<{ y: number; on: boolean; moving: boolean }>({ y: 0, on: false, moving: false })
  const role = me.owner ? t('Owner') : t(ROLE[me.brands.find((b) => b.id === brand.id)!.role])
  return (
    <aside className={cx('so-side', open && 'is-open')} aria-label={t('Menu')} hidden={phone && !open}>
      {!phone && (
        <div className="so-head">
          <button type="button" className="so-toggle" onClick={toggle} aria-label={narrow ? t('Widen the sidebar') : t('Narrow the sidebar')} aria-expanded={!narrow}>
            <PanelIcon />
          </button>
          {me.brands.length > 1 ? (
            <button type="button" className="so-brand" aria-haspopup="menu" title={narrow ? brand.name : undefined} onClick={(e) => onBrand(e.currentTarget)} aria-label={t('Change brand. Now: {brand}', { brand: brand.name })}>
              {/* Beside the icons there is only room for the letters. */}
              <i aria-hidden="true">{brand.mark}</i>
              <span>
                <strong>{brand.name}</strong>
                <small>{t('Marketing')}</small>
              </span>
              <Icon name="down" />
            </button>
          ) : (
            <div className="so-brand">
              <span>
                <strong>{brand.name}</strong>
                <small>{t('Marketing')}</small>
              </span>
            </div>
          )}
        </div>
      )}
      {phone && me.brands.length > 1 && (
        <div className="so-brands" role="group" aria-label={t('Brands')}>
          {me.brands.map((b) => (
            <Link key={b.id} to={`/${b.id}`} className={cx(b.id === brand.id && 'is-active')} aria-current={b.id === brand.id ? 'true' : undefined} onClick={close}>
              {b.name}
            </Link>
          ))}
          <Link to="/" className="is-all" aria-label={t('All brands together')} onClick={close}>
            <Icon name="grid" />
          </Link>
        </div>
      )}
      <nav
        className="so-nav"
        ref={box}
        aria-label={t('Places')}
        onPointerLeave={() => setGlide((g) => ({ ...g, on: false }))}
      >
        <span className={cx('so-glide', glide.on && 'is-on', glide.moving && 'is-moving')} style={{ transform: `translateY(${glide.y}px)` }} />
        {nav().map((item, i) =>
          !item ? (
            <hr key={i} />
          ) : item.profit && !can('profit') ? null : (
            <Link
              key={item.id}
              to={`/${brand.id}${item.path}`}
              className={cx('so-item', active === item.id && 'is-active')}
              aria-current={active === item.id ? 'page' : undefined}
              title={narrow ? item.label : undefined}
              onClick={close}
              onPointerEnter={(e) => {
                if (e.pointerType !== 'mouse') return
                const y = e.currentTarget.offsetTop
                setGlide((g) => ({ y, on: active !== item.id, moving: g.on }))
              }}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {!!item.count && !!counts[item.count] && <i className="so-count">{counts[item.count]}</i>}
            </Link>
          ),
        )}
      </nav>
      <div className="so-foot">
        <button type="button" className="so-profile" onClick={() => onSettings('account')} aria-label={t('Your account')}>
          <span className="so-face">{initials(me.name)}</span>
          <span>
            <strong>{me.name}</strong>
            <small>{phone ? `${brand.name} · ${role}` : role}</small>
          </span>
          {phone && <Icon name="next" className="ic push faint" />}
        </button>
        {!phone && (
          <button type="button" className="so-item" onClick={() => onSettings()} title={narrow ? t('Settings') : undefined}>
            <Icon name="settings" />
            <span>{t('Settings')}</span>
          </button>
        )}
        <p className="so-build">{mode === 'demo' ? t('Demo') + ' · ' : ''}Build {build}</p>
      </div>
    </aside>
  )
}
export const ROLE = { viewer: 'Viewer', creator: 'Creator', approver: 'Approver', manager: 'Manager' } as const

/** Moon and sun, with the whole page fading from one to the other. */
export function ThemeButton() {
  return (
    <button type="button" className="so-theme" aria-label={t('Light or dark')} title={t('Light or dark')} onClick={() => setTheme(document.documentElement.dataset.adminTheme === 'light' ? 'dark' : 'light')}>
      <span className="moon"><Icon name="moon" /></span>
      <span className="sun"><Icon name="sun" /></span>
    </button>
  )
}
export type ThemeChoice = 'dark' | 'light' | 'system'
export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem('zfm-theme', choice)
  } catch {}
  const apply = () => (window as unknown as { zfmLook: () => void }).zfmLook()
  if ('startViewTransition' in document && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(() => flushSync(apply))
  else apply()
}

function Dock({ active, menuOpen, onMenu, counts }: { active: string; menuOpen: boolean; onMenu: () => void; counts: Record<string, number> }) {
  const brand = useBrandId()
  const items = nav().filter((item): item is NavItem => !!item && ['overview', 'calendar', 'campaigns'].includes(item.id))
  return (
    <nav className="so-dock" aria-label={t('Places')}>
      {items.map((item) => (
        <Link key={item.id} to={`/${brand}${item.path}`} className={cx(!menuOpen && active === item.id && 'is-active')} aria-current={active === item.id ? 'page' : undefined} onClick={() => menuOpen && onMenu()}>
          <i>
            <Icon name={item.icon} />
            {!!item.count && !!counts[item.count] && <b>{counts[item.count] > 99 ? '99+' : counts[item.count]}</b>}
          </i>
          {item.label}
        </Link>
      ))}
      <button type="button" className={cx(menuOpen && 'is-active')} aria-expanded={menuOpen} onClick={onMenu}>
        <i>
          <Icon name="menu" />
        </i>
        {t('Menu')}
      </button>
    </nav>
  )
}

/** Everything around a page of one brand: sidebar, or dock and Menu page on phones. */
export function Shell({ active, children }: { active: string; children: ReactNode }) {
  const phone = usePhone()
  const brand = useBrandId()
  const me = useMe()
  const address = useAddress()
  const [narrow, toggle] = useNarrow()
  const [menuOpen, setMenuOpen] = useState(false)
  const [settings, setSettings] = useState<SettingsTab | null>(null)
  const [brandAnchor, setBrandAnchor] = useState<HTMLElement | null>(null)
  usePulse(brand)
  const { data } = useApi<{ review: number }>(`/api/b/${brand}/counts`)
  const counts = { review: data?.review ?? 0 }
  useEffect(() => setMenuOpen(false), [address, phone])
  const openSettings = useCallback((tab: SettingsTab = 'look') => setSettings(tab), [])
  // “Invite your team” on the overview leads here with the part of the settings.
  const [query, change] = useQuery()
  const asked = query.get('settings')
  useEffect(() => {
    if (asked === null) return
    change({ settings: null })
    if (isTab(asked)) setSettings(asked)
  }, [asked])
  const brands: MenuItem[] = [
    ...me.brands.map((b) => ({ label: b.name, note: b.id === brand ? t('You are here') : undefined, icon: (b.id === brand ? 'check' : 'next') as IconName, to: `/${b.id}` })),
    'line',
    { label: t('All brands together'), icon: 'grid', to: '/' },
  ]
  return (
    <ShellContext.Provider value={{ openSettings }}>
      <div className={cx('so-app', narrow && 'is-narrow')}>
        <Side open={menuOpen} close={() => setMenuOpen(false)} active={active} narrow={narrow} toggle={toggle} counts={counts} onSettings={openSettings} onBrand={setBrandAnchor} />
        <main className="so-work" id="content">
          {children}
        </main>
        {phone && <Dock active={active} menuOpen={menuOpen} onMenu={() => setMenuOpen(!menuOpen)} counts={counts} />}
      </div>
      {brandAnchor && <Menu items={brands} anchor={brandAnchor} align="start" close={() => setBrandAnchor(null)} label={t('Brands')} />}
      {settings && <Settings start={settings} close={() => setSettings(null)} />}
      <LangHint />
    </ShellContext.Provider>
  )
}

/** What stands there while the code of a page is on its way, so a slow phone does not show an empty screen. */
export const Coming = ({ place }: { place: string }) => (
  <Page title={nav().find((item) => item?.id === place)?.label ?? ''}>
    <Worm />
  </Page>
)

type PageProps = {
  title: ReactNode
  /** One short line under the title, only on computers. Never repeat the title. */
  note?: ReactNode
  /** The name for the browser tab, when the title is not plain text. */
  name?: string
  back?: string
  /** Small numbers on the dark bar. */
  stats?: { label: string; value: ReactNode; hot?: boolean; extra?: boolean; onClick?: () => void }[]
  actions?: ReactNode
  /** The page draws its own edges, for example the calendar. */
  flush?: boolean
  children: ReactNode
}
/** The title tab, the dark bar and the scrolling body of a page. */
export function Page({ title, note, name, back, stats, actions, flush, children }: PageProps) {
  const phone = usePhone()
  const me = useMe()
  const brand = useBrand()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const text = name ?? (typeof title === 'string' ? title : '')
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (text) document.title = `${text} · ${brand.name}`
  }, [text, brand.name])
  useEffect(() => void body.current?.scrollTo(0, 0), [])
  return (
    <>
      <header className="so-top">
        <div className={cx('so-title', !note && 'is-plain')}>
          {phone && me.brands.length > 1 && (back ? <small className="so-where">{brand.name}</small> : (
            <button type="button" className="so-where" onClick={(e) => setAnchor(e.currentTarget)} aria-haspopup="menu" aria-label={t('Change brand. Now: {brand}', { brand: brand.name })}>
              {brand.name}
              <Icon name="down" />
            </button>
          ))}
          <h1>
            {back ? (
              <Link to={back} className="so-back tap" style={{ textDecoration: 'none' }}>
                <Icon name="back" size={phone ? 18 : 20} />
                <span className="clip">{title}</span>
              </Link>
            ) : (
              title
            )}
          </h1>
          {note && <p>{note}</p>}
        </div>
        {!!stats?.length && (
          <div className="so-stats">
            {stats.map((s) =>
              s.onClick ? (
                <button key={s.label} type="button" className={cx('so-stat', s.hot && 'is-hot', s.extra && 'is-extra')} onClick={s.onClick}>
                  <span>{s.label}</span>
                  <strong>{s.value}</strong>
                </button>
              ) : (
                <div key={s.label} className={cx('so-stat', s.hot && 'is-hot', s.extra && 'is-extra')}>
                  <span>{s.label}</span>
                  <strong>{s.value}</strong>
                </div>
              ),
            )}
          </div>
        )}
        <div className="so-tools">
          {actions}
          <ThemeButton />
        </div>
      </header>
      <div className={cx('so-body', flush && 'is-flush')} ref={body} data-scroll>
        {children}
      </div>
      {anchor && (
        <Menu
          anchor={anchor}
          close={() => setAnchor(null)}
          label={t('Brands')}
          items={[...me.brands.map((b) => ({ label: b.name, icon: (b.id === brand.id ? 'check' : 'next') as IconName, to: `/${b.id}` })), { label: t('All brands together'), icon: 'grid', to: '/' }]}
        />
      )}
    </>
  )
}

/** A button on the dark bar. */
export function Tool({ icon, label, main, onClick, to, only }: { icon: IconName; label: string; main?: boolean; onClick?: () => void; to?: string; only?: boolean }) {
  const phone = usePhone()
  const bare = only || (phone && !main)
  const inside = (
    <>
      <Icon name={icon} />
      {!bare && <span>{label}</span>}
    </>
  )
  const classes = cx('so-tool', main && 'is-main', bare && 'is-icon')
  return to ? (
    <Link to={to} className={classes} aria-label={label} title={main ? undefined : label}>{inside}</Link>
  ) : (
    <button type="button" className={classes} onClick={onClick} aria-label={label} title={main ? undefined : label}>
      {inside}
    </button>
  )
}
