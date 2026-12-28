import { useState, type ReactNode } from 'react'
import { Link } from '../../app/router.tsx'
import { refresh, send, useAction } from '../../app/api.ts'
import { useAt, useCan } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, cx } from '../../ui/controls.tsx'
import { Why } from '../../ui/overlay.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { Dot, nameOf } from '../../ui/data.tsx'
import { STATUS } from '../../ui/status.ts'
import type { Platform } from '../../../shared/platforms.ts'
import type { BoardStatus, PostCard } from '../../../shared/posts.ts'
import { DAY } from '../../../shared/time.ts'
import { noteWords } from '../connections/words.ts'
import type { Unscheduled } from '../review/order.ts'
import { ScheduleAll } from '../review/schedule.tsx'
import { isLate, momentOf } from './plan.ts'
import { Cover, Item } from './item.tsx'
import { backWords, momentWords, statusWords, waitingWords, whenWords } from './words.ts'

export type Counts = Record<BoardStatus, number>
export type PostTools = {
  now: number
  link: (post: PostCard) => string
  open: (post: PostCard) => void
  menu: (post: PostCard, at: HTMLElement | { x: number; y: number }) => void
  /** The names of the other accounts on the network of a post or a stream. */
  others: (one: { platform: Platform | null; handle: string }) => string[]
  waits: (id: string) => boolean
  /** The post in somebody's hand, and the one it would trade times with. */
  held: string
  traded: string
  from: string
}

/** What somebody does first here: a writer changes what was sent back, an approver reviews. */
export const startWords = ({ back, approver }: { back: PostCard[]; approver: boolean }) => (back.length ? t('See what to change') : approver ? t('Start reviewing') : t('Look through them'))

