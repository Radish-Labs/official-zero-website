import { useEffect, useState, type ReactNode } from 'react'
import { refresh, send, useAction, useApi } from '../../app/api.ts'
import { useQuery } from '../../app/router.tsx'
import { useAt, useBrand, useCan, useGo, useMe } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { Button, CopyButton, cx } from '../../ui/controls.tsx'
import { Alert, Dot, Ready, ago } from '../../ui/data.tsx'
import { Confirm, Dialog, MoreMenu, Sheet, type MenuItem } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { LIVE_RULES, type LiveConnection, type LiveService } from '../../../shared/live.ts'

type Provider = LiveService['provider']
type Answer = { services: LiveService[]; can: boolean }

/** What Google or Facebook sent back, in words. Only 'ok' and 'choose' mean that something was connected. */
const ANSWERS: Record<string, string> = {
  trouble: '{platform} is connected, but a live is not possible yet. The reason is below.',
  denied: 'Nothing was connected, because the permission was not given.',
  rights: 'One permission was switched off. Connect {platform} again and leave every permission switched on.',
  failed: '{platform} did not finish the connection. Try again in a few minutes.',
  old: 'That took too long, or somebody else was signed in here. Connect it again.',
  'no-channel': 'This Google account has no YouTube channel. Choose the account that owns the channel of the brand.',
  'no-page': 'No Page came along. Connect Facebook again and tick the Page of the brand.',
  'other-brand': 'This channel is connected to another brand already. One channel belongs to one brand.',
  'other-channel': 'That was another channel than before, and lives still exist on the old one. Nothing was changed. Choose the old channel, or cancel its lives first.',
  'no-permission': 'Only a manager can connect an account.',
}
/** Connected, but the platform allows no live yet: that is not a success. */
const sayConnected = (state: LiveConnection['state'], platform: string) =>
  state === 'ok' ? toast(t('{platform} is connected. Lives can be made from here.', { platform })) : toast(t(ANSWERS.trouble, { platform }), { tone: 'info' })
const nameOf = (provider: string | null) => (provider === 'facebook' ? 'Facebook' : 'YouTube')

/** Reads the answer in the address after the visit to Google or Facebook, and shows it once. */
export function useConnectAnswer() {
  const [query, change] = useQuery()
  const at = useAt()
  const word = query.get('connect')
  useEffect(() => {
    if (!word) return
    const provider = query.get('with')
    const platform = nameOf(provider)
    if (word === 'ok' || word === 'trouble') sayConnected(word, platform)
    else if (word === 'choose') toast(t('Choose the Page of this brand.'), { tone: 'info' })
    else toast(t(ANSWERS[word] ?? ANSWERS.failed, { platform }), { tone: 'error' })
    refresh(at('/live'))
    change({ connect: null, with: null, id: null, setup: word === 'ok' ? null : provider })
  }, [word]) // eslint-disable-line react-hooks/exhaustive-deps
}

export function ConnectionSheet({ close, only }: { close: () => void; only?: Provider }) {
  return (
    <Sheet title={only ? t('Connect {platform}', { platform: nameOf(only) }) : t('Connections for live streams')} close={close}>
      {/* The Connections page shows this list under a head of its own, so the sentence stands here and not in the list. */}
      <div className="stack loose">
        {!only && <p className="lv-hint">{t('Only YouTube and Facebook let a dashboard run a live.')}</p>}
        <LiveConnections only={only} />
      </div>
    </Sheet>
  )
}

/**
 * The YouTube and Facebook connections of this brand: connect, choose a Page, check, disconnect. The Connections page shows the same
 * component; `back` is the page to come back to after the visit to Google or Facebook.
 */
export function LiveConnections({ only, back }: { only?: Provider; back?: string }) {
  const at = useAt()
  const loaded = useApi<Answer>(at('/live/connections'))
  return (
    <Ready of={loaded}>
      {(data) => (
        <div className="stack loose">
          {data.services.filter((service) => !only || service.provider === only).map((service) => (
            <Service key={service.provider} service={service} back={back} />
          ))}
          {!only && (
            <section className="stack tight">
              <h3 className="lv-h3">{t('TikTok, Instagram and Shopee')}</h3>
              <p className="lv-hint">{t('These lives start in the app of the platform. There is nothing to connect. Plan them here, and use the clock, the rundown and the results.')}</p>
            </section>
          )}
        </div>
      )}
    </Ready>
  )
}

