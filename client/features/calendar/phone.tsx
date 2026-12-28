import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { lang, t, tn } from '../../app/i18n.ts'
import { Page } from '../../app/shell.tsx'
import { Button, IconButton, Search, cx } from '../../ui/controls.tsx'
import { Sheet } from '../../ui/overlay.tsx'
import { Empty, Ready } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import type { BoardStatus, PostCard } from '../../../shared/posts.ts'
import { addDays, addMonths, dayLabel, daysFrom, monthStart, weekStart, weekdayName, weekdayNames, type Day } from '../../../shared/time.ts'
import { useAnchor } from './anchor.ts'
import { AccountFilter, CampaignFilter } from './desk.tsx'
import { Item } from './item.tsx'
import { GROUPS, Headline, Todo } from './lead.tsx'
import { byDay, daysOfWeek, isLate } from './plan.ts'
import type { Calendar } from './use-calendar.tsx'
import { StreamItem } from './weeks.tsx'
import { STATUS, fullDay, monthsWords } from './words.ts'

/** How many posts a day shows in the list. The rest is one tap away. */
const FIT = 4

/** The calendar in one hand: the week on top, the days below, and the two main buttons always within reach. */
export function Phone({ calendar: c }: { calendar: Calendar }) {
  const { today, filters, setFilters, tools, filtered } = c
  const [start, setStart] = useState<Day>(c.memory.start)
  c.keep.start = start
  const [day, setDay] = useState<Day>(start)
  const [week, setWeek] = useState<Day>(weekStart(start))
  const [month, setMonth] = useState<Day | null>(null)
  const [sheet, setSheet] = useState<'filters' | 'todo' | null>(null)
  const closeSheet = useCallback(() => setSheet(null), [])
  const agenda = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [cover, setCover] = useState(112)
  const [away, setAway] = useState(false)
  c.scroller.current = () => null

  useLayoutEffect(() => {
    const measure = () => strip.current && setCover(strip.current.offsetHeight)
    measure()
    const watcher = new ResizeObserver(measure)
    if (strip.current) watcher.observe(strip.current)
    return () => watcher.disconnect()
  }, [])
  // The two main buttons float above the dock as soon as the ones on top are out of sight.
  useEffect(() => {
    const watcher = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting && entry.boundingClientRect.top < 0))
    const target = head.current?.querySelector('.pl-do')
    if (target) watcher.observe(target)
    return () => watcher.disconnect()
  }, [c.board.data === undefined, c.todo.length > 0])

  const anchor = useAnchor({
    area: () => agenda.current,
    start: c.memory.anchor ?? { key: '', top: 0 },
    inset: cover,
    loose: true,
    onSeen: (first) => {
      setDay((old) => (old === first ? old : first))
      setWeek((old) => (old === weekStart(first) ? old : weekStart(first)))
    },
  })
  const frame = useRef(0)
  const note = useRef(anchor.note)
  note.current = anchor.note
  useEffect(() => {
    const scrolled = () => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => (note.current(), (c.keep.anchor = anchor.now())))
    }
    window.addEventListener('scroll', scrolled, { passive: true })
    return () => (cancelAnimationFrame(frame.current), window.removeEventListener('scroll', scrolled))
  }, [])

  const [, draw] = useState(0)
  const to = (target: Day, smooth = true) => {
    if (filtered) c.clear()
    if (target < start) setStart(weekStart(target))
    c.reach(weekStart(target), 0, 3)
    setWeek(weekStart(target))
    setDay(target)
    anchor.jump(target, smooth)
    draw((n) => n + 1)
  }
  const flip = (by: 1 | -1) => {
    const next = addDays(week, 7 * by)
    to(weekStart(today) === next ? today : next)
  }

  const days = useMemo(() => daysFrom(start, c.window.to), [start, c.window.to])
  const found = useMemo(() => byDay(c.found), [c.found])
  const undated = c.days.get('') ?? []
  const urgent = {
    failed: c.inFilter.filter((post) => post.board === 'failed').length,
    late: c.inFilter.filter((post) => post.board === 'approved' && isLate(post, c.now)).length,
    asked: c.inFilter.filter((post) => post.proposal && post.delivery !== 'live').length,
  }
  const alerts = [
    urgent.failed && tn(urgent.failed, '{n} was not sent', '{n} were not sent'),
    urgent.late && tn(urgent.late, '{n} approved post is late', '{n} approved posts are late'),
    urgent.asked && tn(urgent.asked, '{n} suggested time', '{n} suggested times'),
  ].filter(Boolean)

  const row = (post: PostCard) => <Item key={post.id} post={post} look="row" now={c.now} href={tools.link(post)} named waits={tools.waits(post.id)} held={tools.held === post.id} traded={tools.traded === post.id} from={tools.from === post.id} onOpen={tools.open} onMenu={tools.menu} />
  const section = (date: Day, posts: PostCard[], all = false) => {
    const streams = c.streams.get(date) ?? []
    const shown = all || posts.length <= FIT ? posts : posts.slice(0, FIT - 1)
    const goal = c.held?.day === date ? c.held.goal : undefined
    return (
      <section key={date} className={cx('pl-date-row', date < today && 'is-past', date === today && 'is-today', !posts.length && !streams.length && 'is-empty', goal && goal.kind !== 'stay' && goal.kind !== 'trade' && (goal.kind === 'no' ? 'is-no' : 'is-over'))} data-mark={date} data-day={date} aria-label={fullDay(date, today)}>
        <header>
          <button type="button" data-still onClick={() => c.setMore({ day: date, anchor: null })}>
            <strong>{date === today ? t('Today') : date === addDays(today, 1) ? t('Tomorrow') : weekdayName(date, lang())}</strong>
            <span>{(date === today || date === addDays(today, 1) ? `${weekdayName(date, lang(), true)}, ` : '') + dayLabel(date, lang(), date < addDays(today, 200) ? date : today)}</span>
          </button>
          {c.writer && date >= today && <IconButton icon="plus" bare label={t('New post on {day}', { day: fullDay(date, today) })} data-still onClick={() => c.onNew(date)} />}
        </header>
        {(shown.length > 0 || streams.length > 0) && (
          <div className="pl-list">
            {streams.map((stream) => (
              <StreamItem key={stream.id} stream={stream} link={c.dayTools.streamLink(stream)} wide />
            ))}
            {shown.map(row)}
            {posts.length > shown.length && (
              <button type="button" className="pl-rest" data-still aria-haspopup="dialog" onClick={() => c.setMore({ day: date, anchor: null })}>
                {t('+{n} more', { n: posts.length - shown.length })}
              </button>
            )}
          </div>
        )}
      </section>
    )
  }

  const count = [filters.account, filters.campaign, filters.q.trim()].filter(Boolean).length
  return (
    <Page title={t('Calendar')} flush>
      <div className="pl is-phone" ref={c.root} {...c.listen}>
        <Ready of={c.board}>
          {() => (
            <>
              <div className="pl-top" ref={head}>
                <Headline todo={c.todo} posts={c.inFilter} tools={tools} onNew={() => c.onNew()} />
                {alerts.length > 0 && (
                  <button type="button" className={cx('pl-alert', urgent.failed > 0 && 'is-red')} aria-haspopup="dialog" onClick={() => setSheet('todo')}>
                    <Icon name="alert" />
                    <span className="clip">{alerts.join(' · ')}</span>
                    <Icon name="next" />
                  </button>
                )}
              </div>
              <div className="pl-chips" role="group" aria-label={t('Show only')}>
                <button type="button" className={cx('chip', !count && 'is-round')} aria-pressed={count > 0} aria-haspopup="dialog" aria-label={t('Search and filter')} onClick={() => setSheet('filters')}>
                  <Icon name="filter" />
                  {count > 0 && <b>{count}</b>}
                </button>
                {GROUPS.flatMap((group) => group.boards).map((board) => (c.counts[board] || filters.status === board ? <StatusChip key={board} board={board} n={c.counts[board]} on={filters.status === board} onClick={() => setFilters({ status: filters.status === board ? '' : board })} /> : null))}
              </div>
            </>
          )}
        </Ready>
        <Strip box={strip} calendar={c} week={week} day={day} month={month} setMonth={setMonth} to={to} flip={flip} />
        <div className="pl-agenda" ref={agenda}>
          {filtered ? (
            <>
              <div className="pl-found" role="status">
                <span className="clip">
                  <b>
                    {filters.status ? `${filters.status === 'draft' ? t('Drafts') : t(STATUS[filters.status].label)}: ` : ''}
                    {tn(c.found.length, '{n} post', '{n} posts')}
                  </b>
                </span>
                <Button small icon="close" onClick={c.clear}>
                  {t('Clear')}
                </Button>
              </div>
              {[...found].filter(([date]) => date).sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, posts]) => section(date, posts, true))}
              {!c.found.length && <Empty small icon="search" title={t('No post fits these filters.')} />}
            </>
          ) : (
            <>
              <button type="button" className="pl-further" onClick={() => (setStart(addDays(weekStart(addDays(start, -1)), 0)), c.reach(weekStart(addDays(start, -1)), 0, 0))}>
                <Icon name="up" />
                {t('Earlier days')}
              </button>
              {days.map((date) => section(date, c.days.get(date) ?? []))}
              <button type="button" className="pl-further" onClick={() => c.reach(weekStart(c.window.to), 0, 3)}>
                <Icon name="down" />
                {t('Later days')}
              </button>
            </>
          )}
          {undated.length > 0 && (
            <section className="pl-date-row" data-day="" aria-label={t('No date yet')}>
              <header>
                <button type="button" tabIndex={-1} aria-hidden="true">
                  <strong>{t('No date yet')}</strong>
                  <span>{tn(undated.length, '{n} post', '{n} posts')}</span>
                </button>
              </header>
              <div className="pl-list">{undated.map(row)}</div>
            </section>
          )}
        </div>
        {c.held ? (
          c.held.post.scheduledAt !== null && (
            <div className={cx('pl-drop', c.held.day === '' && (c.held.goal?.kind === 'move' ? 'is-over' : 'is-no'))} data-day="" data-calm>
              {t('No date yet')}
            </div>
          )
        ) : (
          <div className={cx('pl-float', away && 'is-on')} inert={!away}>
            {c.todo.length > 0 && (
              <Button kind={c.approver ? 'main' : 'ghost'} onClick={() => tools.open(c.todo[0])}>
                {c.approver ? t('Start reviewing') : t('Look through them')}
                <b>{c.todo.length}</b>
              </Button>
            )}
            {c.writer &&
              (c.todo.length ? (
                <IconButton icon="plus" label={t('New post')} onClick={() => c.onNew(day >= today ? day : undefined)} />
              ) : (
                <Button kind="main" icon="plus" onClick={() => c.onNew(day >= today ? day : undefined)}>
                  {t('New post')}
                </Button>
              ))}
          </div>
        )}
      </div>
      {sheet === 'todo' && (
        <Sheet title={t('Needs somebody')} close={closeSheet}>
          <div className="pl-sheet">
            <Todo posts={c.inFilter} tools={tools} />
          </div>
        </Sheet>
      )}
      {sheet === 'filters' && (
        <Sheet
          title={t('Search and filter')}
          close={closeSheet}
          footer={
            <>
              {filtered && <Button tall onClick={() => (c.clear(), closeSheet())}>{t('Clear')}</Button>}
              <Button kind="main" tall className="grow" onClick={closeSheet}>
                {filtered ? tn(c.found.length, 'Show {n} post', 'Show {n} posts') : t('Done')}
              </Button>
            </>
          }
        >
          <div className="stack">
            <Search value={filters.q} onChange={(q) => setFilters({ q })} placeholder={t('Search for words, accounts or campaigns')} />
            <AccountFilter calendar={c} small={false} label={t('Account')} />
            {c.campaigns.length > 0 && <CampaignFilter calendar={c} small={false} label={t('Campaign')} />}
          </div>
        </Sheet>
      )}
      {c.layers}
    </Page>
  )
}

