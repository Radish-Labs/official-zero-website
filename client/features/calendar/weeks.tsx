import type { ReactNode, RefObject } from 'react'
import { Link } from '../../app/router.tsx'
import { lang, t } from '../../app/i18n.ts'
import { cx } from '../../ui/controls.tsx'
import { Icon } from '../../ui/icons.tsx'
import type { PostCard } from '../../../shared/posts.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { clockOf, dayOf, monthName, weekdayNames, type Day } from '../../../shared/time.ts'
import type { Held } from './carry.tsx'
import { daysOfWeek, isOddMonth } from './plan.ts'
import { Account, Item, type Look } from './item.tsx'
import type { PostTools } from './lead.tsx'
import { fullDay } from './words.ts'

/** A live stream, as far as the calendar needs to know it. */
export type Stream = { id: string; title: string; startsAt: number; minutes: number; state: string; platform: Platform | null; handle: string }

/** wide: in lists and on phones. tall: in the week view, where the title has room under the time. */
export function StreamItem({ stream, link, others, wide, tall }: { stream: Stream; link: string; others: string[]; wide?: boolean; tall?: boolean }) {
  const { platform, handle, title } = stream
  const on = stream.state === 'live'
  return (
    <Link to={link} className={cx('pl-stream', wide && 'is-row', tall && 'is-tall')} aria-label={[t('Live stream'), title, platform && `${PLATFORMS[platform].name} ${handle}`, clockOf(stream.startsAt)].filter(Boolean).join(', ')} title={title} data-still>
      <Icon name="live" />
      <b>{clockOf(stream.startsAt)}</b>
      <span className={tall ? 'lines2' : 'clip'}>{wide || tall ? title : on ? t('Live now') : t('Stream')}</span>
      {platform && <Account of={{ platform, handle }} others={others} />}
    </Link>
  )
}

export type DayTools = PostTools & {
  held: string
  hover: Held | null
  /** The day under files that somebody brings from the computer. */
  bringing: string | null
  canCreate: boolean
  streams: Map<Day, Stream[]>
  streamLink: (stream: Stream) => string
  onNew: (day: Day) => void
  onMore: (day: Day, at: HTMLElement) => void
}

/** How many posts a day shows before the rest goes behind “+3 more”. */
export const FIT = 3

function DayCell({ day, today, posts, tools, look, month }: { day: Day; today: Day; posts: PostCard[]; tools: DayTools; look: Look; month: boolean }) {
  const streams = tools.streams.get(day) ?? []
  const fit = look === 'tall' ? Infinity : Math.max(1, FIT - Math.min(1, streams.length))
  // One post more than fits costs the same line as saying so.
  const shown = posts.length > fit ? posts.slice(0, fit) : posts
  const hover = tools.hover?.day === day ? tools.hover.goal : undefined
  const over = tools.bringing === day || (hover && hover.kind !== 'stay' && hover.kind !== 'trade' && hover.kind !== 'no')
  const l = lang()
  return (
    <div
      className={cx('pl-day', isOddMonth(day) && 'is-odd', day < today && 'is-past', day === today && 'is-today', over && 'is-over', hover?.kind === 'no' && 'is-no')}
      data-day={day}
      role="group"
      aria-label={fullDay(day, today) + (posts.length ? ', ' + t(posts.length === 1 ? '{n} post' : '{n} posts', { n: posts.length }) : '')}
      aria-current={day === today ? 'date' : undefined}
    >
      <header>
        <span className={cx('pl-date', day.endsWith('-01') && 'is-first')} aria-hidden="true">
          <b>{Number(day.slice(8))}</b>
          {month && <i>{monthName(day, l, true)}</i>}
          {day === today && <em>{t('Today')}</em>}
        </span>
        {tools.canCreate && day >= today && (
          <button type="button" className="pl-plus" data-still aria-label={t('New post on {day}', { day: fullDay(day, today) })} title={t('New post')} onClick={() => tools.onNew(day)}>
            <Icon name="plus" />
          </button>
        )}
      </header>
      {streams.map((stream) => (
        <StreamItem key={stream.id} stream={stream} link={tools.streamLink(stream)} others={tools.others(stream)} tall={look === 'tall'} />
      ))}
      {shown.map((post) => (
        <Item key={post.id} post={post} look={look} now={tools.now} href={tools.link(post)} others={tools.others(post)} waits={tools.waits(post.id)} held={tools.held === post.id} traded={tools.traded === post.id} from={tools.from === post.id} onOpen={tools.open} onMenu={tools.menu} />
      ))}
      {posts.length > shown.length && (
        <button type="button" className="pl-rest" data-still aria-haspopup="dialog" onClick={(event) => tools.onMore(day, event.currentTarget)}>
          {t('+{n} more', { n: posts.length - shown.length })}
        </button>
      )}
    </div>
  )
}