function Service({ service, back }: { service: LiveService; back?: string }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const brand = useBrand()
  const { provider } = service
  const platform = nameOf(provider)
  const manage = can('manage')
  const [connect, busy] = useAction(async (accountId: string | null) => {
    const { url } = await send<{ url: string }>('POST', at('/live/connections'), { provider, accountId, back: back ?? go('/live') })
    location.assign(url)
    // The page is about to change. The button stays busy until then.
    await new Promise((done) => setTimeout(done, 4000))
  }, toastError)
  const waiting = service.connections.find((one) => one.state === 'new')
  const free = service.connections.filter((one) => one.state !== 'new' && !service.accounts.some((a) => a.id === one.accountId))
  const joined = service.connections.filter((one) => one.state !== 'new')
  const ask = service.accounts.length + free.length > joined.length || !joined.length || joined.some((one) => one.problem?.fix === 'connect')
  return (
    <section className="lv-service">
      <header>
        <PlatformIcon platform={provider} size={22} />
        <h3>{platform}</h3>
        {!service.configured && <span className="state"><Dot ring />{t('Not set up')}</span>}
      </header>
      {!service.configured ? (
        <SetUp service={service} />
      ) : (
        <>
          {waiting && <Choose connection={waiting} />}
          {!waiting && <ul className="lv-accounts">
            {service.accounts.map((account) => {
              const connection = service.connections.find((one) => one.accountId === account.id && one.state !== 'new')
              return connection ? (
                <Connected key={account.id} connection={connection} again={() => void connect(account.id)} busy={busy} />
              ) : (
                <li key={account.id}>
                  <div>
                    <strong>{account.handle}</strong>
                    <span className="state"><Dot ring />{t('Not connected')}</span>
                  </div>
                  {manage && <Button kind="main" small busy={busy} onClick={() => void connect(account.id)}>{t('Connect')}</Button>}
                </li>
              )
            })}
            {free.map((connection) => (
              <Connected key={connection.id} connection={connection} again={() => void connect(null)} busy={busy} />
            ))}
            {!service.accounts.length && !free.length && (
              <li>
                <div>
                  <strong>{t('No {platform} account yet', { platform })}</strong>
                  <small>{t('Connect the one of {brand}. It is added to the accounts by itself.', { brand: brand.name })}</small>
                </div>
                {manage && <Button kind="main" small busy={busy} onClick={() => void connect(null)}>{t('Connect')}</Button>}
              </li>
            )}
          </ul>}
          {ask && !waiting && <p className="lv-hint">
            {manage
              ? provider === 'youtube'
                ? t('Google asks for permission. Choose the account that owns the channel, and leave every permission switched on.')
                : t('Facebook asks for permission. Tick only the Page of this brand, and leave every permission switched on.')
              : t('Only a manager can connect an account.')}
          </p>}
          <Needs provider={provider} />
        </>
      )}
    </section>
  )
}

const Needs = ({ provider }: { provider: Provider }) => (
  <details className="lv-details">
    <summary>{t('What {platform} asks for before the first live', { platform: nameOf(provider) })}</summary>
    <ul>
      {LIVE_RULES[provider].needs.map((need) => (
        <li key={need}>{t(need)}</li>
      ))}
    </ul>
  </details>
)

function Connected({ connection, again, busy }: { connection: LiveConnection; again: () => void; busy: boolean }) {
  const at = useAt()
  const can = useCan()
  const [asking, setAsking] = useState(false)
  const platform = nameOf(connection.provider)
  const manage = can('manage')
  const [check, checking] = useAction(async () => {
    const next = await send<LiveConnection>('POST', at(`/live/connections/${connection.id}/check`))
    refresh(at('/live'))
    if (next.state === 'ok') toast(t('The connection works.'))
    else toast(next.problem ? t(next.problem.text, next.problem.vars) : t('The connection does not work.'), { tone: 'error' })
  }, toastError)
  const [remove, removing] = useAction(async () => {
    await send('DELETE', at(`/live/connections/${connection.id}`))
    setAsking(false)
    refresh(at('/live'))
    toast(t('{platform} is disconnected.', { platform }))
  }, (error) => (setAsking(false), toastError(error)))
  const good = connection.state === 'ok'
  const lost = !good && connection.problem?.fix === 'connect'
  const items: MenuItem[] = [
    ...(good || lost ? [{ label: t('Check now'), icon: 'refresh' as const, onClick: () => void check() }] : []),
    ...(lost ? [] : [{ label: t('Connect again'), icon: 'plug' as const, onClick: again }]),
    ...(connection.problem?.fix === 'studio' ? [{ label: t('Open YouTube Studio'), icon: 'open' as const, href: connection.url.replace('//www.', '//studio.') }] : []),
    ...(connection.url ? [{ label: t('Open it at {platform}', { platform }), icon: 'open' as const, href: connection.url }] : []),
    'line',
    { label: t('Disconnect'), icon: 'close', danger: true, onClick: () => setAsking(true) },
  ]
  return (
    <li className={cx(!good && 'is-bad')}>
      <div>
        <strong>{connection.name}</strong>
        <span className="state">
          <Dot tone={good ? 'mint' : lost ? 'red' : 'amber'} />
          {good ? t('Connected') : lost ? t('Does not work') : t('Connected, but no live yet')}
        </span>
        <small>
          {connection.handle && connection.handle !== connection.name ? `${connection.handle} · ` : ''}
          {connection.checkedAt ? t('Checked {when}', { when: ago(connection.checkedAt) }) : t('Not checked yet')}
          {connection.by && ` · ${t('connected by {name}', { name: connection.by })}`}
        </small>
      </div>
      {manage && <MoreMenu items={items} label={t('More')} />}
      {!good && connection.problem && (
        <Alert tone="amber" title={t(connection.problem.text, connection.problem.vars)} action={manage ? <Button small kind="main" busy={busy || checking} onClick={lost ? again : () => void check()}>{lost ? t('Connect again') : t('Check now')}</Button> : undefined} />
      )}
      {asking && good && connection.open > 0 ? (
        <Dialog title={t('This connection is still needed')} close={() => setAsking(false)} footer={<Button kind="main" onClick={() => setAsking(false)}>{t('All right')}</Button>}>
          <p className="soft">{connection.open === 1 ? t('A live still exists at {platform}. Cancel or end it first.', { platform }) : t('{n} lives still exist at {platform}. Cancel or end them first.', { n: connection.open, platform })}</p>
        </Dialog>
      ) : asking && (
        <Confirm
          title={t('Disconnect {name}?', { name: connection.name })}
          note={t('Lives on {platform} can no longer be made or ended from here. What is planned stays in the plan.', { platform })}
          yes={t('Disconnect')}
          danger
          busy={removing}
          close={() => setAsking(false)}
          onYes={() => void remove()}
        />
      )}
    </li>
  )
}