const StatusChip = ({ board, n, on, onClick }: { board: BoardStatus; n: number; on: boolean; onClick: () => void }) => (
  <button type="button" className="chip" aria-pressed={on} onClick={onClick}>
    <i className={`pl-dot is-${STATUS[board].tone}`} />
    {board === 'draft' ? t('Drafts') : t(STATUS[board].label)}
    <b>{n}</b>
  </button>
)

/** One week with a mark for each post, and the whole month one tap away. A post can be dropped on any of its days. */
function Strip({ box, calendar: c, week, day, month, setMonth, to, flip }: { box: React.RefObject<HTMLDivElement | null>; calendar: Calendar; week: Day; day: Day; month: Day | null; setMonth: (month: Day | null) => void; to: (day: Day) => void; flip: (by: 1 | -1) => void }) {
  const { today } = c
  const touch = useRef({ x: 0, y: 0 })
  const show = (next: Day | null) => {
    setMonth(next)
    if (next) c.reach(weekStart(next), 0, 6)
  }
  const cell = (date: Day, out = false) => {
    const posts = c.days.get(date) ?? []
    const goal = c.held?.day === date ? c.held.goal : undefined
    return (
      <button
        key={date}
        type="button"
        data-day={date}
        className={cx(date === today && 'is-today', date === day && 'is-here', date < today && 'is-past', out && 'is-out', goal && (goal.kind === 'no' ? 'is-no' : goal.kind !== 'stay' && 'is-over'))}
        aria-label={fullDay(date, today) + ', ' + tn(posts.length, '{n} post', '{n} posts')}
        aria-current={date === today ? 'date' : undefined}
        onClick={() => (setMonth(null), to(date))}
      >
        <b>{Number(date.slice(8))}</b>
        <span className="pl-marks">
          {posts.slice(0, 4).map((post) => (
            <i key={post.id} className={`pl-dot is-${STATUS[post.board].tone}`} />
          ))}
        </span>
      </button>
    )
  }
  const swipe = {
    onTouchStart: (event: TouchEvent) => (touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }),
    onTouchEnd: (event: TouchEvent) => {
      if (c.held) return
      const x = event.changedTouches[0].clientX - touch.current.x
      const y = event.changedTouches[0].clientY - touch.current.y
      if (Math.abs(x) < 46 || Math.abs(x) < Math.abs(y) * 1.6) return
      if (month) show(addMonths(month, x < 0 ? 1 : -1))
      else flip(x < 0 ? 1 : -1)
    },
  }
  const first = month && weekStart(month)
  return (
    <div className="pl-strip" ref={box} data-calm>
      <div className="pl-strip-top">
        <button type="button" className="pl-month" aria-expanded={!!month} onClick={() => show(month ? null : monthStart(day))}>
          <h2>{month ? monthsWords(month, month) : monthsWords(week, addDays(week, 6))}</h2>
          <Icon name={month ? 'up' : 'down'} />
        </button>
        {(day !== today || !!month) && (
          <Button small onClick={() => (setMonth(null), to(today))}>
            {t('Today')}
          </Button>
        )}
        <IconButton icon="back" bare label={month ? t('Previous month') : t('Previous week')} onClick={() => (month ? show(addMonths(month, -1)) : flip(-1))} />
        <IconButton icon="next" bare label={month ? t('Next month') : t('Next week')} onClick={() => (month ? show(addMonths(month, 1)) : flip(1))} />
      </div>
      <div className="pl-strip-names" aria-hidden="true">
        {weekdayNames(lang()).map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <div className="pl-strip-days" key={week} {...swipe}>
        {daysOfWeek(week).map((date) => cell(date))}
      </div>
      {first && (
        <div className="pl-strip-month" {...swipe}>
          {Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((date) => cell(date, date.slice(0, 7) !== month!.slice(0, 7)))}
        </div>
      )}
    </div>
  )
}
