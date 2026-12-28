import { useState } from 'react'
import { Button, IconButton, Select, TextField } from '../../ui/controls.tsx'
import { Confirm, Dialog } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { send, useAction } from '../../app/api.ts'
import { useAt } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { AccountView } from '../../../shared/publish.ts'

/** Usual posting times. The calendar offers them, and nothing goes out because of them. */
function Times({ value, onChange }: { value: string[]; onChange: (slots: string[]) => void }) {
  const [time, setTime] = useState('')
  const add = () => {
    if (/^\d\d:\d\d$/.test(time) && !value.includes(time)) onChange([...value, time].sort())
    setTime('')
  }
  return (
    <div className="field">
      <span className="label">{t('Usual posting times')}</span>
      <div className="cn-times">
        {value.map((slot) => (
          <span key={slot} className="chip">
            <b>{slot}</b>
            <IconButton icon="close" bare small label={t('Remove {time}', { time: slot })} onClick={() => onChange(value.filter((s) => s !== slot))} />
          </span>
        ))}
        {value.length < 12 && (
          <span className="cn-time-add">
            <input className="input is-small mono" type="time" aria-label={t('Another time')} value={time} onChange={(e) => setTime(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
            <Button small icon="plus" disabled={!time} onClick={add}>{t('Add')}</Button>
          </span>
        )}
      </div>
      <span className="hint">{t('In Jakarta time. The calendar suggests them. Nothing goes out because of them.')}</span>
    </div>
  )
}

/** Adds an account by hand, or changes one. An account needs no connection to plan and review for it. */
export function AccountDialog({ account, close, done }: { account?: AccountView; close: () => void; done: () => void }) {
  const at = useAt()
  const [platform, setPlatform] = useState<Platform>(account?.platform ?? 'instagram')
  const [handle, setHandle] = useState(account?.handle ?? '')
  const [name, setName] = useState(account?.name ?? '')
  const [url, setUrl] = useState(account?.url ?? '')
  const [slots, setSlots] = useState(account?.slots ?? [])
  const [wrong, setWrong] = useState<string | null>(null)
  const [save, busy] = useAction(
    async () => {
      const body = { handle, name, url, slots }
      if (account) await send('PATCH', at(`/accounts/${account.id}`), body)
      else await send('POST', at('/accounts'), { platform, ...body })
      toast(account ? t('Saved') : t('{handle} is added', { handle: handle.trim().replace(/^@+/, '') }))
      done()
      close()
    },
    (error) => setWrong(error.message),
  )
  return (
    <Dialog
      title={account ? t('Change account') : t('Add an account')}
      note={account ? PLATFORMS[account.platform].name : t('You can plan and review for it at once. Connect it later to publish from here.')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!handle.trim()} onClick={() => void save()}>{account ? t('Save') : t('Add account')}</Button>
        </>
      }
    >
      <form className="stack" onSubmit={(e) => (e.preventDefault(), handle.trim() && void save())}>
        {!account && <Select label={t('Network')} value={platform} onChange={(v) => setPlatform(v as Platform)} options={(Object.keys(PLATFORMS) as Platform[]).map((p) => ({ value: p, label: PLATFORMS[p].name }))} />}
        <TextField label={t('Account name')} value={handle} onChange={(v) => (setHandle(v), setWrong(null))} placeholder="@zerofoods.id" maxLength={80} wrong={wrong} data-autofocus />
        <TextField label={t('Name shown on the profile')} value={name} onChange={setName} maxLength={80} />
        <TextField label={t('Link to the profile')} value={url} onChange={setUrl} placeholder="https://" inputMode="url" maxLength={300} />
        <Times value={slots} onChange={setSlots} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

/** Auto-publish takes a click away from people, so switching it on asks once, in plain words. */
export function AutoDialog({ account, close, done }: { account: AccountView; close: () => void; done: () => void }) {
  const at = useAt()
  const [on, busy] = useAction(async () => {
    const { queued } = await send<{ queued: number }>('POST', at(`/accounts/${account.id}/auto-publish`), { on: true })
    toast(t('Auto-publish is on for {handle}', { handle: account.handle }), queued ? { note: tn(queued, '{n} approved post is on its way to Buffer.', '{n} approved posts are on their way to Buffer.') } : {})
    done()
    close()
  }, toastError)
  return (
    <Confirm
      title={t('Publish by itself?')}
      note={
        <>
          {t('From now on, approving is the last step for {handle}. An approved post with a date goes to Buffer without another click, and Buffer publishes it at its time.', { handle: account.handle })}
          {account.ready > 0 && (
            <>
              <br />
              <br />
              <strong>{tn(account.ready, '{n} post that is approved already goes to Buffer right away.', '{n} posts that are approved already go to Buffer right away.')}</strong>
            </>
          )}
        </>
      }
      yes={t('Switch on')}
      busy={busy}
      onYes={() => void on()}
      close={close}
    />
  )
}
