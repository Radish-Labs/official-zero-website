import { useState } from 'react'
import { t } from '../../app/i18n.ts'
import { Button, IconButton, TextArea } from '../../ui/controls.tsx'
import { MomentField } from '../../ui/dates.tsx'
import { Dialog, Popover, Sheet, usePhone } from '../../ui/overlay.tsx'
import { Empty } from '../../ui/data.tsx'
import { stands, type PostCard } from '../../../shared/posts.ts'
import { MINUTE, addDays, clockOf, dayOf, type Day } from '../../../shared/time.ts'
import { aim, isHanded, momentOf, type Aim, type Goal } from './plan.ts'
import { Cover, Item } from './item.tsx'
import type { PostTools } from './lead.tsx'
import { StreamItem, type Stream } from './weeks.tsx'
import { fullDay, momentWords } from './words.ts'

/** Changes the day and time by hand. The same as dragging, for keyboards, screen readers and exact minutes. */
export function MoveDialog({ post, plan, act, close }: { post: PostCard; plan: Aim; act: (post: PostCard, goal: Goal, note?: string) => void; close: () => void }) {
  const { now, approver, posts } = plan
  const suggests = stands(post) && !approver
  const [value, setValue] = useState<number | null>(() => {
    if (post.scheduledAt !== null && post.scheduledAt > now) return post.scheduledAt
    // Without a time, or when it has passed, it starts with the next moment that fits.
    for (let i = 0; i < 14; i++) {
      const goal = aim({ ...post, status: 'review', heldFrom: null }, addDays(dayOf(now), i), '', plan)
      if (goal.kind === 'move' && goal.at) return goal.at
    }
    return null
  })
  const [note, setNote] = useState('')
  const wrong = value !== null && value < now ? t('This time has passed. Choose a later one.') : null
  const same = value === post.scheduledAt
  const others = value === null ? [] : posts.filter((other) => other.id !== post.id && other.accountId === post.accountId && momentOf(other) !== null && dayOf(momentOf(other)!) === dayOf(value))
  const near = others.find((other) => Math.abs(momentOf(other)! - value!) < 30 * MINUTE)
  const hint = near
    ? t('“{title}” goes out on this account at {time}, so close together that they compete.', { title: near.title, time: clockOf(momentOf(near)!) })
    : others.length
      ? t('Also on this account that day: {times}.', { times: others.map((other) => clockOf(momentOf(other)!)).join(', ') })
      : value !== null
        ? t('Nothing else is planned on this account that day.')
        : suggests
          ? t('Choose the day and time that you suggest.')
          : t('Without a date it waits under “No date yet”.')
  const save = () => {
    close()
    act(post, suggests ? { kind: 'suggest', at: value! } : { kind: 'move', at: value }, note.trim())
  }
  return (
    <Dialog
      title={suggests ? t('Suggest another time') : t('Change date and time')}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" disabled={!!wrong || same || (suggests && value === null)} onClick={save}>
            {suggests ? t('Suggest this time') : value === null ? t('Take off the date') : t('Save the time')}
          </Button>
        </>
      }
    >
      <div className="pl-about">
        <Cover post={post} />
        <span>
          <strong className="clip">{post.title}</strong>
          <small className="clip">
            {post.handle} · {momentWords(momentOf(post))}
          </small>
        </span>
      </div>
      <MomentField label={t('Day and time in Jakarta')} value={value} min={now} onChange={setValue} slots={plan.slots(post.accountId)} wrong={wrong} hint={hint} />
      {suggests && <TextArea label={t('Why? (optional)')} value={note} onChange={setNote} rows={2} maxLength={500} placeholder={t('For example: the promo starts on that day.')} />}
      {suggests && <p className="faint">{t('This post is approved, so an approver decides. Until then it stays where it is.')}</p>}
      {!suggests && isHanded(post) && <p className="faint">{t('Buffer already has this post. The new time counts as soon as Buffer confirms it.')}</p>}
    </Dialog>
  )
}

/** Everything on one day: beside the calendar on computers, from below on phones. */
/** All posts of a day, or all without a date (''). */
export function DayPanel({ day, posts, streams, streamLink, tools, anchor, canCreate, onNew, close }: { day: Day | ''; posts: PostCard[]; streams: Stream[]; streamLink: (stream: Stream) => string; tools: PostTools; anchor: HTMLElement | null; canCreate: boolean; onNew: (day: Day) => void; close: () => void }) {
  const phone = usePhone()
  const today = dayOf(tools.now)
  const open = canCreate && day >= today
  const title = day ? fullDay(day, today) : t('No date yet')
  const list = (
    <div className="pl-list">
      {streams.map((stream) => (
        <StreamItem key={stream.id} stream={stream} link={streamLink(stream)} others={tools.others(stream)} wide />
      ))}
      {posts.map((post) => (
        <Item key={post.id} post={post} look="row" now={tools.now} href={tools.link(post)} others={tools.others(post)} waits={tools.waits(post.id)} held={tools.held === post.id} onOpen={tools.open} onMenu={tools.menu} />
      ))}
      {!posts.length && !streams.length && <Empty small icon="calendar" title={day < today ? t('Nothing went out on this day.') : t('Nothing is planned on this day.')} />}
    </div>
  )
  const count = posts.length ? t(posts.length === 1 ? '{n} post' : '{n} posts', { n: posts.length }) : undefined
  if (phone || !anchor)
    return (
      <Sheet
        title={title}
        note={count}
        close={close}
        footer={
          open && (
            <Button kind="main" icon="plus" wide tall onClick={() => (close(), onNew(day))}>
              {t('New post on this day')}
            </Button>
          )
        }
      >
        {list}
      </Sheet>
    )
  return (
    <Popover anchor={anchor} close={close} label={title}>
      <div className="pl-panel">
        <header>
          <div>
            <h2>{title}</h2>
            <p>{count}</p>
          </div>
          {open && <IconButton icon="plus" small label={t('New post on {day}', { day: title })} onClick={() => (close(), onNew(day))} />}
          <IconButton icon="close" small label={t('Close')} onClick={close} />
        </header>
        {list}
      </div>
    </Popover>
  )
}

