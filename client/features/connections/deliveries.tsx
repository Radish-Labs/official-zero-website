import { useState } from 'react'
import { Button, TextField } from '../../ui/controls.tsx'
import { Dialog, MoreMenu, Sheet, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { Dot, Empty, nameOf } from '../../ui/data.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { refresh, send, useAction } from '../../app/api.ts'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { t } from '../../app/i18n.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import { NEEDS_PERSON, deliveryWords, type DeliveryView } from '../../../shared/publish.ts'
import { momentWords, stateWords, stepWords } from './words.ts'

type Act = 'retry' | 'take-back' | 'publish-now' | 'let-go'

/** Everything that somebody can do about a delivery. The server decides again, so a second click or an old page does no harm. */
function useActs(d: DeliveryView) {
  const at = useAt()
  const again = () => refresh(at('/'))
  const [run, busy] = useAction(
    async (act: Act) => {
      const post = await send<{ delivery: string; deliveryNote: string }>('POST', at(`/posts/${d.postId}/${act}`), { version: d.version })
      again()
      if (act === 'take-back' || act === 'let-go') toast(t('It does not go out any more'), { note: t('The post stays approved. You can schedule it again.') })
      else if (post.delivery === 'failed') toast(t('It did not work'), { tone: 'error', note: t(post.deliveryNote) })
      else if (post.delivery === 'live') toast(t('It is live'))
      else if (post.delivery === 'scheduled') toast(act === 'publish-now' ? t('Buffer is publishing it now.') : t('Buffer has it'))
      else toast(t('It is on its way to Buffer'), { tone: 'info', note: post.deliveryNote ? t(post.deliveryNote) : undefined })
    },
    (error) => {
      toastError(error)
      again()
    },
  )
  return { run, busy, again }
}

/** What stands beside a delivery: one main step, and the rest in the menu. */
function choices(d: DeliveryView, may: boolean): { main: Act | 'mark' | null; more: (Act | 'mark')[] } {
  if (!may || !d.current || d.state === 'sent' || d.state === 'recalled') return { main: null, more: [] }
  if (d.state === 'failed') return { main: 'retry', more: ['mark'] }
  if (d.code === 'off') return { main: 'let-go', more: ['mark'] }
  if (d.state === 'handed' && ['reminded', 'no-link', 'unknown'].includes(d.code)) return { main: 'mark', more: d.code === 'reminded' ? ['take-back'] : [] }
  if (d.state === 'handed' && d.code === 'sending') return { main: null, more: [] }
  if (d.state === 'handed') return { main: null, more: ['publish-now', 'take-back'] }
  if (d.state === 'waiting') return { main: null, more: ['retry', 'publish-now', 'take-back'] }
  return { main: null, more: ['retry'] }
}
const LABEL: Record<Act | 'mark', string> = { retry: 'Try again', 'take-back': 'Take it back', 'publish-now': 'Publish now', 'let-go': 'I removed it in Buffer', mark: 'Mark as posted' }

function Steps({ d }: { d: DeliveryView }) {
  return (
    <ol className="cn-steps" aria-label={t('Steps')}>
      {d.steps.map((s) => (
        <li key={s.id} className={`is-${s.state}`} title={stepWords(s, d)}>
          <span className="sr">{stepWords(s, d)}</span>
        </li>
      ))}
    </ol>
  )
}

/** "Right away" only holds as long as it is on its way. */
const timeOf = (d: DeliveryView) => (d.liveAt ? momentWords(d.liveAt) : d.mode === 'now' && (d.state !== 'handed' || d.code === 'sending') && d.state !== 'failed' ? t('right away') : momentWords(d.dueAt))

function One({ d, open }: { d: DeliveryView; open: () => void }) {
  const can = useCan()
  const phone = usePhone()
  const [marking, setMarking] = useState(false)
  const { run, busy } = useActs(d)
  const state = stateWords(d)
  const { main } = choices(d, can('approve'))
  return (
    <li className="cn-delivery">
      <button type="button" className="cn-hit" onClick={open} aria-label={t('Open {title}', { title: d.title })} />
      <Thumb media={d.cover} className="cn-cover" />
      <div className="cn-what">
        <strong className="clip">{d.title}</strong>
        <small>
          <PlatformIcon platform={d.platform} size={13} />
          <span className="clip">{d.handle}</span>
        </small>
      </div>
      {!phone && <div className="cn-when">{timeOf(d)}</div>}
      {!phone && <Steps d={d} />}
      <div className="cn-state">
        <strong className={state.tone && `t-${state.tone}`}>{state.label}</strong>
        {phone && <span className="cn-when">{timeOf(d)}</span>}
        {state.note && <small className="lines2">{state.note}</small>}
      </div>
      <div className="cn-act">
        {main && (
          <Button small busy={busy} onClick={() => (main === 'mark' ? setMarking(true) : void run(main))}>
            {t(LABEL[main])}
          </Button>
        )}
        {d.state === 'sent' && d.liveUrl && (
          <Button small kind="plain" icon="open" href={d.liveUrl}>
            {t('See it')}
          </Button>
        )}
      </div>
      {marking && <MarkDialog d={d} close={() => setMarking(false)} />}
    </li>
  )
}

/** Somebody has to do something, so it stands first. */
const needsPerson = (d: DeliveryView) => d.current && (d.state === 'failed' || d.state === 'unsure' || (d.state !== 'sent' && NEEDS_PERSON.includes(d.code)))
const FEW = 5

export function Deliveries({ list, chosen, choose }: { list: DeliveryView[]; chosen: string | null; choose: (postId: string | null) => void }) {
  const [all, setAll] = useState<string[]>([])
  const picked = chosen ? list.find((d) => d.postId === chosen) : undefined
  // An older attempt of the same post says nothing new, so only the newest one stands here.
  const newest = list.filter((d) => d.current)
  const groups = [
    { id: 'now', title: t('Needs you'), rows: newest.filter(needsPerson) },
    { id: 'next', title: t('Coming up'), rows: newest.filter((d) => d.state !== 'sent' && !needsPerson(d)).sort((a, b) => a.dueAt - b.dueAt) },
    { id: 'done', title: t('Published'), rows: newest.filter((d) => d.state === 'sent').sort((a, b) => (b.liveAt ?? 0) - (a.liveAt ?? 0)) },
  ].filter((group) => group.rows.length)
  return (
    <section className="cn-part" aria-label={t('Deliveries')}>
      <div className="section-head">
        <h2>{t('Deliveries')}</h2>
      </div>
      {groups.length ? (
        <div className="cn-groups">
          {groups.map(({ id, title, rows }) => {
            const shown = id === 'now' || all.includes(id) ? rows : rows.slice(0, FEW)
            return (
              <div key={id} className="cn-group">
                <h3>{title}</h3>
                <ul className="cn-deliveries">
                  {shown.map((d) => (
                    <One key={d.id} d={d} open={() => choose(d.postId)} />
                  ))}
                  {rows.length > shown.length && (
                    <li className="cn-all">
                      <Button kind="plain" small onClick={() => setAll([...all, id])}>{t('Show {n} more', { n: rows.length - shown.length })}</Button>
                    </li>
                  )}
                </ul>
              </div>
            )
          })}
        </div>
      ) : (
        <Empty small icon="send" title={t('Nothing was sent yet.')} note={t('Approve a post and schedule it. You can follow here what happens to it.')} />
      )}
      {picked && <DeliverySheet d={picked} close={() => choose(null)} />}
    </section>
  )
}

/** One delivery with the time of every step, and what to do about it. */
function DeliverySheet({ d, close }: { d: DeliveryView; close: () => void }) {
  const can = useCan()
  const go = useGo()
  const [marking, setMarking] = useState(false)
  const { run, busy } = useActs(d)
  const state = stateWords(d)
  const { main, more } = choices(d, can('approve'))
  const act = (name: Act | 'mark') => (name === 'mark' ? setMarking(true) : void run(name))
  const menu: MenuItem[] = more.filter((m) => m !== 'take-back' || main).map((m) => ({ label: t(LABEL[m]), onClick: () => act(m), icon: m === 'mark' ? 'check' : m === 'take-back' ? 'undo' : m === 'publish-now' ? 'send' : 'refresh' }))
  const other = !main && more.includes('take-back')
  return (
    <Sheet
      title={d.title}
      note={`${PLATFORMS[d.platform].name} · ${d.handle}`}
      close={close}
      actions={menu.length > 0 && <MoreMenu items={menu} />}
      footer={
        <>
          {other && <Button icon="undo" busy={busy} onClick={() => act('take-back')}>{t(LABEL['take-back'])}</Button>}
          {d.state === 'sent' && d.liveUrl && <Button icon="open" href={d.liveUrl}>{t('See it')}</Button>}
          <Button to={go(`/calendar?post=${d.postId}`)} kind={main ? 'ghost' : 'main'}>{t('Open the post')}</Button>
          {main && <Button kind="main" busy={busy} onClick={() => act(main)}>{t(LABEL[main])}</Button>}
        </>
      }
    >
      <div className="stack loose">
        <div className="cn-now">
          <Thumb media={d.cover} className="cn-cover is-large" />
          <div>
            <strong className={state.tone && `t-${state.tone}`}>{state.label}</strong>
            {state.note && <p>{state.note}</p>}
            {d.said && d.said !== state.note && <p className="faint">{t('Buffer says: {words}', { words: d.said })}</p>}
            {d.state === 'failed' && d.said && d.said === state.note && <p className="faint">{t(deliveryWords(d.code))}</p>}
          </div>
        </div>
        <ol className="cn-path">
          {d.steps.map((s) => (
            <li key={s.id} className={`is-${s.state}`}>
              <i>{s.state === 'done' ? <Icon name="check" /> : s.state === 'wrong' ? <Icon name="close" /> : s.state === 'now' ? <Dot tone="cyan" beat /> : null}</i>
              <div>
                <strong>{stepWords(s, d)}</strong>
                <small>
                  {s.at ? momentWords(s.at) : ''}
                  {s.id === 'queued' && ' · ' + (d.by.type === 'system' ? t('by auto-publish') : t('by {name}', { name: nameOf(d.by) }))}
                </small>
              </div>
            </li>
          ))}
        </ol>
      </div>
      {marking && <MarkDialog d={d} close={() => setMarking(false)} />}
    </Sheet>
  )
}

/** A person says that the post is online. The history keeps the name. */
export function MarkDialog({ d, close }: { d: Pick<DeliveryView, 'postId' | 'version' | 'title'>; close: () => void }) {
  const at = useAt()
  const [url, setUrl] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  const [save, busy] = useAction(
    async () => {
      await send('POST', at(`/posts/${d.postId}/mark-posted`), { version: d.version, url: url.trim() })
      toast(t('Marked as posted'))
      refresh(at('/'))
      close()
    },
    (error) => setWrong(error.message),
  )
  return (
    <Dialog
      title={t('Is it online?')}
      note={t('Look at the account first. “{title}” then counts as published.', { title: d.title })}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} onClick={() => void save()}>{t('Mark as posted')}</Button>
        </>
      }
    >
      <form onSubmit={(e) => (e.preventDefault(), void save())}>
        <TextField label={t('Link to the post')} hint={t('Not required. With it, everybody can open the post from here.')} value={url} onChange={(v) => (setUrl(v), setWrong(null))} placeholder="https://" inputMode="url" wrong={wrong} data-autofocus />
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

