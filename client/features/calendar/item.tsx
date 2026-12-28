import type { MouseEvent, ReactNode } from 'react'
import { Link } from '../../app/router.tsx'
import { t } from '../../app/i18n.ts'
import { cx } from '../../ui/controls.tsx'
import { Dot } from '../../ui/data.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { STATUS } from '../../ui/status.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import type { BoardStatus, PostCard } from '../../../shared/posts.ts'
import { clockOf } from '../../../shared/time.ts'
import { noteWords } from '../connections/words.ts'
import { inTwo, isHanded, isLate, isSettled, momentOf } from './plan.ts'
import { formatWords, momentWords, shortMoment, statusWords, whenWords } from './words.ts'

/** A dot and a word. The word is always there, so nobody has to know the colours. */
export const Status = ({ board, small, children }: { board: BoardStatus; small?: boolean; children?: ReactNode }) => (
  <span className="pl-state">
    <Dot {...STATUS[board]} />
    <span className="clip">{statusWords(board, small ? 'cell' : undefined)}</span>
    {children}
  </span>
)

/** The picture of a post. A post of only words shows its first words. */
export function Cover({ post, words, name }: { post: PostCard; words?: boolean; name?: string }) {
  const style = name ? { viewTransitionName: name } : undefined
  if (!post.cover && words)
    return (
      <span className="thumb pl-words" style={style}>
        <span>{post.excerpt}</span>
      </span>
    )
  return <Thumb media={post.cover} count={post.mediaCount} durationMs={post.cover?.durationMs} style={style} />
}

/** The network and the account by name. In little room the name keeps what tells it from `others`, the other accounts of this network. */
export function Account({ of, others }: { of: { platform: Platform; handle: string }; others: string[] }) {
  const [head, tail] = inTwo(of.handle, others)
  return (
    <span className="pl-account">
      <PlatformIcon platform={of.platform} />
      <span>{head}</span>
      {tail && <span>{tail}</span>}
    </span>
  )
}

export type Look = 'cell' | 'tall' | 'row'
type Props = {
  post: PostCard
  /** cell: in a day of the month view. tall: in the week view. row: in lists and on phones. */
  look: Look
  now: number
  href: string
  /** The names of the other accounts on its network. */
  others: string[]
  waits?: boolean
  held?: boolean
  traded?: boolean
  /** The post that was open last. Its picture travels back from the review screen. */
  from?: boolean
  onOpen: (post: PostCard, event: MouseEvent<HTMLAnchorElement>) => void
  onMenu: (post: PostCard, at: HTMLElement | { x: number; y: number }) => void
  tabIndex?: number
}

/** Everything about a post in one sentence, for a screen reader. */
export function sentence(post: PostCard, now: number): string {
  return [
    post.title,
    `${PLATFORMS[post.platform].name} ${post.handle}`,
    formatWords(post),
    momentWords(momentOf(post)),
    statusWords(post.board),
    post.changed && t('Changed'),
    isLate(post, now) && t('Its time has passed'),
    post.proposal && t('Suggested: {when}', { when: whenWords(post.proposal.at) }),
    post.campaign && post.campaign.code,
  ]
    .filter(Boolean)
    .join(', ')
}

export function Item({ post, look, now, href, others, waits, held, traded, from, onOpen, onMenu, tabIndex }: Props) {
  const moment = momentOf(post)
  const late = isLate(post, now)
  const fixed = isSettled(post)
  const account = <Account of={post} others={others} />
  return (
    <div
      className={cx('pl-post', `is-${look}`, held && 'is-held', traded && 'is-traded', waits && 'is-waiting', fixed && 'is-fixed')}
      data-post={post.id}
      data-board={post.board}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(post, { x: event.clientX, y: event.clientY })
      }}
    >
      <Link
        to={href}
        className="pl-open"
        draggable={false}
        tabIndex={tabIndex}
        aria-label={sentence(post, now)}
        aria-keyshortcuts={fixed ? undefined : 'Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown'}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return
          event.preventDefault()
          onOpen(post, event)
        }}
      >
        <Cover post={post} words={look !== 'cell'} name={from ? 'post-media' : undefined} />
        <span className="pl-text">
          {(moment !== null || look === 'row') && (
            <span className={cx('pl-when', late && 'is-late')}>
              {moment !== null && <b>{clockOf(moment)}</b>}
              {look === 'row' && account}
              {waits && <span className="spin" />}
            </span>
          )}
          <span className="pl-title">{post.title}</span>
          <span className="pl-foot">
            {/* A small cell has room for one of the two, and a changed post always waits for a review. */}
            {(look !== 'cell' || !post.changed) && <Status board={post.board} small={look !== 'row'} />}
            {post.changed && <span className="tag">{t('Changed')}</span>}
            {post.campaign && <span className="pl-code">{post.campaign.code}</span>}
          </span>
        </span>
        {/* In a day the account has a line of its own, so that its name has the whole width. */}
        {look !== 'row' && account}
        {post.proposal && (
          <span className="pl-ask">
            <Icon name="clock" />
            <span className="clip">{look === 'cell' ? shortMoment(post.proposal.at) : t('Suggested: {when}', { when: whenWords(post.proposal.at) })}</span>
          </span>
        )}
      </Link>
      <button type="button" className="pl-more" aria-label={t('More for {title}', { title: post.title })} aria-haspopup="menu" onClick={(event) => (event.stopPropagation(), onMenu(post, event.currentTarget))}>
        <Icon name="more" />
      </button>
    </div>
  )
}

/** What shows after resting on a small post for a moment. Everything in it is also in its label, on its own page and on phones. */
export function Tip({ post, now, box }: { post: PostCard; now: number; box: DOMRect }) {
  const right = box.right + 10 + 250 < innerWidth
  const top = Math.max(8, Math.min(box.top, innerHeight - 190))
  return (
    <div className="tip pl-tip" role="presentation" style={{ top, ...(right ? { left: box.right + 8 } : { right: innerWidth - box.left + 8 }) }}>
      <strong>{post.title}</strong>
      <span>
        <PlatformIcon platform={post.platform} />
        {post.handle} · {formatWords(post)}
      </span>
      <span>
        <Icon name="clock" />
        {momentWords(momentOf(post))}
        {isLate(post, now) && <em className="t-red"> · {t('Its time has passed')}</em>}
      </span>
      <Status board={post.board}>{post.changed && <span className="tag">{t('Changed')}</span>}</Status>
      {post.board === 'approved' && !isHanded(post) && <small>{t('Approved, but not scheduled yet.')}</small>}
      {post.remark && <small>{post.board === 'failed' ? noteWords(post.remark, post.deliveryCode, post.platform) : `“${post.remark}”`}</small>}
      {post.proposal && <small>{t('{name} suggests {when}.', { name: post.proposal.by.name, when: whenWords(post.proposal.at) })}</small>}
      {post.campaign && (
        <small>
          <span className="mono">{post.campaign.code}</span> {post.campaign.name}
        </small>
      )}
    </div>
  )
}

