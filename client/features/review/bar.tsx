import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { t, tn } from '../../app/i18n.ts'
import { Button, Segmented, TextArea, cx } from '../../ui/controls.tsx'
import { Dot, ago, nameOf } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { Dialog, useLayer } from '../../ui/overlay.tsx'
import { STATUS } from '../../ui/status.ts'
import { blocks, isUntouched, type BoardStatus, type PostCard, type PostFull } from '../../../shared/posts.ts'
import { needsEdit } from '../../../shared/publish.ts'
import { saysMore } from '../../../shared/text.ts'
import { noteWords } from '../connections/words.ts'
import { calm } from '../previews/parts.tsx'
import { brief, dayShort, eventWords, momentWords, names } from './words.ts'

/** The posts of this list as small pictures, in the order they go out. */
export function Strip({ items, id, onOpen }: { items: PostCard[]; id?: string; onOpen: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const last = useRef('')
  const at = items.findIndex((post) => post.id === id)
  useLayoutEffect(() => {
    const row = box.current
    const item = row?.children[at] as HTMLElement | undefined
    if (!row || !item) return
    // It glides from post to post, but it stands still when the list itself changes.
    row.scrollTo({ left: item.offsetLeft - (row.clientWidth - item.offsetWidth) / 2, behavior: !last.current || last.current === id || calm() ? 'instant' : 'smooth' })
    last.current = id ?? ''
  }, [at, items.length])
  return (
    <div className="rv-strip" ref={box} role="group" aria-label={t('Posts in this list')}>
      {items.map((post) => {
        const words = `${post.title}, ${t(STATUS[post.board].label)}, ${momentWords(post.liveAt ?? post.scheduledAt)}`
        return (
          <button key={post.id} type="button" className={cx('rv-frame', post.id === id && 'is-on', !['review', 'sent_back', 'hold', 'failed'].includes(post.board) && 'is-done')} aria-current={post.id === id || undefined} aria-label={words} title={words} onClick={() => onOpen(post.id)}>
            <Thumb media={post.cover} />
            <small>
              <Dot {...STATUS[post.board]} />
              {dayShort(post.liveAt ?? post.scheduledAt)}
            </small>
          </button>
        )
      })}
    </div>
  )
}

export type Decision = 'approve' | 'send-back' | 'hold' | 'release' | 'submit'
/** What the bar or the form over it asks before something is decided. 'same': it came back, and nobody changed it. */
export type Asking = 'send-back' | 'hold' | 'sure' | 'same' | null

const Key = ({ children }: { children: string }) => <kbd className="kbd">{children}</kbd>

type Props = {
  post: PostFull
  can: { create: boolean; approve: boolean }
  approvers: string[]
  phone: boolean
  doing: string
  /** The post changed while it was open, so it has to be read first. */
  unread: boolean
  onSeen: () => void
  /** An older version is on the screen. Nobody decides about that one. */
  old: boolean
  onNow: () => void
  asking: Asking
  onAsk: (asking: Asking) => void
  onDecide: (decision: Decision, note?: string) => void
  onEdit: () => void
  /** What comes after the approval. Only on a phone, where the card about publishing is below the edge of the screen. */
  onward: { label: string; say: ReactNode; run: () => void; busy: boolean } | null
  /** Your own last decision, while it can still be taken back. */
  undo: { event: PostFull['events'][number]; run: () => void } | null
}

/** A question in the place of the button that asks it. Why it asks is said to a screen reader as well. */
function Question({ title, why, said, yes, busy, onYes, onNo }: { title: string; why: string; said?: ReactNode; yes: string; busy: boolean; onYes: () => void; onNo: () => void }) {
  const id = useId()
  return (
    <div className="rv-acts" role="alertdialog" aria-label={title} aria-describedby={id}>
      {said}
      <p className="rv-why" id={id}>
        {why}
      </p>
      <div>
        <Button tall onClick={onNo}>
          {t('Not yet')}
        </Button>
        <Button tall kind="main" autoFocus busy={busy} onClick={onYes}>
          {yes}
        </Button>
      </div>
    </div>
  )
}

/** What can be decided about the post on the screen, or why not. */
export function Decide({ post, can, approvers, phone, doing, unread, onSeen, old, onNow, asking, onAsk, onDecide, onEdit, onward, undo }: Props) {
  const stop = blocks(post.issues)[0]
  // “done” is the short moment of the stamp: nothing can be pressed, and nothing needs to look busy.
  const busy = !!doing && doing !== 'done'
  // Without an answer the focus goes back to the button that asked, not to the top of the page.
  const asked = useRef(asking)
  useEffect(() => {
    if (!asking && (asked.current === 'sure' || asked.current === 'same') && document.activeElement === document.body) document.querySelector<HTMLElement>('.rv-acts [data-asks]')?.focus()
    asked.current = asking
  }, [asking])
  const word = (kind: Decision, label: string, props: object = {}, key?: string) => (
    <Button key={kind} tall busy={doing === kind} disabled={busy && doing !== kind} {...props}>
      {label}
      {key && <Key>{key}</Key>}
    </Button>
  )
  const line = (text: ReactNode) => <p className="rv-why">{text}</p>
  const takeBack = undo && (
    <button type="button" className="rv-see" onClick={undo.run}>
      {t('Undo')}
    </button>
  )
  const edit = (main = false) =>
    can.create && (
      <Button key="edit" tall kind={main ? 'main' : 'ghost'} icon="edit" disabled={busy} onClick={onEdit}>
        {t('Edit')}
        <Key>E</Key>
      </Button>
    )
  // On a computer all of this stands beside the preview. On a phone it is below the edge of the screen, and nobody looks there first.
  const said = phone && ['sent_back', 'hold'].includes(post.status) && !!post.note?.text && line(
    <>
      <b>{nameOf(post.note.by)}:</b> {post.note.text}
    </>,
  )
  const failed = post.status === 'approved' && post.delivery === 'failed'
  if (old)
    return (
      <div className="rv-acts">
        {line(t('This is an older version. Decisions are about the current one.'))}
        <div>
          <Button tall kind="main" onClick={onNow}>
            {t('Back to the current version')}
          </Button>
        </div>
      </div>
    )
  const next = onward && (
    <Button key="onward" tall kind="main" busy={onward.busy} disabled={busy && !onward.busy} onClick={onward.run}>
      {onward.label}
    </Button>
  )
  if (post.delivery === 'live')
    return (
      <div className="rv-acts">
        {line(onward ? onward.say : t('This post is live, so nothing is left to decide.'))}
        {next && <div>{next}</div>}
      </div>
    )
  const submit = can.create && ['draft', 'sent_back'].includes(post.status) && (!can.approve || post.status === 'draft')
  if (submit) {
    // Somebody asked for a change, so that comes first. The note can also be answered in another way, so it still goes out unchanged.
    const same = post.status === 'sent_back' && isUntouched(post)
    if (asking === 'same')
      return <Question title={t('Send it anyway?')} why={`${t('Nothing has changed since it came back.')} ${t('Send it anyway?')}`} said={said} yes={t('Yes, send it')} busy={doing === 'submit'} onYes={() => onDecide('submit')} onNo={() => onAsk(null)} />
    const hand = word('submit', t('Send for review'), { kind: same ? 'ghost' : 'main', disabled: busy || !!stop, 'data-asks': same || undefined, onClick: () => (same ? onAsk('same') : onDecide('submit')) })
    return (
      <div className="rv-acts">
        {said}
        {stop && line(<span className="t-red">{t('First: {problem}', { problem: t(stop.message, stop.vars) })}</span>)}
        {!stop && !said && post.status === 'sent_back' && line(t('Change what the note asks for, then send it for review again.'))}
        <div>
          {!same && edit()}
          {hand}
          {same && edit(true)}
        </div>
      </div>
    )
  }
  if (!can.approve)
    return (
      <div className="rv-acts">
        {said}
        {line(
          failed && phone ? (
            <span className="t-red">{noteWords(post.deliveryNote, post.deliveryCode, post.platform) || t('It did not go out')}</span>
          ) : post.status === 'approved' ? (
            t('Approved by {name}, {when}.', { name: nameOf(post.approved?.by), when: post.approved ? ago(post.approved.at) : '' })
          ) : approvers.length ? (
            t('{names} can approve this post.', { names: names(approvers) })
          ) : (
            t('Only an approver of this brand can decide about this post.')
          ),
        )}
        {can.create && <div>{edit(failed && needsEdit(post.deliveryNote, post.deliveryCode))}</div>}
      </div>
    )
  const hold =
    post.status === 'hold'
      ? word('release', t('Take off hold'), { onClick: () => onDecide('release') })
      : phone
        ? (
            <button key="hold" type="button" className="icb rv-hold" aria-label={t('Hold')} title={t('Hold')} disabled={busy} onClick={() => onAsk('hold')}>
              {doing === 'hold' ? <span className="spin" /> : <Icon name="hold" />}
            </button>
          )
        : word('hold', t('Hold'), { onClick: () => onAsk('hold') }, 'H')
  const back = word('send-back', post.status === 'sent_back' ? t('Change the note') : t('Send back'), { onClick: () => onAsk('send-back') }, 'S')
  if (post.status === 'approved')
    return (
      <div className="rv-acts">
        {line(
          <>
            {onward ? onward.say : t('Approved by {name}, {when}.', { name: nameOf(post.approved?.by), when: post.approved ? ago(post.approved.at) : '' })}
            {takeBack}
          </>,
        )}
        <div>
          {hold}
          {back}
          {next}
        </div>
      </div>
    )
  if (unread)
    return (
      <div className="rv-acts">
        {line(t('Somebody changed this post while you were looking at it.'))}
        <div>
          <Button tall kind="main" onClick={onSeen}>
            {t('I have seen the changes')}
            <Key>A</Key>
          </Button>
        </div>
      </div>
    )
  if (asking === 'sure')
    return (
      <Question
        title={t('Is that solved?')}
        why={post.note?.text ? t('On hold: “{reason}”. Is that solved?', { reason: brief(post.note.text) }) : t('This post is on hold. Is that solved?')}
        yes={t('Yes, approve')}
        busy={doing === 'approve'}
        onYes={() => onDecide('approve')}
        onNo={() => onAsk(null)}
      />
    )
  return (
    <div className="rv-acts" inert={doing === 'done'}>
      {said}
      {stop && line(<span className="t-red">{t('Cannot be approved yet: {problem}', { problem: t(stop.message, stop.vars) })}</span>)}
      {!stop &&
        takeBack &&
        line(
          <>
            {eventWords(undo!.event, post.platform).title}, {ago(undo!.event.at)}
            {takeBack}
          </>,
        )}
      <div>
        {hold}
        {back}
        {word('approve', t('Approve'), { kind: 'main', className: 'rv-approve', disabled: busy || !!stop, 'data-asks': post.status === 'hold' || undefined, onClick: () => (post.status === 'hold' ? onAsk('sure') : onDecide('approve')) }, 'A')}
      </div>
    </div>
  )
}

/** Words that somebody started for a post stay here until they are sent. */
const drafts = new Map<string, string>()
export const forgetDraft = (id: string) => ['send-back', 'hold'].forEach((kind) => drafts.delete(kind + id))
/** The words for a post that gave way to another one are for that one now. Says whether there were some. */
export const carryDraft = (from: string, to: string) =>
  ['send-back', 'hold'].filter((kind) => {
    const words = drafts.get(kind + from)?.trim()
    drafts.delete(kind + from)
    if (words && !drafts.get(kind + to)?.trim()) drafts.set(kind + to, words)
    return !!words
  }).length > 0

/** The note for a post that goes back or waits. Beside the preview on computers, so that both stay in view. */
export function NoteForm({ post, kind, phone, busy, close, onSend }: { post: PostFull; kind: 'send-back' | 'hold'; phone: boolean; busy: boolean; close: () => void; onSend: (note: string) => void }) {
  const box = useRef<HTMLFormElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const key = kind + post.id
  const [text, setText] = useState(() => drafts.get(key) ?? (kind === 'send-back' && post.status === 'sent_back' ? (post.note?.text ?? '') : ''))
  const back = kind === 'send-back'
  const ready = !back || saysMore(text)
  useEffect(() => void drafts.set(key, text), [key, text])
  useLayer(box, close, !phone)
  const topics = back ? [t('Text'), post.media.some((one) => one.kind === 'video') ? t('Video') : t('Picture'), t('Date')] : [t('Stock'), t('Price'), t('Date')]
  const add = (topic: string) => {
    const line = topic + ': '
    // At once, so that the first letter typed after it lands in the right place.
    flushSync(() => setText((old) => (old.includes(line) ? old : old.trimEnd() ? old.trimEnd() + '\n' + line : line)))
    const el = area.current
    if (!el) return
    const stop = el.value.indexOf('\n', el.value.indexOf(line) + line.length)
    el.focus()
    el.setSelectionRange(stop < 0 ? el.value.length : stop, stop < 0 ? el.value.length : stop)
  }
  const title = back ? t('What should change?') : t('Why does it wait?')
  const hint = !back ? t('You can leave this empty.') : text.trim() && !ready ? t('Write what should change.') : t('Claude, ChatGPT and the team can read this. The post comes back to you when it is changed.')
  const fields = (
    <>
      <div className="chips">
        {topics.map((topic) => (
          <button key={topic} type="button" className="chip" onClick={() => add(topic)}>
            {topic}
          </button>
        ))}
      </div>
      <TextArea
        ref={area}
        aria-label={title}
        value={text}
        onChange={setText}
        maxLength={2000}
        autoFocus
        placeholder={back ? t('For example: mention the 250 ml bottle in the first line.') : t('For example: wait until the strawberries are back in stock.')}
        hint={hint}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
          event.preventDefault()
          if (ready && !busy) onSend(text.trim())
        }}
      />
    </>
  )
  const buttons = (
    <>
      <Button onClick={close}>{t('Cancel')}</Button>
      <Button kind="main" busy={busy} disabled={!ready} onClick={() => onSend(text.trim())}>
        {back ? t('Send back') : t('Hold')}
      </Button>
    </>
  )
  if (phone)
    return (
      <Dialog title={title} close={close} footer={buttons}>
        {fields}
      </Dialog>
    )
  return (
    <form ref={box} className="rv-note" aria-label={title} onSubmit={(event) => event.preventDefault()}>
      <h2>{title}</h2>
      {fields}
      <footer>{buttons}</footer>
    </form>
  )
}

/** Only what still needs a decision, or every post around this one. */
export type Which = BoardStatus | 'all'
export const Scope = ({ value, onChange, open }: { value: Which; onChange: (value: Which) => void; open?: number }) => (
  <Segmented
    label={t('Which posts to show')}
    value={value}
    onChange={onChange}
    options={[
      { value: 'review', label: t('To review'), count: open },
      // The calendar showed only posts of this status when it opened the review.
      ...(value !== 'review' && value !== 'all' ? [{ value, label: t(STATUS[value].label) }] : []),
      { value: 'all', label: t('All') },
    ]}
  />
)
export const left = (n: number) => (n ? tn(n, '{n} left to review', '{n} left to review') : t('Nothing left to review'))
