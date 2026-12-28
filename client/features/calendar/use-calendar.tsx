import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { refresh, send, useApi } from '../../app/api.ts'
import { t } from '../../app/i18n.ts'
import { navigate, queryOf, useQuery } from '../../app/router.tsx'
import { useAt, useBrandId, useCan, useGo } from '../../app/session.tsx'
import { Composer, type ComposerProps } from '../composer/composer.tsx'
import { useNow } from '../../ui/dates.tsx'
import { useDropAnywhere } from '../../ui/drop.ts'
import { Icon } from '../../ui/icons.tsx'
import { Menu, isPhone, layerOpen } from '../../ui/overlay.tsx'
import { lastUndo, toast, toastError } from '../../ui/toast.tsx'
import { PLATFORMS } from '../../../shared/platforms.ts'
import { BOARD, stands, type PostCard } from '../../../shared/posts.ts'
import type { Account } from '../../../shared/types.ts'
import { addDays, clockOf, dayOf, isDay, weekStart, type Day } from '../../../shared/time.ts'
import type { Anchor } from './anchor.ts'
import { unscheduled } from '../review/order.ts'
import { Ghost, useCarry, useGlide } from './carry.tsx'
import { DayPanel, MoveDialog } from './dialogs.tsx'
import type { Counts, PostTools } from './lead.tsx'
import { useMoves, type Board } from './moves.ts'
import { aim, byDay, dayOfPost, inOrder, isFiltered, isSettled, matches, queue, stepDay, whyFixed, widen, type Aim, type Filters, type Goal, type Window } from './plan.ts'
import { readStreams, streamsByDay, type DayTools, type Stream } from './weeks.tsx'
import { fullDay } from './words.ts'

/** What the page still knows when somebody comes back from the review screen. */
type Memory = { window: Window; week: Day; anchor: Anchor | null; lead: number; query: string; from: string; back: boolean; /** The first day of the list on phones. */ start: Day }
const memories = new Map<string, Memory>()

const NONE: Filters = { status: '', account: '', campaign: '', q: '' }
const NOTHING = Object.fromEntries(BOARD.map((id) => [id, 0])) as Counts
/** What the server finds for a filter: the posts, how many there are of each status, and for words also which of all the posts hold them. */
type Answer = { items: PostCard[]; counts: Counts; ids?: string[] }
/** The part for live streams may not be there. One “not found” is enough to know. */
let noStreams = false

