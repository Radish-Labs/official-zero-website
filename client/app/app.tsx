import { Component, Suspense, lazy, useCallback, useEffect, useReducer, useState, type ComponentType, type ReactNode } from 'react'
import { api, forgetAll } from './api.ts'
import { navigate, useAddress } from './router.tsx'
import { BrandContext, SessionContext, type Me, type Session } from './session.tsx'
import { Brands, Door, Join, SetUp, SignIn } from './doors.tsx'
import { Shell } from './shell.tsx'
import { onLang } from './lang.ts'
import { keepLang, langChosen, t } from './i18n.ts'
import { Toasts } from '../ui/toast.tsx'
import { Empty, Worm } from '../ui/data.tsx'
import { Button } from '../ui/controls.tsx'
import { isBrand } from '../../shared/brands.ts'

/**
 * Each place loads when somebody goes there. A page gets the rest of its address in `rest`, so /zero/campaigns/ca_123 opens
 * Campaigns with rest = ['ca_123'].
 */
export type PlaceProps = { rest: string[] }
const place = (load: () => Promise<{ default: ComponentType<PlaceProps> }>) => lazy(load)
const PLACES: Record<string, ComponentType<PlaceProps>> = {
  overview: place(() => import('../features/overview/page.tsx')),
  calendar: place(() => import('../features/calendar/page.tsx')),
  library: place(() => import('../features/library/page.tsx')),
  campaigns: place(() => import('../features/campaigns/page.tsx')),
  pages: place(() => import('../features/pages/page.tsx')),
  live: place(() => import('../features/live/page.tsx')),
  analytics: place(() => import('../features/analytics/page.tsx')),
  profit: place(() => import('../features/profit/page.tsx')),
  connections: place(() => import('../features/connections/page.tsx')),
}
/** These fill the whole window, without the sidebar. */
const FULL: Record<string, ComponentType<PlaceProps>> = {
  review: place(() => import('../features/review/page.tsx')),
  editor: place(() => import('../features/pages/editor.tsx')),
}
const Consent = lazy(() => import('../features/agents/consent.tsx'))
const Together = lazy(() => import('../features/overview/together.tsx'))

class Net extends Component<{ children: ReactNode; at: string }, { broken: boolean }> {
  override state = { broken: false }
  static getDerivedStateFromError = () => ({ broken: true })
  override componentDidUpdate(before: { at: string }) {
    if (before.at !== this.props.at && this.state.broken) this.setState({ broken: false })
  }
  override render() {
    if (!this.state.broken) return this.props.children
    return (
      <div style={{ padding: 24 }}>
        <Empty icon="alert" title={t('This page could not be drawn.')} note={t('Your data is safe. Load the page again.')}>
          <Button onClick={() => location.reload()} icon="refresh">{t('Load again')}</Button>
        </Empty>
      </div>
    )
  }
}

export function App() {
  const [state, setState] = useState<{ me: Me | null; setup: boolean; mode: Session['mode']; build: string } | null>(null)
  const [offline, setOffline] = useState(false)
  const [words, redraw] = useReducer((n: number) => n + 1, 0)
  const address = useAddress()
  const load = useCallback(async () => {
    try {
      const next = await api('/api/me')
      if (next.me?.lang && !langChosen()) keepLang(next.me.lang)
      setState(next)
      setOffline(false)
    } catch {
      setOffline(true)
    }
  }, [])
  useEffect(() => {
    void load()
    const out = () => (forgetAll(), setState((old) => old && { ...old, me: null }))
    window.addEventListener('zfm:signed-out', out)
    window.addEventListener('zfm:me', load)
    const off = onLang(redraw)
    return () => {
      window.removeEventListener('zfm:signed-out', out)
      window.removeEventListener('zfm:me', load)
      off()
    }
  }, [load])
  return (
    <>
      <Net at={address}>
        <Suspense fallback={<Worm />}>{state ? <Route key={words} state={state} load={load} /> : offline ? <Offline again={load} /> : null}</Suspense>
      </Net>
      <Toasts />
    </>
  )
}

const Offline = ({ again }: { again: () => void }) => (
  <Door title={t('No connection')} note={t('No connection. Check your internet and try again.')} build="">
    <Button icon="refresh" onClick={again}>{t('Try again')}</Button>
  </Door>
)

function Route({ state, load }: { state: { me: Me | null; setup: boolean; mode: Session['mode']; build: string }; load: () => void }) {
  const address = useAddress()
  const [path] = address.split('?')
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'join' && parts[1]) return <Join token={parts[1]} build={state.build} done={load} />
  if (state.setup) return <SetUp build={state.build} done={load} />
  if (!state.me) return <SignIn build={state.build} done={load} />
  const session: Session = { me: state.me, mode: state.mode, build: state.build }
  return (
    <SessionContext.Provider value={session}>
      <Inside parts={parts} me={state.me} />
    </SessionContext.Provider>
  )
}

function Inside({ parts, me }: { parts: string[]; me: Me }) {
  const only = me.brands.length === 1 ? me.brands[0].id : null
  const [brand, section = 'overview', ...rest] = parts
  useEffect(() => {
    if (!brand && only) navigate(`/${only}`, { replace: true })
  }, [brand, only])
  if (brand === 'oauth') return <Consent />
  if (!brand) return only ? null : me.brands.length ? <Together /> : <Brands />
  if (!isBrand(brand)) return <Lost to="/" />
  if (!me.brands.some((b) => b.id === brand)) return <Lost to="/" note={t('You are not in the team of this brand. Ask its manager to add you.')} />
  const Full = FULL[section]
  const Place = PLACES[section]
  return (
    <BrandContext.Provider value={brand} key={brand}>
      {Full ? (
        <Full rest={rest} />
      ) : (
        <Shell active={section}>
          <Net at={parts.join('/')}>
            <Suspense fallback={<div />}>{Place ? <Place key={section} rest={rest} /> : <Lost to={`/${brand}`} />}</Suspense>
          </Net>
        </Shell>
      )}
    </BrandContext.Provider>
  )
}

const Lost = ({ to, note }: { to: string; note?: string }) => (
  <div style={{ padding: 24, minHeight: '60vh', display: 'grid', placeItems: 'center', background: 'var(--so-panel)' }}>
    <Empty icon="search" title={t('There is no page here.')} note={note}>
      <Button to={to} kind="main">{t('Go to the start')}</Button>
    </Empty>
  </div>
)
