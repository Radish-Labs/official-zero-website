import { useEffect, useState } from 'react'
import { api, forgetAll, send, useAction, useApi } from '../../app/api.ts'
import { Door, Mark, signInAddress } from '../../app/doors.tsx'
import { t, tn } from '../../app/i18n.ts'
import { useMe, useSession } from '../../app/session.tsx'
import { ROLE } from '../../app/shell.tsx'
import { Button, Check, Chip, Segmented, Switch } from '../../ui/controls.tsx'
import { Alert, Ready, ago } from '../../ui/data.tsx'
import { toastError } from '../../ui/toast.tsx'
import { allows, SCOPES, type Need, type Role, type Scope } from '../../../shared/access.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import './agents.css'

type Ask = {
  app: { name: string; via: 'claude.ai' | 'chatgpt.com' | 'local'; host: string }
  person: string
  brands: { id: BrandId; role: Role; profit: boolean }[]
  scopes: { id: Scope; need: Need; asked: boolean; on: boolean }[]
  earlier: { n: number; usedAt: number | null }
  lengths: number[]
}

/** The question that Claude or ChatGPT brings a person to. Nothing is allowed until they press the button. */
export default function Consent() {
  const { build } = useSession()
  const query = location.search.slice(1)
  const ask = useApi<Ask>(`/api/agents/ask?${query}`)
  if (ask.error)
    return (
      <Door title={t('This request does not work any more')} note={t('Go back to the app and connect again. Nothing was allowed.')} build={build}>
        <Button kind="main" tall to="/">{t('Open the dashboard')}</Button>
      </Door>
    )
  return <Ready of={ask}>{(data) => <Question ask={data} query={query} />}</Ready>
}

const LENGTH: Record<number, string> = { 30: '30 days', 90: '90 days', 365: '1 year' }

function Question({ ask, query }: { ask: Ask; query: string }) {
  const me = useMe()
  const { name, via } = ask.app
  const [brands, setBrands] = useState<BrandId[]>(ask.brands.map((b) => b.id))
  const [scopes, setScopes] = useState<Scope[]>(ask.scopes.filter((s) => s.on).map((s) => s.id))
  const [days, setDays] = useState('90')
  const [replace, setReplace] = useState(ask.earlier.n > 0)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    document.title = `${name} · Zero Foods Marketing`
  }, [name])
  const go = ({ to }: { to: string }) => {
    setGone(true)
    location.assign(to)
  }
  const [allow, allowing] = useAction(async () => go(await send('POST', '/api/agents/allow', { query, brands, scopes, days: Number(days), replace })), toastError)
  const [deny, denying] = useAction(async () => go(await send('POST', '/api/agents/deny', { query })), toastError)
  const [other, leaving] = useAction(async () => {
    const { next } = await api<{ next: string | null }>('/api/sign-out', { method: 'POST' })
    forgetAll()
    if (next) return location.assign(signInAddress())
    window.dispatchEvent(new Event('zfm:signed-out'))
  }, toastError)

  // Only what the chosen brands allow. A viewer of ZFIT cannot lend anybody the right to write there.
  const works = (need: Need) => ask.brands.some((b) => brands.includes(b.id) && allows(b, need))
  const only = ask.brands.length === 1 ? BRANDS[ask.brands[0].id].name : null

  return (
    <main className="ag-door">
      <div>
        <header>
          <Mark />
          <h1>{t('Let {app} work in Marketing?', { app: name })}</h1>
          <p>
            {only ? t('{app} works for you in {brand}, and only does what you choose here.', { app: name, brand: only }) : t('{app} works for you, and only does what you choose here.', { app: name })}{' '}
            <strong>{t('{app} can never approve or publish. Only people do that.', { app: name })}</strong>
          </p>
        </header>

        {via === 'local' && (
          <Alert tone="amber" title={t('This app runs on your computer')}>
            {t('It calls itself “{app}”. Only continue if you started it yourself just now.', { app: name })}
          </Alert>
        )}

        {!ask.brands.length ? (
          <Alert tone="amber" title={t('You are not in the team of a brand yet')}>{t('Ask the manager of the brand to add you. Then connect again.')}</Alert>
        ) : (
          <>
            {!only && (
              <section>
                <h2>{t('In which brands?')}</h2>
                <div className="chips">
                  {ask.brands.map((b) => (
                    <Chip key={b.id} pressed={brands.includes(b.id)} icon={brands.includes(b.id) ? 'check' : undefined} onClick={() => setBrands(brands.includes(b.id) ? brands.filter((x) => x !== b.id) : [...brands, b.id])}>
                      {BRANDS[b.id].name}
                      {!me.owner && <span className="faint">{t(ROLE[b.role])}</span>}
                    </Chip>
                  ))}
                </div>
              </section>
            )}

            <section>
              <h2>{t('What may it do?')}</h2>
              <ul className="ag-list">
                {ask.scopes.map(({ id, need }) => {
                  const about = SCOPES.find((s) => s.id === id)!
                  const possible = works(need)
                  return (
                    <li key={id}>
                      <div>
                        <strong>{t(about.label)}</strong>
                        <small>{possible || id === 'read' ? t(about.about) : t('Not in the brands that you chose')}</small>
                      </div>
                      {id === 'read' ? (
                        <span className="ag-always">{t('Always')}</span>
                      ) : (
                        <Switch label={t(about.label)} checked={possible && scopes.includes(id)} disabled={!possible} onChange={(on) => setScopes(on ? [...scopes, id] : scopes.filter((x) => x !== id))} />
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="ag-side">
              <h2>{t('For how long?')}</h2>
              <Segmented label={t('For how long?')} value={days} onChange={setDays} options={ask.lengths.map((n) => ({ value: String(n), label: t(LENGTH[n] ?? '{n} days', { n }) }))} />
            </section>

            {ask.earlier.n > 0 && (
              <Check checked={replace} onChange={setReplace}>
                {tn(ask.earlier.n, 'End my earlier {app} connection', 'End my {n} earlier {app} connections', { app: name })}
                {ask.earlier.usedAt && <small className="faint">{t('Last used {when}', { when: ago(ask.earlier.usedAt) })}</small>}
              </Check>
            )}
          </>
        )}
      </div>
      <footer>
        <div>
          {ask.brands.length > 0 && (
            <Button kind="main" tall busy={allowing || gone} disabled={!brands.length || denying} onClick={() => void allow()}>
              {t('Allow')}
            </Button>
          )}
          <Button tall busy={denying} disabled={allowing || gone} onClick={() => void deny()}>{t('Don’t allow')}</Button>
          <p>
            {t('Signed in as {name}', { name: ask.person })}
            <button type="button" className="ag-other tap" disabled={leaving} onClick={() => void other()}>{t('Use another account')}</button>
          </p>
        </div>
      </footer>
    </main>
  )
}