export function Headline({ todo, back, posts, open, filtered, tools, onNew, onStart, fold }: { todo: PostCard[]; back: PostCard[]; posts: PostCard[]; open: Unscheduled; filtered: boolean; tools: PostTools; onNew: () => void; onStart: () => void; /** The button that leaves only the calendar. Phones have none. */ fold?: ReactNode }) {
  const can = useCan()
  const approver = can('approve')
  const start = back.length > 0 || todo.length > 0
  // Once everything is decided, the next step is to schedule what was approved.
  const ready = start ? [] : open.ready
  const main = back.length > 0 || (approver && start) || ready.length > 0
  return (
    <div className="pl-head">
      {fold}
      <div>
        <h2>{back.length ? tn(back.length, '1 post was sent back', '{n} posts were sent back') : todo.length ? tn(todo.length, '{n} post to review', '{n} posts to review') : t('Nothing to review')}</h2>
        <p>{back.length ? backWords(back, tools.now) : waitingWords(todo, posts, tools.now, approver, filtered)}</p>
      </div>
      <div className="pl-do">
        {start && (
          <Button kind={main ? 'main' : 'ghost'} onClick={onStart}>
            {startWords({ back, approver })}
          </Button>
        )}
        <ScheduleAll posts={ready} main />
        {can('create') && (
          <Button kind={main ? 'ghost' : 'main'} icon="plus" onClick={onNew}>
            {t('New post')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** What people decided, and what happened to it afterwards. Two groups, because approving never publishes. */
export const GROUPS: { title: string; boards: BoardStatus[] }[] = [
  { title: 'Approval', boards: ['review', 'sent_back', 'hold', 'approved', 'draft'] },
  { title: 'Publishing', boards: ['scheduled', 'live', 'failed'] },
]
/** Without `counts` nobody knows how many there are. */
export function States({ counts, changed, value, onChange }: { counts: Counts | null; changed: number; value: BoardStatus | ''; onChange: (value: BoardStatus | '') => void }) {
  return (
    <div className="pl-states" role="group" aria-label={t('Show only')}>
      {GROUPS.map((group) => (
        <div key={group.title}>
          <h3>
            {t(group.title)}
            {group.title === 'Publishing' && <Why label={t('Approved and published are two things')}>{t('Approving a post does not publish it. It waits until somebody schedules it, unless its account publishes approved posts by itself. “Scheduled” means that Buffer has the post and sends it at its time.')}</Why>}
          </h3>
          {group.boards.map((board) => {
            const n = counts?.[board]
            if (board === 'failed' && !n) return null
            return (
              <button key={board} type="button" aria-pressed={value === board} disabled={n === 0 && value !== board} onClick={() => onChange(value === board ? '' : board)}>
                <Dot {...STATUS[board]} />
                <span>{statusWords(board, 'list')}</span>
                {board === 'review' && !!n && changed > 0 && <em>{t('{n} changed', { n: changed })}</em>}
                {board === 'approved' && !!n && <em>{t('not scheduled yet')}</em>}
                <b>{n ?? '–'}</b>
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** The same as chips in one line, for phones and narrow windows. */
export const StatusChips = ({ counts, value, onChange }: { counts: Counts | null; value: BoardStatus | ''; onChange: (value: BoardStatus | '') => void }) =>
  GROUPS.flatMap((group) => group.boards).map(
    (board) =>
      ((counts ? counts[board] > 0 : board !== 'failed') || value === board) && (
        <button key={board} type="button" className="chip" aria-pressed={value === board} onClick={() => onChange(value === board ? '' : board)}>
          <Dot {...STATUS[board]} />
          {statusWords(board, 'list')}
          {counts && <b>{counts[board]}</b>}
        </button>
      ),
  )

/** One line about what went wrong or needs an answer. It opens the lists. */
export function Alert({ posts, open, now, onOpen }: { posts: PostCard[]; open: Unscheduled; now: number; onOpen: () => void }) {
  const failed = posts.filter((post) => post.board === 'failed').length
  const late = posts.filter((post) => post.board === 'approved' && isLate(post, now)).length
  // What is far away can wait. As soon as one of them is close, all of them are named, with the same number as in the list.
  const due = (list: PostCard[]) => (list.some((post) => post.scheduledAt! < now + 2 * DAY) ? list.length : 0)
  const asked = posts.filter((post) => post.proposal && post.delivery !== 'live').length
  const words = [
    failed && tn(failed, '{n} was not sent', '{n} were not sent'),
    late && tn(late, '{n} approved post is late', '{n} approved posts are late'),
    due(open.ready) && t('{n} ready to schedule', { n: due(open.ready) }),
    due(open.hand) && t('{n} to post by hand', { n: due(open.hand) }),
    asked && tn(asked, '{n} suggested time', '{n} suggested times'),
  ].filter(Boolean)
  if (!words.length) return null
  return (
    <button type="button" className={cx('pl-alert', failed > 0 && 'is-red')} aria-haspopup="dialog" onClick={onOpen}>
      <Icon name="alert" />
      <span>{words.join(' · ')}</span>
      <Icon name="next" />
    </button>
  )
}

const SHORT = 3
/** A short list of posts that wait for somebody. */
function Waiting({ title, posts, tools, tone, line, foot, children }: { title: string; posts: PostCard[]; tools: PostTools; tone?: 'red' | 'amber'; line: (post: PostCard) => ReactNode; foot?: (post: PostCard) => ReactNode; children?: ReactNode }) {
  const [all, setAll] = useState(false)
  if (!posts.length) return null
  const shown = all ? posts : posts.slice(0, posts.length === SHORT + 1 ? SHORT + 1 : SHORT)
  return (
    <section className={cx('pl-wait', tone && `is-${tone}`)}>
      <h3>
        {title}
        <b>{posts.length}</b>
      </h3>
      <ul>
        {shown.map((post) => (
          <li key={post.id}>
            <Link
              to={tools.link(post)}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) return
                event.preventDefault()
                tools.open(post)
              }}
            >
              <Cover post={post} />
              <span>
                <strong className="clip">{post.title}</strong>
                <small className="lines2">{line(post)}</small>
              </span>
            </Link>
            {foot?.(post)}
          </li>
        ))}
      </ul>
      {posts.length > shown.length && (
        <Button kind="plain" small onClick={() => setAll(true)}>
          {t('Show all {n}', { n: posts.length })}
        </Button>
      )}
      {children}
    </section>
  )
}

/** Not sent, too late, not scheduled, sent back, on hold and suggested times: everything that stops until a person does something. */
export function Todo({ posts, open, tools }: { posts: PostCard[]; open: Unscheduled; tools: PostTools }) {
  const failed = posts.filter((post) => post.board === 'failed')
  const late = posts.filter((post) => post.board === 'approved' && isLate(post, tools.now))
  const back = posts.filter((post) => post.board === 'sent_back')
  const hold = posts.filter((post) => post.board === 'hold')
  const asked = posts.filter((post) => post.proposal && post.delivery !== 'live')
  const where = (post: PostCard) => (
    <span className="pl-where">
      <PlatformIcon platform={post.platform} />
      {momentWords(momentOf(post))}
      {tools.others(post).length > 0 && ` · ${post.handle}`}
    </span>
  )
  return (
    <>
      <Waiting title={t('Not sent')} tone="red" posts={failed} tools={tools} line={(post) => (post.remark ? noteWords(post.remark, post.deliveryCode, post.platform) : t('Open it to see why, and try again.'))} />
      <Waiting title={t('Approved, but the time has passed')} tone="amber" posts={late} tools={tools} line={(post) => where(post)} />
      <Waiting title={t('Ready to schedule')} tone="amber" posts={open.ready} tools={tools} line={(post) => where(post)}>
        <ScheduleAll posts={open.ready} />
      </Waiting>
      <Waiting title={t('To post by hand')} posts={open.hand} tools={tools} line={(post) => where(post)} />
      <Waiting title={t('Suggested times')} posts={asked} tools={tools} line={(post) => <>{momentWords(post.scheduledAt)} → <b>{momentWords(post.proposal!.at)}</b></>} foot={(post) => <Answer post={post} />} />
      <Waiting title={t('Sent back')} posts={back} tools={tools} line={(post) => (post.remark ? `“${post.remark}”` : where(post))} />
      <Waiting title={t('On hold')} posts={hold} tools={tools} line={(post) => post.remark || t('No reason given.')} />
    </>
  )
}

/** An approver takes the suggested time or leaves things as they are. */
export function Answer({ post, tall }: { post: PostCard; tall?: boolean }) {
  const can = useCan()
  const at = useAt()
  const [answer, busy] = useAction(async (accept: boolean) => {
    const { proposal } = post
    await send('POST', at(`/posts/${post.id}/proposal`), { version: post.version, accept })
    toast(accept ? t('Moved to {when}', { when: whenWords(proposal!.at) }) : t('The old time stays.'), { note: post.title })
    for (const part of ['/board', '/posts', '/counts']) refresh(at(part))
  }, (error) => (toastError(error), refresh(at('/board'))))
  if (!post.proposal) return null
  const words = (
    <>
      {nameOf(post.proposal.by)}
      {post.proposal.note && `: “${post.proposal.note}”`}
    </>
  )
  return (
    <div className="pl-answer">
      <small>{words}</small>
      {can('approve') && (
        <span>
          <Button small={!tall} busy={busy} icon="check" onClick={() => void answer(true)}>
            {t('Take it')}
          </Button>
          <Button small={!tall} kind="plain" disabled={busy} onClick={() => void answer(false)}>
            {t('Keep the old time')}
          </Button>
        </span>
      )}
    </div>
  )
}

/** Posts without a date. Something can be dragged out of here onto a day, and a post dropped here loses its date. */
export function Tray({ posts, tools, over }: { posts: PostCard[]; tools: PostTools; over: boolean }) {
  if (!posts.length && !tools.held) return null
  return (
    <section className={cx('pl-tray', over && 'is-over', !posts.length && 'is-empty')} data-day="" data-calm aria-label={t('No date yet')}>
      <h3>
        {t('No date yet')}
        {posts.length > 0 && <b>{posts.length}</b>}
      </h3>
      {posts.length ? (
        <div>
          {posts.map((post) => (
            <Item key={post.id} post={post} look="cell" now={tools.now} href={tools.link(post)} others={tools.others(post)} waits={tools.waits(post.id)} held={tools.held === post.id} from={tools.from === post.id} onOpen={tools.open} onMenu={tools.menu} />
          ))}
        </div>
      ) : (
        <p>{t('Drop it here to take off its date.')}</p>
      )}
    </section>
  )
}
