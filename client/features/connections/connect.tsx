import { useState } from 'react'
import { Button, Check, Chip, Select, TextField, cx } from '../../ui/controls.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { DayField, today } from '../../ui/dates.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { Empty } from '../../ui/data.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { send, useAction } from '../../app/api.ts'
import { useAt, useBrand } from '../../app/session.tsx'
import { lang, t } from '../../app/i18n.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import type { AccountView, ConnectionView, ConnectionsPage } from '../../../shared/publish.ts'
import { addDays, dayLabel } from '../../../shared/time.ts'

const KEY_PAGE = 'https://publish.buffer.com/settings/api'
/** The choices that Buffer offers when somebody makes a key. */
const LIVES = [
  { days: 365, label: '1 year' },
  { days: 90, label: '90 days' },
  { days: 60, label: '60 days' },
  { days: 30, label: '30 days' },
]

function KeyFields({ value, onChange, wrong, days, setDays, day, setDay }: { value: string; onChange: (key: string) => void; wrong: string | null; days: number; setDays: (days: number) => void; day: string | null; setDay: (day: string | null) => void }) {
  return (
    <ol className="cn-guide">
      <li>
        <div>
          <strong>{t('Make a key in Buffer')}</strong>
          <p>{t('Sign in to the Buffer that has your accounts and choose “New Key”. Leave every permission ticked and let it work for 1 year.')}</p>
          <Button small icon="open" href={KEY_PAGE}>{t('Open Buffer')}</Button>
        </div>
      </li>
      <li>
        <div className="stack">
          <TextField label={t('Paste the key')} type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" mono value={value} onChange={onChange} wrong={wrong} maxLength={4200} data-autofocus />
        </div>
      </li>
      <li>
        <div className="stack tight">
          <strong>{t('How long does it work?')}</strong>
          <div className="chips">
            {LIVES.map((l) => (
              <Chip key={l.days} pressed={days === l.days} onClick={() => setDays(l.days)}>{t(l.label)}</Chip>
            ))}
            <Chip pressed={days === 0} onClick={() => setDays(0)}>{t('Another date')}</Chip>
          </div>
          {days === 0 && <DayField value={day} onChange={setDay} min={today()} empty={t('Choose the last day')} />}
          <p>{days ? t('Until {day}. We remind you two weeks before.', { day: dayLabel(addDays(today(), days), lang(), today()) }) : t('We remind you two weeks before.')}</p>
        </div>
      </li>
    </ol>
  )
}

function useKey(first = 365) {
  const [key, setKey] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  const [days, setDays] = useState(first)
  const [day, setDay] = useState<string | null>(null)
  const expiresOn = days ? addDays(today(), days) : day
  return { key, expiresOn, setWrong, fields: <KeyFields value={key} onChange={(v) => (setKey(v), setWrong(null))} wrong={wrong} days={days} setDays={setDays} day={day} setDay={setDay} /> }
}

/** From “where is that key” to “these accounts are connected” without leaving the page. */
export function ConnectDialog({ owner, brands, close, done }: { owner: boolean; brands: number; close: () => void; done: () => void }) {
  const at = useAt()
  const brand = useBrand()
  const { key, expiresOn, setWrong, fields } = useKey()
  const [shared, setShared] = useState(false)
  const [made, setMade] = useState<{ id: string; page: ConnectionsPage } | null>(null)
  const [connect, busy] = useAction(
    async () => {
      const result = await send<{ id: string; page: ConnectionsPage }>('POST', at('/connections'), { key, expiresOn, ...(shared ? { shared } : {}) })
      done()
      setMade(result)
    },
    (error) => setWrong(error.message),
  )
  const connection = made?.page.connections.find((c) => c.id === made.id)
  if (made && connection) return <ChannelsDialog connection={connection} accounts={made.page.accounts} fresh close={close} done={done} />
  return (
    <Dialog
      title={t('Connect Buffer')}
      note={t('Approved posts for {brand} can then go out from here.', { brand: brand.name })}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!key.trim()} onClick={() => void connect()}>{t('Connect')}</Button>
        </>
      }
    >
      <form className="stack" onSubmit={(e) => (e.preventDefault(), key.trim() && void connect())}>
        {fields}
        {owner && brands > 1 && <Check checked={shared} onChange={setShared}>{t('This Buffer has the accounts of several brands. Share the key between them.')}</Check>}
        <p className="cn-small">{t('With the key, this dashboard reads your Buffer accounts, uploads files, and schedules, moves and takes back posts. It is stored encrypted and never shown again. You can delete it in Buffer at any time.')}</p>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

