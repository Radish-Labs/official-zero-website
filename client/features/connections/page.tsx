import './connections.css'
import { useState } from 'react'
import { Page, Tool } from '../../app/shell.tsx'
import type { PlaceProps } from '../../app/app.tsx'
import { api, refresh, send, useAction, useApi } from '../../app/api.ts'
import { useQuery } from '../../app/router.tsx'
import { useAt, useBrand, useCan, useGo, useMe } from '../../app/session.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { Button, Switch, cx } from '../../ui/controls.tsx'
import { Confirm, MoreMenu, Why, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { Alert, Dot, Empty, Ready, ago } from '../../ui/data.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { today } from '../../ui/dates.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { PLATFORMS } from '../../../shared/platforms.ts'
import { deliveryWords, type AccountView, type ConnectionView, type ConnectionsPage } from '../../../shared/publish.ts'
import { dayLabel } from '../../../shared/time.ts'
import { AccountDialog, AutoDialog } from './account.tsx'
import { ChannelsDialog, ConnectDialog, ExpiryDialog, KeyDialog } from './connect.tsx'
import { Deliveries } from './deliveries.tsx'
import { Services as Others } from './services.tsx'
import { modeWords } from './words.ts'

type Open =
  | { what: 'connect' }
  | { what: 'add' }
  | { what: 'account' | 'auto' | 'remove-account'; account: AccountView }
  | { what: 'channels' | 'key' | 'expiry' | 'disconnect' | 'share'; connection: ConnectionView }

/** Where posts go out, and what happened to them. */
export default function Connections(_: PlaceProps) {
  const at = useAt()
  const can = useCan()
  const data = useApi<ConnectionsPage>(at('/connections'))
  const [open, setOpen] = useState<Open | null>(null)
  const [query, change] = useQuery()
  const close = () => setOpen(null)
  const done = () => {
    refresh(at('/'))
  }
  const page = data.data
  return (
    <Page
      title={t('Connections')}
      note={t('Where posts go out, and what happened to them')}
      actions={can('manage') && page && <Tool icon="plus" label={t('Add an account')} onClick={() => setOpen({ what: 'add' })} />}
    >
      <Ready of={data}>
        {(found) => (
          <div className="cn-page">
            <Trouble page={found} open={setOpen} />
            <Accounts page={found} open={setOpen} done={done} />
            {(found.connections.length > 0 || found.deliveries.length > 0) && <Deliveries list={found.deliveries} chosen={query.get('delivery')} choose={(id) => change({ delivery: id }, { push: !!id })} />}
            <Services page={found} open={setOpen} done={done} />
          </div>
        )}
      </Ready>
      {open && page && <Dialogs open={open} page={page} close={close} done={done} />}
    </Page>
  )
}

function Dialogs({ open, page, close, done }: { open: Open; page: ConnectionsPage; close: () => void; done: () => void }) {
  const me = useMe()
  switch (open.what) {
    case 'connect':
      return <ConnectDialog owner={page.owner} brands={me.brands.length} close={close} done={done} />
    case 'add':
      return <AccountDialog close={close} done={done} />
    case 'account':
      return <AccountDialog account={open.account} close={close} done={done} />
    case 'auto':
      return <AutoDialog account={open.account} close={close} done={done} />
    case 'remove-account':
      return <RemoveAccount account={open.account} close={close} done={done} />
    case 'channels':
      return <ChannelsDialog connection={open.connection} accounts={page.accounts} close={close} done={done} />
    case 'key':
      return <KeyDialog connection={open.connection} close={close} done={done} />
    case 'expiry':
      return <ExpiryDialog connection={open.connection} close={close} done={done} />
    case 'share':
      return <Share connection={open.connection} close={close} done={done} />
    case 'disconnect':
      return <Disconnect connection={open.connection} close={close} done={done} />
  }
}

/** What stands in the way of publishing, with the one thing that solves it. */
function Trouble({ page, open }: { page: ConnectionsPage; open: (what: Open) => void }) {
  const can = useCan()
  const brand = useBrand()
  if (!page.connections.length)
    return (
      <div className="cn-invite">
        <div>
          <h2>{t('Publish {brand} from here', { brand: brand.name })}</h2>
          <p>{t('The calendar, reviews and planning work already. Connect Buffer, and approved posts can go out from this dashboard too. Nothing is published before you say so.')}</p>
        </div>
        {can('manage') ? <Button kind="main" tall onClick={() => open({ what: 'connect' })}>{t('Connect Buffer')}</Button> : <p className="faint">{t('The brand manager can connect it.')}</p>}
      </div>
    )
  return (
    <>
      {page.connections.map((c) => {
        const soon = c.daysLeft !== null && c.daysLeft <= 14
        if (c.state === 'ok' && !soon) return null
        const red = (c.state === 'trouble' && c.trouble !== 'silent' && c.trouble !== 'busy') || (c.daysLeft !== null && c.daysLeft <= 0)
        const key = c.trouble === 'key' || c.trouble === 'rights' || soon
        return (
          <Alert
            key={c.id}
            tone={red ? 'red' : 'amber'}
            title={c.state === 'trouble' ? t(deliveryWords(c.trouble)) : c.daysLeft! <= 0 ? t('The Buffer key has expired') : tn(c.daysLeft!, 'The Buffer key stops working tomorrow', 'The Buffer key stops working in {n} days')}
            action={key && c.mine ? <Button small kind="main" onClick={() => open({ what: 'key', connection: c })}>{t('Add a new key')}</Button> : undefined}
          >
            {key ? (c.mine ? t('Make a new one in Buffer. Scheduled posts stay as they are.') : t('Ask {who} to add a new one.', { who: c.shared ? t('the owner') : t('the brand manager') })) : t('Waiting posts go out as soon as Buffer answers.')}
          </Alert>
        )
      })}
    </>
  )
}

/* ---- Accounts ---- */

function Accounts({ page, open, done }: { page: ConnectionsPage; open: (what: Open) => void; done: () => void }) {
  const can = useCan()
  const phone = usePhone()
  if (!page.accounts.length)
    return (
      <Empty icon="connections" title={t('No accounts yet.')} note={t('Add the accounts of this brand, so everybody can plan for them.')}>
        {can('manage') && <Button icon="plus" onClick={() => open({ what: 'add' })}>{t('Add an account')}</Button>}
      </Empty>
    )
  const connected = page.connections.length > 0
  return (
    <section className="cn-part" aria-label={t('Accounts')}>
      <div className="section-head">
        <h2>{t('Accounts')}</h2>
      </div>
      <div className={cx('cn-accounts', !connected && 'is-short')}>
        {!phone && (
          <div className="cn-heads" aria-hidden="true">
            <span>{t('Account')}</span>
            <span>{t('State')}</span>
            <span className="is-extra">{t('Usual times')}</span>
            {connected && (
              <span>
                {t('Auto-publish')} <Why label={t('Auto-publish')}>{t('Off: somebody schedules each approved post with one click. On: an approved post with a date goes to Buffer by itself. Approving always comes first.')}</Why>
              </span>
            )}
            <span className="is-extra">{t('Last post')}</span>
            <span />
          </div>
        )}
        {page.accounts.map((account) => (
          <AccountRow key={account.id} account={account} connected={connected} phone={phone} open={open} done={done} />
        ))}
      </div>
    </section>
  )
}

function AccountRow({ account, connected, phone, open, done }: { account: AccountView; connected: boolean; phone: boolean; open: (what: Open) => void; done: () => void }) {
  const at = useAt()
  const can = useCan()
  const mode = modeWords(account)
  const publishes = account.mode !== 'planning'
  const [off, busy] = useAction(async () => {
    const { stopped, page } = await send<{ stopped: number; page: ConnectionsPage }>('POST', at(`/accounts/${account.id}/auto-publish`), { on: false })
    const left = page.accounts.find((one) => one.id === account.id)?.waiting ?? 0
    const note = [
      stopped > 0 && tn(stopped, '{n} post that Buffer did not have yet stays here until somebody schedules it.', '{n} posts that Buffer did not have yet stay here until somebody schedules them.'),
      left > 0 && t('What Buffer already has still goes out. Take it back in the calendar if it should not.'),
    ]
    toast(t('Auto-publish is off for {handle}', { handle: account.handle }), { note: note.filter(Boolean).join(' ') || undefined })
    done()
  }, toastError)
  const profile = account.url || String(account.channel.link ?? '')
  const items: (MenuItem | false)[] = [
    can('manage') && { label: t('Change name and times'), icon: 'edit', onClick: () => open({ what: 'account', account }) },
    /^https:/.test(profile) && { label: t('Open the profile'), icon: 'open', href: profile },
    can('manage') && { label: t('Remove account'), icon: 'trash', danger: true, onClick: () => open({ what: 'remove-account', account }) },
  ]
  const auto =
    publishes &&
    (can('manage') ? (
      <Switch checked={account.auto} disabled={busy} label={t('Auto-publish for {handle}', { handle: account.handle })} onChange={(on) => (on ? open({ what: 'auto', account }) : void off())} />
    ) : (
      <span className="faint">{account.auto ? t('On') : t('Off')}</span>
    ))
  return (
    <div className="cn-account">
      <i className="cn-mark">
        <PlatformIcon platform={account.platform} size={18} />
      </i>
      <div className="cn-who">
        <strong className="clip">{account.handle}</strong>
        <small className="clip">{PLATFORMS[account.platform].name}</small>
      </div>
      <div className="cn-mode">
        <span>
          <Dot tone={mode.tone === 'red' ? 'red' : mode.tone} ring={!mode.tone} />
          {mode.label}
        </span>
        {mode.note && <small>{mode.note}</small>}
      </div>
      <div className="cn-slots mono">
        <span className="cn-label">{t('Usual times')}</span>
        <span>{account.slots.length ? account.slots.join('  ') : <span className="faint">–</span>}</span>
      </div>
      {connected && (
        <div className={cx('cn-auto', !publishes && 'is-empty')}>
          {phone && publishes && <span>{t('Auto-publish')}</span>}
          {auto || <span className="faint">–</span>}
        </div>
      )}
      <div className="cn-last">
        {account.last && <span className="cn-label">{t('Last post')}</span>}
        {account.last ? (
          <>
            {account.last.url ? <a href={account.last.url} target="_blank" rel="noreferrer" className="tap"><span className="clip">{account.last.title}</span></a> : <span className="clip">{account.last.title}</span>}
            <small>{ago(account.last.at)}</small>
          </>
        ) : (
          <span className="faint">{t('No post yet')}</span>
        )}
      </div>
      <div className="cn-more">{items.some(Boolean) && <MoreMenu bare small items={items} label={t('More for {handle}', { handle: account.handle })} />}</div>
    </div>
  )
}

function RemoveAccount({ account, close, done }: { account: AccountView; close: () => void; done: () => void }) {
  const at = useAt()
  const go = useGo()
  const [remove, busy] = useAction(async () => {
    await send('PATCH', at(`/accounts/${account.id}`), { archived: true })
    toast(t('{handle} is removed', { handle: account.handle }))
    done()
    close()
  }, toastError)
  return (
    <Confirm danger title={t('Remove {handle}?', { handle: account.handle })} note={t('Nobody can plan for it any more. Its old posts and results stay, and nothing changes on {network} itself.', { network: PLATFORMS[account.platform].name })} yes={t('Remove account')} busy={busy} onYes={() => void remove()} close={close}>
      {account.open > 0 && (
        <Alert tone="amber" title={tn(account.open, '{n} post for it did not go out yet', '{n} posts for it did not go out yet')} action={<Button small to={go(`/calendar?account=${account.id}`)}>{t('Show them')}</Button>}>
          {[account.approved > 0 && tn(account.approved, '{n} of them is approved.', '{n} of them are approved.'), t('They cannot go out after this. Choose another account for them first.')].filter(Boolean).join(' ')}
        </Alert>
      )}
    </Confirm>
  )
}

/* ---- Services ---- */

function Services({ page, open, done }: { page: ConnectionsPage; open: (what: Open) => void; done: () => void }) {
  return (
    <section className="cn-part" aria-label={t('Services')}>
      <div className="section-head">
        <h2>{t('Services')}</h2>
      </div>
      <div className="cn-group">
        {page.connections.map((c) => (
          <BufferRow key={c.id} connection={c} page={page} open={open} done={done} />
        ))}
        <Others />
      </div>
    </section>
  )
}

function BufferRow({ connection: c, page, open, done }: { connection: ConnectionView; page: ConnectionsPage; open: (what: Open) => void; done: () => void }) {
  const at = useAt()
  const me = useMe()
  const phone = usePhone()
  const [test, testing] = useAction(async () => {
    const next = await send<ConnectionsPage>('POST', at(`/connections/${c.id}/test`))
    done()
    const now = next.connections.find((x) => x.id === c.id)
    toast(t('Buffer works'), { note: tn(now?.channels.length ?? 0, 'The key reaches {n} account.', 'The key reaches {n} accounts.') })
  }, (error) => (toastError(error), done()))
  const items: (MenuItem | false)[] = [
    phone && { label: t('Choose accounts'), icon: 'list', onClick: () => open({ what: 'channels', connection: c }) },
    { label: t('Test the connection'), icon: 'refresh', onClick: () => void test() },
    { label: t('Add a new key'), icon: 'key', onClick: () => open({ what: 'key', connection: c }) },
    { label: t('Change the last day'), icon: 'calendar', onClick: () => open({ what: 'expiry', connection: c }) },
    page.owner && me.brands.length > 1 && { label: c.shared ? t('Stop sharing with all brands') : t('Share with all brands'), icon: 'share', onClick: () => open({ what: 'share', connection: c }) },
    'line',
    { label: t('Disconnect Buffer'), icon: 'trash', danger: true, onClick: () => open({ what: 'disconnect', connection: c }) },
  ]
  const facts = [
    c.checkedAt ? t('Checked {when}', { when: ago(c.checkedAt) }) : '',
    c.expiresOn ? t('Key works until {day}', { day: dayLabel(c.expiresOn, lang(), today()) }) : c.mine ? t('Last day of the key is not known') : '',
    c.shared ? t('Shared by all brands') : '',
  ].filter(Boolean)
  return (
    <div className="setting">
      <span className="cn-mark">
        <Icon name="plug" size={18} />
      </span>
      <div>
        <strong>
          Buffer <span className="faint">{c.label}</span>
        </strong>
        <small>{facts.join(' · ')}</small>
      </div>
      {c.mine ? (
        <>
          {!phone && <Button small busy={testing} onClick={() => open({ what: 'channels', connection: c })}>{t('Choose accounts')}</Button>}
          <MoreMenu bare small items={items} label={t('More for Buffer')} />
        </>
      ) : (
        <span className="faint cn-small">{c.shared ? t('Handled by the owner') : ''}</span>
      )}
    </div>
  )
}

function Share({ connection, close, done }: { connection: ConnectionView; close: () => void; done: () => void }) {
  const at = useAt()
  const [share, busy] = useAction(async () => {
    await send('PATCH', at(`/connections/${connection.id}`), { shared: !connection.shared })
    toast(t('Saved'))
    done()
    close()
  }, toastError)
  return (
    <Confirm
      title={connection.shared ? t('Stop sharing this key?') : t('Share this key?')}
      note={connection.shared ? t('Only this brand can use it then.') : t('Every brand can then get accounts from this Buffer. Only you can change the key and choose the accounts. An account still belongs to one brand only.')}
      yes={connection.shared ? t('Stop sharing') : t('Share')}
      busy={busy}
      onYes={() => void share()}
      close={close}
    />
  )
}

function Disconnect({ connection, close, done }: { connection: ConnectionView; close: () => void; done: () => void }) {
  const at = useAt()
  const [left, setLeft] = useState<string | null>(null)
  const [off, busy] = useAction(
    async (leave: boolean) => {
      await api(at(`/connections/${connection.id}${leave ? '?leave=1' : ''}`), { method: 'DELETE' })
      toast(t('Buffer is disconnected'), { note: t('The key is deleted here. Delete it in Buffer too.') })
      done()
      close()
    },
    (error) => (error.code === 'waiting' ? setLeft(error.message) : toastError(error)),
  )
  return left ? (
    <Confirm danger title={t('Buffer still has posts')} note={left} yes={t('Disconnect anyway')} busy={busy} onYes={() => void off(true)} close={close} />
  ) : (
    <Confirm danger title={t('Disconnect Buffer?')} note={t('Approved posts can then only be planned here, and auto-publish goes off. Plans, posts and results stay.')} yes={t('Disconnect')} busy={busy} onYes={() => void off(false)} close={close} />
  )
}