/** Facebook hands over every Page that the person ticked. Exactly one belongs to this account. */
function Choose({ connection }: { connection: LiveConnection }) {
  const at = useAt()
  const can = useCan()
  const [choose, busy] = useAction(async (page: string) => {
    const next = await send<LiveConnection>('POST', at(`/live/connections/${connection.id}/choose`), { page })
    refresh(at('/live'))
    sayConnected(next.state, 'Facebook')
  }, (error) => {
    toastError(error)
    refresh(at('/live/connections'))
  })
  return (
    <div className="lv-choose">
      <strong>{t('Which Page belongs to this brand?')}</strong>
      {connection.choices.map((page) => (
        <Button key={page.id} disabled={!page.allowed || !can('manage')} busy={busy} onClick={() => void choose(page.id)}>
          {page.name}
          {!page.allowed && ` · ${t('no right to post')}`}
        </Button>
      ))}
    </div>
  )
}

/* ---- Our own app at Google or Meta is not entered yet ---- */

function SetUp({ service }: { service: LiveService }) {
  const me = useMe()
  const { provider } = service
  const platform = nameOf(provider)
  if (!me.owner) return <p className="lv-hint">{t('The owner has to set up {platform} once for all brands. Until then lives on {platform} can be planned here, but not made.', { platform })}</p>
  const place = (href: string, text: string): ReactNode => (
    <a href={href} target="_blank" rel="noreferrer">{text}</a>
  )
  return (
    <div className="stack">
      <p className="lv-hint">{t('Only {platform} can allow this, so you set it up there once, for all brands. It takes about half an hour. Until then lives can be planned here, but not made.', { platform })}</p>
      <ol className="lv-steps">
        {provider === 'youtube' ? (
          <>
            <li>{t('Open the Google Cloud console with the Google account of the company, and make a project.')} {place('https://console.cloud.google.com/', 'console.cloud.google.com')}</li>
            <li>{t('Switch on “YouTube Data API v3” in this project.')}</li>
            <li>{t('Under “Google Auth Platform” enter the company, choose “External”, and publish the app. An app in testing loses its connection after 7 days.')}</li>
            <li>
              {t('Make a client of the type “Web application”, and enter this address under “Authorized redirect URIs”:')}
              <Address value={service.redirect} />
            </li>
          </>
        ) : (
          <>
            <li>{t('Open Meta for Developers, and make an app of the type “Business” that belongs to the business portfolio of the company.')} {place('https://developers.facebook.com/apps/', 'developers.facebook.com')}</li>
            <li>
              {t('Add “Facebook Login for Business”, and enter this address under “Valid OAuth Redirect URIs”:')}
              <Address value={service.redirect} />
            </li>
            <li>{t('Ask Meta to approve these permissions in the app review. Until then only people with a role in the app see the live:')} <span className="mono">pages_show_list, pages_read_engagement, pages_manage_posts, publish_video, read_insights</span></li>
          </>
        )}
        <li>
          {t('Enter the two values from there in the settings of the server, then restart the dashboard:')}
          {service.settings.map((name) => (
            <Address key={name} value={name} />
          ))}
        </li>
      </ol>
      <Needs provider={provider} />
    </div>
  )
}
const Address = ({ value }: { value: string }) => (
  <span className="lv-address">
    <code>{value}</code>
    <CopyButton text={value} small />
  </span>
)
