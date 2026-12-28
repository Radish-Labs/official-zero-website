import { useState, type ReactNode } from 'react'
import { Link } from '../../app/router.tsx'
import { refresh, send, useAction } from '../../app/api.ts'
import { useAt, useCan } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button, cx } from '../../ui/controls.tsx'
import { Why } from '../../ui/overlay.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { nameOf } from '../../ui/data.tsx'
import type { BoardStatus, PostCard } from '../../../shared/posts.ts'
import { DAY } from '../../../shared/time.ts'
import { inOrder, isLate, momentOf } from './plan.ts'
import { Cover, Item } from './item.tsx'
import { STATUS, momentWords, statusWords, whenWords } from './words.ts'

export type Counts = Record<BoardStatus, number>
export type PostTools = {
  now: number
  link: (post: PostCard) => string
  open: (post: PostCard) => void
  menu: (post: PostCard, at: HTMLElement | { x: number; y: number }) => void
  named: (post: PostCard) => boolean
  waits: (id: string) => boolean
  /** The post in somebody's hand, and the one it would trade times with. */
  held: string
  traded: string
  from: string
}

/** One true sentence about what waits. */
export function waitingWords(todo: PostCard[], posts: PostCard[], now: number, approver: boolean, filtered: boolean): string {
  if (!todo.length) {
    const next = posts.filter((post) => (momentOf(post) ?? 0) > now && ['approved', 'scheduled'].includes(post.board)).sort(inOrder)[0]
    if (next) return t('Next is “{title}”, {when}.', { title: next.title, when: whenWords(momentOf(next)!) })
    if (filtered) return t('Nothing else is planned with this filter.')
    return posts.length ? t('Nothing else is planned yet.') : t('Write the first post, or ask Claude for a plan.')
  }
  const late = todo.filter((post) => isLate(post, now)).length
  if (late) return tn(late, 'The planned time of one of them has passed.', 'The planned time of {n} of them has passed.')
  const first = todo.find((post) => post.scheduledAt !== null)
  if (!first) return t('None of them has a date yet.')
  const soon = todo.filter((post) => post.scheduledAt !== null && post.scheduledAt < now + 2 * DAY).length
  if (approver && soon > 1) return t('{n} of them are planned within two days, the first {when}.', { n: soon, when: whenWords(first.scheduledAt!) })
  return approver ? t('The first is planned for {when}.', { when: whenWords(first.scheduledAt!) }) : t('An approver decides about these. The first is planned for {when}.', { when: whenWords(first.scheduledAt!) })
}

