import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api, useAction, useApi } from './api.ts'
import { Link, navigate } from './router.tsx'
import { useSession } from './session.tsx'
import { t } from './i18n.ts'
import { Button } from '../ui/controls.tsx'
import { Icon } from '../ui/icons.tsx'
import { Ready } from '../ui/data.tsx'
import { toast } from '../ui/toast.tsx'
import { BRANDS } from '../../shared/brands.ts'
import { ROLE, ThemeButton } from './shell.tsx'
import type { Invitation } from '../../shared/types.ts'

export const Mark = () => (
  <span className="so-mark" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <path d="M12 3.2 19.6 7.6v8.8L12 20.8 4.4 16.4V7.6z" />
      <path d="m8.2 14 2.7-3 2.3 2 2.7-3.2" />
    </svg>
  </span>
)

export function Door({ title, note, children, build }: { title: string; note?: ReactNode; children: ReactNode; build: string }) {
  document.title = `${title} · Zero Foods Marketing`
  return (
    <main className="so-sign">
      <div>
        <header>
          <Mark />
          <h1>{title}</h1>
          {note && <p>{note}</p>}
        </header>
        {children}
      </div>
      <footer>Build {build}</footer>
    </main>
  )
}
const Go = ({ busy, label }: { busy: boolean; label: string }) => (
  <button type="submit" className="so-go" disabled={busy} aria-label={label}>
    {busy ? <span className="spin" /> : <Icon name="next" />}
  </button>
)

/** The way to the sign-in in Executive, and back to this very page. */
export const signInAddress = (to = location.pathname + location.search) => `/api/staff/start?to=${encodeURIComponent(to)}`

/** With one account for all dashboards nobody signs in here. Whoever is signed in there is back before they notice. */
export function Enter({ build }: { build: string }) {
  // Should the way there and back ever end where it began, it stops here after three rounds, with a button.
  const [stuck] = useState(() => {
    const rounds = (sessionStorage.getItem('zfm:enter') ?? '').split(' ').filter((at) => Date.now() - Number(at) < 20_000)
    sessionStorage.setItem('zfm:enter', [...rounds, Date.now()].join(' '))
    return rounds.length >= 3
  })
  useEffect(() => {
    if (!stuck) location.replace(signInAddress())
  }, [stuck])
  return stuck ? <SignedOut build={build} /> : null
}

export function SignedOut({ build }: { build: string }) {
  const why = new URLSearchParams(location.search).get('why')
  return (
    <Door
      title="Zero Foods Marketing"
      note={why === 'unreachable' ? t('The accounts cannot be reached right now. Try again in a moment.') : t('That did not work. Try once more. If it happens again, allow cookies in this browser.')}
      build={build}
    >
      <Button kind="main" tall onClick={() => location.assign(signInAddress('/'))}>{t('Sign in')}</Button>
    </Door>
  )
}

export function SignIn({ build, done }: { build: string; done: () => void }) {
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState('')
  const [forgot, setForgot] = useState(false)
  const [run, busy] = useAction(
    async () => {
      await api('/api/sign-in', { body: { login, password } })
      done()
    },
    // The accounts were switched on while this page was open.
    (e) => (e.code === 'accounts' ? done() : setWrong(e.message), setPassword('')),
  )
  if (forgot) return <Forgot build={build} done={done} back={() => setForgot(false)} />
  return (
    <Door title="Zero Foods Marketing" build={build}>
      <form onSubmit={(e: FormEvent) => (e.preventDefault(), setWrong(''), void run())}>
        <label className="sr" htmlFor="login">{t('Email or username')}</label>
        <input id="login" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder={t('Email or username')} value={login} onChange={(e) => setLogin(e.target.value)} autoFocus />
        <div className="so-pin">
          <label className="sr" htmlFor="password">{t('Password')}</label>
          <input id="password" name="password" type="password" autoComplete="current-password" placeholder={t('Password')} value={password} onChange={(e) => setPassword(e.target.value)} />
          <Go busy={busy} label={t('Sign in')} />
        </div>
        {wrong && <p className="so-wrong" role="alert">{wrong}</p>}
      </form>
      <Button kind="plain" onClick={() => setForgot(true)}>{t('Forgot the password?')}</Button>
    </Door>
  )
}

