import { useState } from 'react'
import { refresh, send, useAction, useApi } from '../../app/api.ts'
import { t, tn } from '../../app/i18n.ts'
import { useAt } from '../../app/session.tsx'
import { Button, Check, TextArea } from '../../ui/controls.tsx'
import { Ready } from '../../ui/data.tsx'
import { MomentField } from '../../ui/dates.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { STATUS } from '../../ui/status.ts'
import type { PostFull } from '../../../shared/posts.ts'
import type { Account } from '../../../shared/types.ts'
import { MINUTE } from '../../../shared/time.ts'
import { away, momentIn } from './words.ts'

/** Another day or time. Somebody without approval rights can only suggest one for a post that is already approved. */
export function DateDialog({ post, slots, suggest, close, onSaved, onFailed }: { post: PostFull; slots: string[]; suggest: boolean; close: () => void; onSaved: (post: PostFull) => void; onFailed: () => void }) {
  const at = useAt()
  const [when, setWhen] = useState(post.scheduledAt)
  const [note, setNote] = useState('')
  const past = when !== null && when <= Date.now() + MINUTE
  const [save, busy] = useAction(
    async () => {
      const path = at(`/posts/${post.id}`)
      const saved = suggest
        ? await send<PostFull>('POST', `${path}/propose`, { version: post.version, scheduledAt: when, ...(note.trim() ? { note: note.trim() } : {}) })
        : await send<PostFull>('POST', `${path}/move`, { version: post.version, scheduledAt: when })
      toast(suggest ? t('Time suggested') : when === null ? t('Date taken away') : t('Moved to {when}', { when: momentIn(when) }), suggest ? { note: t('An approver decides about it.') } : {})
      onSaved(saved)
      close()
    },
    (error) => {
      toastError(error)
      if (error.status === 409) onFailed(), close()
    },
  )
  return (
    <Dialog
      title={suggest ? t('Suggest a different time') : t('When does it go out?')}
      note={suggest ? t('This post is already approved. It keeps its time until an approver accepts yours.') : t('All times are in Jakarta.')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={past || when === post.scheduledAt || (suggest && when === null)} onClick={() => void save()}>
            {suggest ? t('Suggest it') : t('Save')}
          </Button>
        </>
      }
    >
      <MomentField label={t('Day and time')} value={when} onChange={setWhen} min={Date.now()} slots={slots} hint={when !== null && !past ? away(when) : undefined} wrong={past && when !== post.scheduledAt ? t('This time has passed. Choose a later one.') : null} />
      {suggest && <TextArea label={t('Why?')} value={note} onChange={setNote} maxLength={500} placeholder={t('For example: more people are online then.')} />}
      {!suggest && post.delivery === 'scheduled' && <p className="soft">{t('Buffer already has this post. Its time changes there too.')}</p>}
    </Dialog>
  )
}

/** The same post for other accounts. Each copy starts as a draft and needs its own approval. */
export function CopyDialog({ post, close, onOpen }: { post: PostFull; close: () => void; onOpen: (id: string) => void }) {
  const at = useAt()
  const accounts = useApi<Account[]>(at('/accounts'))
  const [chosen, setChosen] = useState<string[]>([])
  const [sameTime, setSameTime] = useState(true)
  const [copy, busy] = useAction(async () => {
    const { ids } = await send<{ ids: string[] }>('POST', at(`/posts/${post.id}/copy`), { accountIds: chosen, sameSet: true, scheduledAt: sameTime && post.scheduledAt && post.scheduledAt > Date.now() ? post.scheduledAt : null })
    refresh(at('/board'))
    refresh(at('/posts'))
    refresh(at('/counts'))
    toast(tn(ids.length, 'Copied as a draft', 'Copied as {n} drafts'), { note: t('Check the text and format of each copy, then send it for review.'), action: { label: t('Open'), run: () => onOpen(ids[0]) } })
    close()
  }, toastError)
  const has = new Map(post.siblings.map((one) => [`${one.platform}/${one.handle}`, one]))
  return (
    <Dialog
      title={t('Copy to other accounts')}
      note={t('The copies start as drafts, with the same text and files.')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={!chosen.length} onClick={() => void copy()}>
            {chosen.length > 1 ? t('Make {n} copies', { n: chosen.length }) : t('Make a copy')}
          </Button>
        </>
      }
    >
      <Ready of={accounts}>
        {(list) => (
          <ul className="rv-accounts">
            {list
              .filter((one) => !one.archived)
              .map((one) => {
                const there = one.id === post.accountId ? post : has.get(`${one.platform}/${one.handle}`)
                return (
                  <li key={one.id}>
                    <Check checked={chosen.includes(one.id)} onChange={(on) => setChosen(on ? [...chosen, one.id] : chosen.filter((id) => id !== one.id))}>
                      <PlatformIcon platform={one.platform} size={18} />
                      <span className="clip">
                        <strong>{one.handle}</strong> <small className="faint">{one.platformName}</small>
                      </span>
                    </Check>
                    {there && <small className="faint">{one.id === post.accountId ? t('This post') : t('Already there, {status}', { status: t(STATUS[there.board].label).toLowerCase() })}</small>}
                  </li>
                )
              })}
          </ul>
        )}
      </Ready>
      {post.scheduledAt !== null && post.scheduledAt > Date.now() && (
        <Check checked={sameTime} onChange={setSameTime}>
          {t('Keep the same time, {when}', { when: momentIn(post.scheduledAt) })}
        </Check>
      )}
    </Dialog>
  )
}

export function KeysDialog({ approver, close }: { approver: boolean; close: () => void }) {
  const list: [string[], string][] = [
    ...(approver
      ? ([
          [['A'], t('Approve')],
          [['S'], t('Send back with a note')],
          [['H'], t('Put on hold, or take off hold')],
        ] as [string[], string][])
      : []),
    [['E'], t('Edit')],
    [['←', '→'], t('Slides first, then the previous or next post')],
    [['Space'], t('Play or pause the video')],
    [['Ctrl', 'Z'], t('Take the last decision back')],
    [['Esc'], t('Back to where you came from')],
    [['?'], t('Show these shortcuts')],
  ]
  return (
    <Dialog title={t('Shortcuts')} close={close}>
      <dl className="rv-keys">
        {list.map(([keys, words]) => (
          <div key={words}>
            <dt>
              {keys.map((key) => (
                <kbd key={key} className="kbd">
                  {key === 'Space' ? t('Space') : key}
                </kbd>
              ))}
            </dt>
            <dd>{words}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  )
}