export function KeyDialog({ connection, close, done }: { connection: ConnectionView; close: () => void; done: () => void }) {
  const at = useAt()
  const { key, expiresOn, setWrong, fields } = useKey()
  const [save, busy] = useAction(
    async () => {
      await send('PATCH', at(`/connections/${connection.id}`), { key, expiresOn })
      toast(t('The new key works'), { note: t('Waiting posts go on by themselves.') })
      done()
      close()
    },
    (error) => setWrong(error.message),
  )
  return (
    <Dialog
      title={t('New Buffer key')}
      note={t('For {name}. Accounts and scheduled posts stay as they are.', { name: connection.label })}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!key.trim()} onClick={() => void save()}>{t('Use this key')}</Button>
        </>
      }
    >
      <form onSubmit={(e) => (e.preventDefault(), key.trim() && void save())}>
        {fields}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

export function ExpiryDialog({ connection, close, done }: { connection: ConnectionView; close: () => void; done: () => void }) {
  const at = useAt()
  const [day, setDay] = useState(connection.expiresOn)
  const [save, busy] = useAction(async () => {
    await send('PATCH', at(`/connections/${connection.id}`), { expiresOn: day })
    toast(t('Saved'))
    done()
    close()
  }, toastError)
  return (
    <Dialog
      title={t('When does the key stop working?')}
      note={t('Buffer shows the date beside the key.')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      <DayField label={t('Last day')} value={day} onChange={setDay} min={today()} empty={t('Not known')} hint={t('We remind you two weeks before.')} />
    </Dialog>
  )
}

const NEW = '+'
const same = (a: string, b: string) => a.replace(/^@/, '').toLowerCase() === b.replace(/^@/, '').toLowerCase()

/** Which account in Buffer belongs to which account of this brand. Names that match are filled in already. */
export function ChannelsDialog({ connection, accounts, fresh, close, done }: { connection: ConnectionView; accounts: AccountView[]; fresh?: boolean; close: () => void; done: () => void }) {
  const at = useAt()
  const brand = useBrand()
  const free = (platform: string | null) => accounts.filter((a) => a.platform === platform && !(a.linked && a.connection && a.connection.id !== connection.id))
  const [choice, setChoice] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      connection.channels.map((c) => {
        if (c.accountId || c.elsewhere || !c.platform || !fresh) return [c.id, c.accountId ?? '']
        const match = free(c.platform).find((a) => !a.linked && same(a.handle, c.name))
        // A key for one brand brings that brand's accounts. A shared one also has those of the others, so nothing is guessed.
        return [c.id, match?.id ?? (connection.shared || free(c.platform).length ? '' : NEW)]
      }),
    ),
  )
  const [save, busy] = useAction(async () => {
    const usable = connection.channels.filter((c) => !c.elsewhere && c.platform)
    const chosen = usable.filter((c) => choice[c.id]).length
    await send('PUT', at(`/connections/${connection.id}/channels`), {
      links: usable.filter((c) => choice[c.id] !== NEW).map((c) => ({ channelId: c.id, accountId: choice[c.id] || null })),
      add: usable.filter((c) => choice[c.id] === NEW).map((c) => c.id),
    })
    toast(chosen ? t('Connected to Buffer') : t('Saved'), chosen && fresh ? { note: t('Nothing is published by itself. You decide for each post.') } : {})
    done()
    close()
  }, toastError)
  const taken = Object.values(choice)
  return (
    <Dialog
      size="wide"
      title={t('Which accounts belong to {brand}?', { brand: brand.name })}
      note={fresh ? t('Buffer accepted the key. These are the accounts in {name}.', { name: connection.label }) : connection.label}
      close={close}
      footer={
        <>
          <Button onClick={close}>{fresh ? t('Later') : t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!connection.channels.length} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      {connection.channels.length ? (
        <ul className="cn-channels">
          {connection.channels.map((c) => {
            const own = c.platform ? free(c.platform) : []
            return (
              <li key={c.id} className={cx((c.elsewhere || !c.platform) && 'is-off')}>
                <i>{c.platform && <PlatformIcon platform={c.platform} size={17} />}</i>
                <div>
                  <strong className="clip">{c.name}</strong>
                  <small>
                    {c.platform ? PLATFORMS[c.platform].name : c.service}
                    {c.disconnected ? ' · ' + t('Buffer lost its access') : c.locked ? ' · ' + t('Locked in Buffer') : ''}
                  </small>
                </div>
                {c.elsewhere ? (
                  <span className="faint">{t('Belongs to {brand}', { brand: c.elsewhere })}</span>
                ) : !c.platform ? (
                  <span className="faint">{t('Not part of this dashboard')}</span>
                ) : (
                  <Select
                    small
                    aria-label={t('Account for {name}', { name: c.name })}
                    value={choice[c.id]}
                    onChange={(value) => setChoice({ ...choice, [c.id]: value })}
                    empty={t('Not used here')}
                    options={[
                      ...own.map((a) => ({ value: a.id, label: a.handle, disabled: choice[c.id] !== a.id && taken.includes(a.id) })),
                      ...(c.accountId ? [] : [{ value: NEW, label: t('Add as a new account') }]),
                    ]}
                  />
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <Empty small icon="plug" title={t('There is no account in this Buffer yet.')} note={t('Connect them in Buffer first, then test the connection here.')} />
      )}
    </Dialog>
  )
}