/** Everybody gets a link from the manager. Nobody can make one for the owner, so the owner comes back with a code on the host. */
function Forgot({ build, done, back }: { build: string; done: () => void; back: () => void }) {
  const [owner, setOwner] = useState(false)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState('')
  const [run, busy] = useAction(
    async () => {
      const { login } = await api<{ login: string }>('/api/recover', { body: { code, password } })
      toast(t('You sign in with {login}', { login }), { note: t('Every device and every connected app was signed out.') })
      done()
    },
    (e) => setWrong(e.message),
  )
  return (
    <Door
      title={t('Forgot the password?')}
      note={owner ? t('Put a new SETUP_CODE into the settings of the host, start the dashboard again, and enter it here.') : t('Ask the manager of your brand for a link. It is under Settings, Team, behind your name.')}
      build={build}
    >
      {owner && (
        <form onSubmit={(e: FormEvent) => (e.preventDefault(), setWrong(''), void run())}>
          <label className="sr" htmlFor="code">{t('Setup code from the host settings')}</label>
          <input id="code" autoComplete="off" autoFocus placeholder={t('Setup code from the host settings')} value={code} onChange={(e) => setCode(e.target.value)} />
          <div className="so-pin">
            <label className="sr" htmlFor="password">{t('New password')}</label>
            <input id="password" type="password" autoComplete="new-password" placeholder={t('At least 10 characters')} value={password} onChange={(e) => setPassword(e.target.value)} />
            <Go busy={busy} label={t('Start')} />
          </div>
          {wrong && <p className="so-wrong" role="alert">{wrong}</p>}
        </form>
      )}
      <div className="stack tight" style={{ justifyItems: 'center' }}>
        {!owner && <Button onClick={() => setOwner(true)}>{t('I am the owner')}</Button>}
        <Button kind="plain" onClick={back}>{t('Go to sign in')}</Button>
      </div>
    </Door>
  )
}

export function SetUp({ build, done }: { build: string; done: () => void }) {
  const [form, setForm] = useState({ code: '', name: '', login: '', password: '' })
  const [wrong, setWrong] = useState('')
  const [run, busy] = useAction(
    async () => {
      await api('/api/set-up', { body: form })
      done()
    },
    (e) => setWrong(e.message),
  )
  const field = (key: keyof typeof form, label: string, extra: Record<string, unknown> = {}) => (
    <>
      <label className="sr" htmlFor={key}>{label}</label>
      <input id={key} placeholder={label} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...extra} />
    </>
  )
  return (
    <Door title={t('Set up the dashboard')} note={t('This happens once. You become the owner and can open every brand.')} build={build}>
      <form onSubmit={(e: FormEvent) => (e.preventDefault(), setWrong(''), void run())}>
        {field('code', t('Setup code from the host settings'), { autoComplete: 'off', autoFocus: true })}
        {field('name', t('Your name'), { autoComplete: 'name' })}
        {field('login', t('Email or username'), { autoComplete: 'username', autoCapitalize: 'none' })}
        <div className="so-pin">
          {field('password', t('Choose a password with 10 characters or more'), { type: 'password', autoComplete: 'new-password' })}
          <Go busy={busy} label={t('Start')} />
        </div>
        {wrong && <p className="so-wrong" role="alert">{wrong}</p>}
      </form>
    </Door>
  )
}

export function Join({ token, build, done }: { token: string; build: string; done: () => void }) {
  const invite = useApi<Invitation>(`/api/join/${token}`)
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState('')
  const [run, busy] = useAction(
    async () => {
      await api(`/api/join/${token}`, { body: { password } })
      navigate('/', { replace: true })
      done()
    },
    (e) => setWrong(e.message),
  )
  if (invite.error)
    return (
      <Door title={t('This link does not work')} note={invite.error.message} build={build}>
        <Link className="btn is-ghost" to="/">{t('Go to sign in')}</Link>
      </Door>
    )
  return (
    <Ready of={invite}>
      {(data) => (
        <Door
          title={t('Hello {name}', { name: data.name })}
          note={data.kind === 'reset' ? t('Choose a new password.') : t('Choose a password. You sign in with {login}.', { login: data.login })}
          build={build}
        >
          <form onSubmit={(e: FormEvent) => (e.preventDefault(), setWrong(''), void run())}>
            <input type="text" name="username" autoComplete="username" value={data.login} readOnly hidden />
            <div className="so-pin">
              <label className="sr" htmlFor="password">{t('New password')}</label>
              <input id="password" type="password" autoComplete="new-password" autoFocus placeholder={t('At least 10 characters')} value={password} onChange={(e) => setPassword(e.target.value)} />
              <Go busy={busy} label={t('Start')} />
            </div>
            {wrong && <p className="so-wrong" role="alert">{wrong}</p>}
          </form>
          {data.kind === 'join' && (
            <p className="faint" style={{ textAlign: 'center' }}>{data.brands.map((b) => `${BRANDS[b.id].name}: ${t(ROLE[b.role])}`).join(' · ')}</p>
          )}
        </Door>
      )}
    </Ready>
  )
}

/** People with one brand never see this. */
export function Brands() {
  const { me, build } = useSession()
  return (
    <>
      <div style={{ position: 'fixed', top: 14, right: 14, zIndex: 2 }}>
        <ThemeButton />
      </div>
      <Door title={t('Which brand?')} build={build}>
        <nav className="brands" aria-label={t('Brands')}>
          {me.brands.map((b) => (
            <Link key={b.id} to={`/${b.id}`} className="brand-row">
              <span>{BRANDS[b.id].mark}</span>
              <span className="grow">
                <strong>{b.name}</strong>
                <small>{t(BRANDS[b.id].about)}</small>
              </span>
              <Icon name="next" />
            </Link>
          ))}
          {!me.brands.length && <p className="soft" style={{ textAlign: 'center' }}>{t('You are not in a team yet. Ask a brand manager to add you.')}</p>}
        </nav>
      </Door>
    </>
  )
}