export function Headline({ todo, posts, tools, filtered, onNew, small }: { todo: PostCard[]; posts: PostCard[]; tools: PostTools; filtered: boolean; onNew: () => void; small?: boolean }) {
  const can = useCan()
  const approver = can('approve')
  const start = todo[0]
  return (
    <div className={cx('pl-head', small && 'is-small')}>
      <div>
        <h2>{todo.length ? tn(todo.length, '{n} post to review', '{n} posts to review') : t('Nothing to review')}</h2>
        <p>{waitingWords(todo, posts, tools.now, approver, filtered)}</p>
      </div>
      <div className="pl-do">
        {start && (
          <Button kind={approver ? 'main' : 'ghost'} onClick={() => tools.open(start)}>
            {approver ? t('Start reviewing') : t('Look through them')}
          </Button>
        )}
        {can('create') && (
          <Button kind={start && approver ? 'ghost' : 'main'} icon="plus" onClick={onNew}>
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
export function States({ counts, changed, value, onChange }: { counts: Counts; changed: number; value: BoardStatus | ''; onChange: (value: BoardStatus | '') => void }) {
  return (
    <div className="pl-states" role="group" aria-label={t('Show only')}>
      {GROUPS.map((group) => (
        <div key={group.title}>
          <h3>
            {t(group.title)}
            {group.title === 'Publishing' && <Why label={t('Approved and published are two things')}>{t('Approving a post does not publish it. It waits until somebody schedules it, unless its account publishes approved posts by itself. “Scheduled” means that Buffer has the post and sends it at its time.')}</Why>}
          </h3>
          {group.boards.map((board) => {
            const n = counts[board]
            if (board === 'failed' && !n) return null
            return (
              <button key={board} type="button" aria-pressed={value === board} disabled={!n && value !== board} onClick={() => onChange(value === board ? '' : board)}>
                <i className={`pl-dot is-${STATUS[board].tone}`} />
                <span>{statusWords(board, 'list')}</span>
                {board === 'review' && n > 0 && changed > 0 && <em>{t('{n} changed', { n: changed })}</em>}
                {board === 'approved' && n > 0 && <em>{t('not scheduled yet')}</em>}
                <b>{n}</b>
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** The same as chips in one line, for phones and narrow windows. */
export const StatusChips = ({ counts, value, onChange }: { counts: Counts; value: BoardStatus | ''; onChange: (value: BoardStatus | '') => void }) =>
  GROUPS.flatMap((group) => group.boards).map(
    (board) =>
      (counts[board] > 0 || value === board) && (
        <button key={board} type="button" className="chip" aria-pressed={value === board} onClick={() => onChange(value === board ? '' : board)}>
          <i className={`pl-dot is-${STATUS[board].tone}`} />
          {statusWords(board, 'list')}
          <b>{counts[board]}</b>
        </button>
      ),
  )

/** One line about what went wrong or needs an answer. It opens the lists. */
export function Alert({ posts, now, onOpen }: { posts: PostCard[]; now: number; onOpen: () => void }) {
  const failed = posts.filter((post) => post.board === 'failed').length
  const late = posts.filter((post) => post.board === 'approved' && isLate(post, now)).length
  const asked = posts.filter((post) => post.proposal && post.delivery !== 'live').length
  const words = [
    failed && tn(failed, '{n} was not sent', '{n} were not sent'),
    late && tn(late, '{n} approved post is late', '{n} approved posts are late'),
    asked && tn(asked, '{n} suggested time', '{n} suggested times'),
  ].filter(Boolean)
  if (!words.length) return null
  return (
    <button type="button" className={cx('pl-alert', failed > 0 && 'is-red')} aria-haspopup="dialog" onClick={onOpen}>
      <Icon name="alert" />
      <span className="clip">{words.join(' · ')}</span>
      <Icon name="next" />
    </button>
  )
}

const SHORT = 3
/** A short list of posts that wait for somebody. */
function Waiting({ title, posts, tools, tone, line, foot }: { title: string; posts: PostCard[]; tools: PostTools; tone?: 'red' | 'amber'; line: (post: PostCard) => ReactNode; foot?: (post: PostCard) => ReactNode }) {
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
    </section>
  )
}

const where = (post: PostCard) => (
  <span className="pl-where">
    <PlatformIcon platform={post.platform} />
    {momentWords(momentOf(post))}
  </span>
)

/** Not sent, too late, sent back, on hold and suggested times: everything that stops until a person does something. */
export function Todo({ posts, tools }: { posts: PostCard[]; tools: PostTools }) {
  const failed = posts.filter((post) => post.board === 'failed')
  const late = posts.filter((post) => post.board === 'approved' && isLate(post, tools.now))
  const back = posts.filter((post) => post.board === 'sent_back')
  const hold = posts.filter((post) => post.board === 'hold')
  const asked = posts.filter((post) => post.proposal && post.delivery !== 'live')
  return (
    <>
      <Waiting title={t('Not sent')} tone="red" posts={failed} tools={tools} line={(post) => t(post.remark || 'Open it to see why, and try again.')} />
      <Waiting title={t('Approved, but the time has passed')} tone="amber" posts={late} tools={tools} line={(post) => where(post)} />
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
            <Item key={post.id} post={post} look="cell" now={tools.now} href={tools.link(post)} named={tools.named(post)} waits={tools.waits(post.id)} held={tools.held === post.id} from={tools.from === post.id} onOpen={tools.open} onMenu={tools.menu} />
          ))}
        </div>
      ) : (
        <p>{t('Drop it here to take off its date.')}</p>
      )}
    </section>
  )
}