const Names = ({ days, today }: { days?: Day[]; today: Day }) => (
  <div className="pl-names" aria-hidden="true">
    {weekdayNames(lang()).map((name, i) => (
      <span key={name} className={days?.[i] === today ? 'is-today' : undefined}>
        {name}
      </span>
    ))}
  </div>
)

/** Weeks from Monday to Sunday, one under the other, straight through the months. */
export function Weeks({ weeks, posts, today, tools, area, onScroll, earlier, later }: { weeks: Day[]; posts: Map<Day | '', PostCard[]>; today: Day; tools: DayTools; area: RefObject<HTMLDivElement | null>; onScroll: () => void; earlier: () => void; later: () => void }) {
  return (
    <div className="pl-weeks" ref={area} onScroll={onScroll} tabIndex={-1}>
      <Names today={today} />
      <button type="button" className="pl-further" onClick={earlier}>
        <Icon name="up" />
        {t('Earlier weeks')}
      </button>
      {weeks.map((week) => (
        <div className="pl-week" key={week} data-mark={week}>
          {daysOfWeek(week).map((day, i) => (
            <DayCell key={day} day={day} today={today} posts={posts.get(day) ?? []} tools={tools} look="cell" month={i === 0 || day.endsWith('-01')} />
          ))}
        </div>
      ))}
      <button type="button" className="pl-further" onClick={later}>
        <Icon name="down" />
        {t('Later weeks')}
      </button>
    </div>
  )
}

/** One week with room for large pictures and every post. */
export function OneWeek({ week, posts, today, tools, area, empty }: { week: Day; posts: Map<Day | '', PostCard[]>; today: Day; tools: DayTools; area: RefObject<HTMLDivElement | null>; empty?: ReactNode }) {
  const days = daysOfWeek(week)
  return (
    <div className="pl-weeks is-one" ref={area} tabIndex={-1}>
      <Names days={days} today={today} />
      <div className="pl-week" key={week}>
        {days.map((day, i) => (
          <DayCell key={day} day={day} today={today} posts={posts.get(day) ?? []} tools={tools} look="tall" month={i === 0 || day.endsWith('-01')} />
        ))}
      </div>
      {empty}
    </div>
  )
}

export const streamsByDay = (streams: Stream[]) => {
  const out = new Map<Day, Stream[]>()
  for (const stream of [...streams].sort((a, b) => a.startsAt - b.startsAt)) {
    const day = dayOf(stream.startsAt)
    out.set(day, [...(out.get(day) ?? []), stream])
  }
  return out
}

/** The part for live streams may not be there yet, and it may send a list or an object with one. */
export function readStreams(data: unknown): Stream[] {
  const list = Array.isArray(data) ? data : ((data as { streams?: unknown[]; items?: unknown[] } | undefined)?.streams ?? (data as { items?: unknown[] } | undefined)?.items ?? [])
  if (!Array.isArray(list)) return []
  return list.flatMap((entry) => {
    const s = entry as Record<string, any>
    const startsAt = Number(s?.startsAt ?? s?.starts_at)
    if (!s?.id || !Number.isFinite(startsAt) || !startsAt || s.state === 'cancelled') return []
    return [{ id: String(s.id), title: String(s.title ?? ''), startsAt, minutes: Number(s.minutes) || 60, state: String(s.state ?? 'planned'), platform: (s.platform ?? s.account?.platform ?? null) as Platform | null, handle: String(s.handle ?? s.account?.handle ?? '') }]
  })
}