/** Everything that the calendar knows and does. The computer and the phone draw it differently. */
export function useCalendar() {
  const brand = useBrandId()
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const writer = can('create')
  const approver = can('approve')
  const now = useNow()
  const today = dayOf(now)

  const [memory] = useState<Memory>(() => {
    const kept = memories.get(brand)
    if (kept?.back) {
      // The way back carries no filters of its own, so the page puts back the ones that were there.
      if (!location.search && kept.query) history.replaceState(null, '', location.pathname + kept.query)
      return { ...kept, back: false }
    }
    const asked = new URLSearchParams(location.search).get('day') ?? ''
    const week = weekStart(/^\d{4}-\d\d-\d\d$/.test(asked) ? asked : dayOf(Date.now()))
    const around = isPhone() ? { from: week, to: addDays(week, 34) } : { from: addDays(week, -35), to: addDays(week, 62) }
    return { window: around, week, anchor: null, lead: 0, query: '', from: '', back: false, start: asked && isPhone() ? week : dayOf(Date.now()) }
  })
  const keep = useRef(memory)
  useEffect(() => {
    memories.set(brand, keep.current)
    return () => void memories.set(brand, keep.current)
  }, [brand])

  const [query, change] = useQuery()
  const status = query.get('status') ?? ''
  const filters: Filters = useMemo(
    () => ({ status: BOARD.find((id) => id === status) ?? '', account: query.get('account') ?? '', campaign: query.get('campaign') ?? '', q: query.get('q') ?? '' }),
    [status, query.get('account'), query.get('campaign'), query.get('q')],
  )
  const setFilters = useCallback((changes: Partial<Filters>) => change({ ...changes, day: null }), [])
  const filtered = isFiltered(filters)

  const [window_, setWindow] = useState(memory.window)
  keep.current.window = window_
  const reach = useCallback((week: Day, before?: number, after?: number) => setWindow((old) => widen(old, week, before, after)), [])

  const board = useApi<Board>(at(`/board?from=${window_.from}&to=${window_.to}`), { keep: true })
  const accountList = useApi<Account[]>(at('/accounts')).data
  const accounts = useMemo(() => (accountList ?? []).filter((account) => !account.archived), [accountList])
  const streamData = useApi(noStreams ? null : at(`/streams?from=${window_.from}&to=${window_.to}`), { keep: true })
  if (streamData.error?.status === 404) noStreams = true
  const streams = useMemo(() => streamsByDay(readStreams(streamData.data)), [streamData.data])
  /** The posts and the streams are there, so nothing on the page moves any more because something else arrives. */
  const complete = board.data !== undefined && (noStreams || streamData.data !== undefined || streamData.error !== null)

  const root = useRef<HTMLDivElement>(null)
  const glide = useGlide(root)
  const moves = useMoves({ board, api: at, before: glide.note })
  const { posts } = moves

  /* ---- What the filters show ---- */

  // The server looks through everything, also through weeks that are not loaded, and says how many there are of each status.
  const search = useApi<Answer>(filtered ? at(`/posts?${queryOf({ limit: '200', order: 'near', board: filters.status, account: filters.account, campaign: filters.campaign, q: filters.q.trim() })}`) : null, { keep: true })
  const answer = search.kept ? undefined : search.data
  /** Nobody could say what this filter finds. The numbers from before it would look like an answer, so there are none. */
  const lost = filtered && !answer && search.error !== null
  const ids = useMemo(() => answer?.ids && new Set(answer.ids), [answer])
  const shown = useMemo(() => posts.filter((post) => matches(post, filters, ids)), [posts, filters, ids])
  const found = useMemo(() => {
    if (!filtered) return []
    const near = new Set(posts.map((post) => post.id))
    return [...shown, ...(search.data?.items ?? []).filter((post) => !near.has(post.id) && matches(post, filters, ids))].sort(inOrder)
  }, [filtered, posts, shown, search.data, filters, ids])
  // With a filter also the days of weeks that are not loaded, for the pictures in the week strip of a phone.
  const days = useMemo(() => byDay(filtered ? found : shown), [filtered, found, shown])

  // The numbers stay as they are until the new ones are there.
  const numbers = useRef<Counts>(undefined)
  numbers.current = (filtered ? answer : board.data)?.counts ?? numbers.current ?? board.data?.counts
  const counts = lost ? null : (numbers.current ?? NOTHING)
  /** How many the filter finds. The list itself ends at 200. Nothing while nobody knows yet. */
  const total = lost ? null : answer ? (filters.status ? answer.counts[filters.status] : BOARD.reduce((sum, id) => sum + answer.counts[id], 0)) : found.length || null
  const campaigns = useMemo(() => {
    const out = new Map<string, NonNullable<PostCard['campaign']>>()
    for (const { campaign } of board.data?.groups ?? []) if (campaign) out.set(campaign.id, campaign)
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [board.data])

  const inFilter = useMemo(() => posts.filter((post) => matches(post, { ...filters, status: '' }, ids)), [posts, filters, ids])
  const todo = useMemo(() => queue(inFilter), [inFilter])
  /** A writer changes what came back before anything else. Whoever approves starts with what waits for a review. */
  const back = useMemo(() => (writer && !approver ? queue(inFilter, 'sent_back') : []), [inFilter, writer, approver])
  const work = back.length ? back : todo
  const open_ = useMemo(() => unscheduled(approver ? inFilter : [], accountList, now), [inFilter, accountList, approver, now])

  /* ---- Opening ---- */

  const [from, setFrom] = useState(memory.from)
  /** The review goes on with the filter of the calendar, so that both show the same posts and the same numbers. */
  const address = useCallback(
    (post: PostCard, status: string) => go(`/review/${post.id}?${queryOf({ from: 'calendar', board: status, account: filters.account, campaign: filters.campaign, q: filters.q.trim() })}`),
    [go, filters],
  )
  const link = useCallback((post: PostCard) => address(post, filters.status === post.board ? post.board : ''), [address, filters])
  const open = useCallback(
    (post: PostCard, event?: MouseEvent, to = link(post)) => {
      if (event && (event.metaKey || event.ctrlKey || event.shiftKey)) return
      Object.assign(keep.current, { query: location.search, from: post.id, back: true })
      // The picture grows into the review screen, when it is on the page.
      const box = root.current?.querySelector(`[data-post="${post.id}"] .thumb`)?.getBoundingClientRect()
      const near = !!box && box.bottom > 0 && box.top < innerHeight
      flushSync(() => {
        setMenu(null)
        setMore(null)
        setFrom(near ? post.id : '')
      })
      navigate(to, { smooth: near })
    },
    [link],
  )
  /** One after the other through everything that waits for this person. */
  const start = () => void (work.length && open(work[0], undefined, address(work[0], work[0].board)))
  useEffect(() => {
    // The review screen loads ahead of time, so that the picture has somewhere to go.
    const wait = setTimeout(() => void import('../review/page.tsx').catch(() => {}), 1200)
    return () => clearTimeout(wait)
  }, [])

  /* ---- Moving ---- */

  /** The time of day that each post had before it made room for another one. */
  const own = useRef(new Map<string, string>())
  const plan: Aim = {
    posts,
    now,
    approver,
    slots: (id) => accounts.find((account) => account.id === id)?.slots ?? [],
    own: (id) => own.current.get(id),
  }
  const latest = useRef(plan)
  latest.current = plan
  const [moving, setMoving] = useState<PostCard | null>(null)
  const [menu, setMenu] = useState<{ post: PostCard; at: HTMLElement | { x: number; y: number } } | null>(null)
  const [more, setMore] = useState<{ day: Day | ''; anchor: HTMLElement | null } | null>(null)
  const [compose, setCompose] = useState<Omit<ComposerProps, 'close'> | null>(null)
  const scroller = useRef<() => HTMLElement | null>(() => null)
  /** The post that gets the focus after the next drawing: the one that was open last, and one that the keyboard just moved. */
  const refocus = useRef(memory.from)

  const act = (post: PostCard, goal: Goal, note?: string) => {
    if (goal.kind === 'move' && goal.at !== null && post.scheduledAt !== null && !own.current.has(post.id)) own.current.set(post.id, clockOf(post.scheduledAt))
    moves.act(post, goal, note)
  }
  const carry = useCarry({
    find: moves.find,
    aim: (post, day, upon) => aim(post, day, upon, latest.current),
    drop: (post, box, goal) => {
      setMore(null)
      if (box) glide.put(post.id, box)
      if (!goal) {
        if (isSettled(post)) toast(t(whyFixed(post)!), { tone: 'info' })
        return
      }
      act(post, goal)
    },
    scroller: () => scroller.current(),
    lifted: () => (out(), setTip(null), setMenu(null)),
  })
  useEffect(() => {
    if (!carry.held) glide.glide()
    if (!refocus.current) return
    const post = moves.find(refocus.current)
    const find = (selector: string) => root.current?.querySelector<HTMLElement>(selector)
    const day = stepped.current || (post ? dayOfPost(post) : '')
    // On a full day the post is behind the button that opens the whole day.
    const target = find(`[data-post="${refocus.current}"] .pl-open`) ?? find(`[data-day="${day}"] .pl-rest`) ?? find(`[data-day="${day}"] .pl-plus`)
    refocus.current = ''
    target?.focus({ preventScroll: true })
    if (stepped.current) target?.scrollIntoView({ block: 'nearest' })
  })
  const stepped = useRef<Day>('')

  /** Shift and an arrow key move the post that has the focus. */
  const keys = (event: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
    const id = (event.target as Element).closest<HTMLElement>('[data-post]')?.dataset.post
    const post = id && moves.find(id)
    if (!by || !post || !event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || !writer) return
    event.preventDefault()
    const day = stepDay(post, by, now)
    const goal = aim(post, day, '', latest.current)
    if (goal.kind === 'move') {
      refocus.current = post.id
      stepped.current = day
      reach(weekStart(day))
    }
    act(post, goal)
  }
  useEffect(() => {
    const undo = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return
      if ((event.target as Element | null)?.closest?.('input, textarea, [contenteditable]') || layerOpen()) return
      if (moves.undo()) return event.preventDefault()
      const other = lastUndo()
      if (other) (event.preventDefault(), other.run())
    }
    document.addEventListener('keydown', undo)
    return () => document.removeEventListener('keydown', undo)
  }, [moves.undo])

  /* ---- A closer look at a small post ---- */

  const [tip, setTip] = useState<{ post: PostCard; box: DOMRect } | null>(null)
  const rest = useRef(0)
  const over = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse' || event.buttons || carry.held) return
    const el = (event.target as Element).closest<HTMLElement>('.pl-post.is-cell')
    if (el && tip?.post.id === el.dataset.post) return
    clearTimeout(rest.current)
    const post = el && !(event.target as Element).closest('.pl-more') && moves.find(el.dataset.post!)
    if (!post) return void (tip && setTip(null))
    rest.current = window.setTimeout(() => el.isConnected && !layerOpen() && setTip({ post, box: el.getBoundingClientRect() }), tip ? 60 : 480)
  }
  const out = () => {
    clearTimeout(rest.current)
    if (tip) setTip(null)
  }
  useEffect(() => () => clearTimeout(rest.current), [])

  /* ---- The menu of a post ---- */

  const remove = async (post: PostCard) => {
    try {
      await send('DELETE', at(`/posts/${post.id}?version=${post.version}`))
      const again = () => ['/board', '/posts', '/counts'].forEach((part) => refresh(at(part)))
      again()
      toast(t('Deleted'), {
        note: post.title,
        icon: 'trash',
        action: { label: t('Undo'), run: () => void send('POST', at(`/posts/${post.id}/restore`)).then(again, toastError) },
      })
    } catch (error) {
      toastError(error as Error)
      refresh(at('/board'))
    }
  }
  const onMenu = useCallback((post: PostCard, spot: HTMLElement | { x: number; y: number }) => {
    clearTimeout(rest.current)
    setTip(null)
    setMenu({ post, at: spot })
  }, [])
  const closeMenu = useCallback(() => setMenu(null), [])
  const closeMore = useCallback(() => setMore(null), [])

  const menuFor = (post: PostCard) => {
    const free = writer && !isSettled(post)
    const suggests = stands(post) && !approver
    return (
      <Menu
        label={post.title}
        anchor={menu!.at}
        close={closeMenu}
        items={[
          { label: post.board === 'review' && approver ? t('Review it') : t('Open it'), icon: 'eye', onClick: () => open(post) },
          free && { label: t('Change the content'), icon: 'edit', note: stands(post) ? t('It needs a new approval afterwards.') : undefined, onClick: () => setCompose({ postId: post.id }) },
          free && { label: suggests ? t('Suggest another time') : t('Change date and time'), icon: 'clock', onClick: () => setMoving(post) },
          free && !suggests && post.scheduledAt !== null && { label: t('Take off the date'), icon: 'minus', onClick: () => act(post, { kind: 'move', at: null }) },
          !!post.liveUrl && { label: t('See it on {platform}', { platform: PLATFORMS[post.platform].name }), icon: 'open', href: post.liveUrl },
          free && !suggests && 'line',
          free && !suggests && { label: t('Delete'), icon: 'trash', danger: true, onClick: () => void remove(post) },
        ]}
      />
    )
  }

  const onNew = useCallback((day?: Day) => setCompose(day ? { day } : {}), [])
  /** Photos and videos from the computer make a new post on the day where they are dropped. Beside the days, and on one that has passed, it gets no day. */
  const bringing = useDropAnywhere(
    writer,
    (files, day) => setCompose({ files, ...(day && { day }) }),
    (under) => {
      const day = under.closest<HTMLElement>('[data-day]')?.dataset.day ?? ''
      return day >= today ? day : ''
    },
  )
  // “Plan a post” on the overview leads here with the empty day.
  const asked = query.get('new')
  useEffect(() => {
    if (asked === null) return
    change({ new: null })
    if (writer) onNew(isDay(asked) ? asked : undefined)
  }, [asked])
  const saved = () => {
    setCompose(null)
    for (const part of ['/board', '/posts', '/counts']) refresh(at(part))
  }

  const tools: PostTools = {
    now,
    link,
    open,
    menu: onMenu,
    others: ({ platform, handle }) => accounts.filter((one) => one.platform === platform && one.handle !== handle).map((one) => one.handle),
    waits: moves.waits,
    held: carry.held?.post.id ?? '',
    traded: carry.held?.goal?.kind === 'trade' ? carry.held.goal.other.id : '',
    from,
  }
  const streamLink = useCallback((stream: Stream) => go(`/live/${stream.id}`), [go])
  const dayTools: DayTools = { ...tools, hover: carry.held, bringing, canCreate: writer, streams, streamLink, onNew, onMore: (day, anchor) => setMore({ day, anchor }) }

  const press = (event: React.PointerEvent) => (out(), void (writer && carry.press(event)))
  const layers: ReactNode = (
    <>
      <Ghost held={carry.held} ghost={carry.ghost} />
      {more && (
        // The panel lies outside of the page, and a post can be carried out of it all the same.
        <div className="pl-within" onPointerDown={press} onKeyDown={keys}>
          <DayPanel day={more.day} anchor={more.anchor} posts={days.get(more.day) ?? []} streams={filtered ? [] : (streams.get(more.day as Day) ?? [])} streamLink={streamLink} tools={tools} canCreate={writer} onNew={onNew} close={closeMore} />
        </div>
      )}
      {menu && menuFor(moves.find(menu.post.id) ?? menu.post)}
      {moving && <MoveDialog post={moves.find(moving.id) ?? moving} plan={plan} act={act} close={() => setMoving(null)} />}
      {compose && <Composer {...compose} close={() => setCompose(null)} onSaved={saved} />}
      {bringing !== null && (
        <div className="pl-bring">
          <Icon name="upload" />
          {bringing ? t('Drop to start a new post on {day}', { day: fullDay(bringing, today) }) : t('Drop to start a new post')}
        </div>
      )}
    </>
  )

  return {
    brand, now, today, writer, approver, query, change,
    filters, setFilters, filtered, clear: () => setFilters(NONE), found, total, search, lost,
    board, accounts, campaigns, posts, shown, days, counts, todo, back, work, unscheduled: open_, inFilter, streams: filtered ? NO_STREAMS : streams, complete,
    window: window_, reach, keep: keep.current, memory,
    tools, dayTools: filtered ? { ...dayTools, streams: NO_STREAMS } : dayTools, held: carry.held, layers, tip,
    setMore, onNew, start, scroller, root,
    /** Everything that the root of the page listens to. */
    listen: { onPointerDown: press, onPointerOver: over, onPointerLeave: out, onKeyDown: keys },
  }
}
const NO_STREAMS = new Map<Day, Stream[]>()
export type Calendar = ReturnType<typeof useCalendar>
