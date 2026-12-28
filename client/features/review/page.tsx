import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { PlaceProps } from '../../app/app.tsx'
import { api, refresh, send, useAction, useApi, type ApiError } from '../../app/api.ts'
import { t, tn } from '../../app/i18n.ts'
import { useRead } from '../../app/read.ts'
import { navigate, useQuery } from '../../app/router.tsx'
import { useAt, useBrand, useCan, useMe } from '../../app/session.tsx'
import { ThemeButton, usePulse } from '../../app/shell.tsx'
import { Button, Segmented, copyText, cx } from '../../ui/controls.tsx'
import { Bone, Empty, Worm } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { useDropAnywhere } from '../../ui/drop.ts'
import { DropHint, fileUrl } from '../../ui/media.tsx'
import { Confirm, MoreMenu, layerOpen, usePhone, type MenuItem } from '../../ui/overlay.tsx'
import { clearToasts, lastUndo, toast, toastError } from '../../ui/toast.tsx'
import { STATUS } from '../../ui/status.ts'
import { BOARD, stands, type BoardStatus, type PostContent, type PostFull } from '../../../shared/posts.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'
import { NEEDS_PERSON, needsEdit } from '../../../shared/publish.ts'
import { inParts } from '../../../shared/text.ts'
import type { Account } from '../../../shared/types.ts'
import { Composer } from '../composer/composer.tsx'
import { noteWords } from '../connections/words.ts'
import { calm } from '../previews/parts.tsx'
import { PostPreview, isFull, slidesIn, togglePlay, useTheme } from '../previews/preview.tsx'
import { Decide, NoteForm, Scope, Strip, carryDraft, forgetDraft, left, type Asking, type Decision, type Which } from './bar.tsx'
import { carryKept } from '../composer/keep.ts'
import { CopyDialog, DateDialog, KeysDialog } from './dialogs.tsx'
import { Details, Since, State } from './details.tsx'
import { canSchedule, type Step } from './publishing.tsx'
import { nextToReview, undoable, unscheduled, wayBack, type Unscheduled } from './order.ts'
import { ScheduleAll } from './schedule.tsx'
import { useQueue } from './queue.ts'
import { away, momentIn, momentOn, momentWords, networkName } from './words.ts'
import './review.css'

type Device = 'phone' | 'computer'
const DEVICE = 'zfm-review-device'
const keptDevice = (): Device => {
  try {
    return localStorage.getItem(DEVICE) === 'computer' ? 'computer' : 'phone'
  } catch {
    return 'phone'
  }
}

type Shown = Pick<PostContent, 'accountId' | 'format' | 'title' | 'caption' | 'firstComment' | 'link' | 'media' | 'options'>
/** Everything that people will see, and when. When this differs, a reader has not seen the post as it is now. */
const print = (post: PostFull) => JSON.stringify([post.accountId, post.format, post.title, post.caption, post.firstComment, post.link, post.options, post.media.map((one) => [one.assetId, one.alt]), post.scheduledAt])

const STAMPS: Partial<Record<Decision, string>> = { approve: 'Approved', 'send-back': 'Sent back', hold: 'On hold' }
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

export default function Place({ rest }: PlaceProps) {
  const id = rest[0]
  const at = useAt()
  const brand = useBrand()
  const me = useMe()
  const allowed = useCan()
  const phone = usePhone()
  const [query] = useQuery()
  usePulse(brand.id)
  const can = { create: allowed('create'), approve: allowed('approve') }
  const filter = { board: BOARD.find((one) => one === query.get('board')) ?? ('' as const), campaign: query.get('campaign') ?? '', account: query.get('account') ?? '', q: query.get('q') ?? '' }
  const back = wayBack(brand.id, query.get('from'))

  const loaded = useApi<PostFull>(id ? at(`/posts/${id}`) : null)
  const gone = loaded.error?.status === 404
  const post = gone ? undefined : loaded.data
  const deleted = gone && loaded.error?.code === 'deleted'
  /** The post that took the place of this one, while its reader may be in the middle of a note or a change. */
  const next = deleted && loaded.error?.vars.next ? String(loaded.error.vars.next) : ''
  const [carried, setCarried] = useState('')
  useEffect(() => {
    if (!next) return
    const [note, change] = [carryDraft(id!, next), carryKept(me.id, brand.id, id!, next)]
    if (note || change) setCarried(next)
  }, [next])
  const queue = useQueue({ id: gone ? undefined : id, current: post, filter })
  const { items } = queue
  const place = items.findIndex((one) => one.id === id)
  const waiting = items.filter((one) => one.board === 'review')
  const accounts = useApi<Account[]>(at('/accounts')).data
  const account = accounts?.find((one) => one.id === post?.accountId)
  // A filter of the calendar goes on here. The page says so, because fewer posts are left to review than the navigation shows.
  const narrow = !!(filter.account || filter.campaign || filter.q)
  const chosen = items.find((one) => one.accountId === filter.account)
  const several = !!chosen && (accounts ?? []).filter((one) => one.platform === chosen.platform).length > 1
  const filteredBy = [
    several ? chosen.handle : PLATFORMS[chosen?.platform ?? (filter.account as Platform)]?.name,
    items.find((one) => one.campaign && [one.campaign.id, one.campaign.code].includes(filter.campaign))?.campaign!.name,
    filter.q && `“${filter.q}”`,
  ].filter(Boolean)
  const all = useApi<{ review: number }>(!id && narrow ? at('/counts') : null)
  const team = useApi<{ id: string; name: string; role: string; owner: boolean }[]>(can.approve ? null : at('/team')).data
  const approvers = (team ?? []).filter((one) => ['approver', 'manager'].includes(one.role) && one.id !== me.id).map((one) => one.name.split(' ')[0])

  // The neighbours load ahead, so that going on is instant.
  const after = items[place + 1]
  const before = items[place - 1]
  const ahead = useApi<PostFull>(post && after ? at(`/posts/${after.id}`) : null).data
  useApi<PostFull>(post && before ? at(`/posts/${before.id}`) : null)
  const nextPicture = ahead?.media[0]?.kind === 'image' ? ahead.media[0].assetId : null
  useEffect(() => {
    if (nextPicture) new Image().src = fileUrl(brand.id, nextPicture)
  }, [nextPicture, brand.id])

  const { before: replaced, theirs, seen } = useRead(post, print, ({ events: [last] }) => last?.by.type === 'user' && last.by.id === me.id)

  /* ---- On the screen ---- */

  const [device, setDevice] = useState<Device>(keptDevice)
  const [look, setLook] = useState<'light' | 'dark' | null>(null)
  const [guides, setGuides] = useState(false)
  const [slide, setSlide] = useState(0)
  const [looking, setLooking] = useState<number | 'before' | null>(null)
  const [asking, setAsking] = useState<Asking>(null)
  const [dialog, setDialog] = useState<'edit' | 'date' | 'copy' | 'delete' | 'keys' | null>(null)
  const [brought, setBrought] = useState<File[]>([])
  const edit = (files: File[] = []) => {
    setBrought(files)
    setDialog('edit')
  }
  // Files that fall on the post open its form, and it takes them, or says why this post cannot change.
  const holding = useDropAnywhere(!!post, (files) => edit(files)) !== null
  const [pulled, setPulled] = useState(false)
  const [stamp, setStamp] = useState<{ kind: Decision; n: number } | null>(null)
  const [doing, setDoing] = useState('')
  const theme = useTheme()
  const stage = useRef<HTMLDivElement>(null)
  const side = useRef<HTMLDivElement>(null)
  const quiet = useRef(0)
  /** Counts decisions, so that what follows one stops as soon as another one starts. */
  const round = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const chooseDevice = (next: Device) => {
    setDevice(next)
    try {
      localStorage.setItem(DEVICE, next)
    } catch {}
  }

  const oldOne = useApi<{ revision: number; content: Shown }>(id && typeof looking === 'number' ? at(`/posts/${id}/revisions/${looking}`) : null)
  const past: Shown | null = looking === null || !post ? null : looking === 'before' ? (replaced ?? post.before) : (oldOne.data?.content ?? null)
  const shown = past ?? post
  const platform = (past && accounts?.find((one) => one.id === past.accountId)?.platform) || post?.platform
  const slides = shown && platform ? slidesIn(platform, shown) : 1
  const slideNow = slide < 0 ? slides - 1 : Math.min(slide, slides - 1)

  /* ---- Going somewhere ---- */

  const address = (next: string | null, changes: Record<string, string | null> = {}) => {
    const params = new URLSearchParams(location.search)
    for (const [key, value] of Object.entries(changes)) value ? params.set(key, value) : params.delete(key)
    const text = params.toString().replaceAll('%2F', '/')
    return `/${brand.id}/review${next ? '/' + next : ''}${text ? '?' + text : ''}`
  }
  const reset = (from: number) => {
    setSlide(from)
    setLooking(null)
    setAsking(null)
    side.current?.scrollTo(0, 0)
  }
  /** Going from post to post replaces the address, so that Back always leads to where the person came from. */
  const open = (next: string, from = 0) => {
    if (next === id) return
    reset(from)
    navigate(address(next), { replace: true })
  }
  const close = () => navigate(back, { replace: true, smooth: true })
  const step = (by: 1 | -1, arrow = false) => {
    const next = items[place + by]
    if (next && place >= 0) open(next.id, arrow && by < 0 ? -1 : 0)
  }
  const turn = (by: 1 | -1) => {
    const goal = slideNow + by
    if (goal >= 0 && goal < slides) setSlide(goal)
    else step(by, true)
  }

  /* ---- Deciding ---- */

  const [tally, setTally] = useState<Record<string, Decision>>({})
  const [act] = useAction(
    async (name: string, work: () => Promise<void>) => {
      setDoing(name)
      try {
        await work()
      } finally {
        setDoing('')
        setStamp(null)
      }
    },
    (error) => failed(error),
  )
  const failed = (error: ApiError) => {
    // Somebody was faster. The page brings the new state, and says what changed when that matters.
    if (error.status === 409 || error.status === 404) {
      toast(error.message, { tone: 'info' })
      void loaded.reload()
      void queue.reload()
    } else toastError(error)
  }
  /** Puts the answer of the server on the screen and marks everything that shows this post as old. */
  const settle = (saved: PostFull, decided?: boolean) => {
    if (saved.id === id) loaded.set(saved)
    queue.put(saved, decided)
    // The copies on other accounts show the state of this one, and the next of them may be loaded already.
    for (const part of ['/board', '/counts', '/overview', '/posts?', '/campaigns', ...saved.siblings.map((one) => `/posts/${one.id}`)]) refresh(at(part))
  }

  const [takeBack] = useAction(async (work: () => Promise<void>) => work(), (error) => failed(error))
  const undo = (which: string, version: number) => {
    round.current++
    void takeBack(async () => {
      const path = at(`/posts/${which}`)
      const take = (n: number) => send<PostFull>('POST', `${path}/undo`, { version: n })
      let saved: PostFull
      try {
        saved = await take(version)
      } catch (error) {
        // Sending may have moved on by itself in the meantime. The server still checks that nobody else did anything.
        if ((error as ApiError).code !== 'stale') throw error
        saved = await take((await api<PostFull>(path)).version)
      }
      refresh(path)
      settle(saved, false)
      setTally(({ [which]: _, ...others }) => others)
      clearToasts()
      toast(t('Took the decision back'), { tone: 'info', icon: 'undo', note: saved.title })
      if (alive.current) reset(0), navigate(address(which), { replace: true })
    })
  }

  const ROUTES: Record<Decision, string> = { approve: 'approve', 'send-back': 'send-back', hold: 'hold', release: 'release', submit: 'submit' }
  const decide = (kind: Decision, note = '') => {
    if (!post || doing || looking !== null || Date.now() < quiet.current) return
    if (replaced) {
      setAsking(null)
      return void toast(t('This post changed in the meantime. Look at the new version first.'), { tone: 'info' })
    }
    const first = post.status === 'review'
    const turnNow = ++round.current
    void act(kind, async () => {
      const body = kind === 'approve' ? { version: post.version, revision: post.revision } : { version: post.version, ...(note || kind === 'send-back' ? { note } : {}) }
      const saved = await send<PostFull>('POST', at(`/posts/${post.id}/${ROUTES[kind]}`), body)
      forgetDraft(post.id)
      settle(saved, true)
      setAsking(null)
      setPulled(false)
      // One message at a time. The decision itself can also be taken back in the bar of the post.
      clearToasts()
      if (kind === 'release' || kind === 'submit') return void toast(kind === 'submit' ? t('Sent for review') : saved.status === 'approved' ? t('Off hold, and approved as before') : t('Off hold'), kind === 'submit' ? {} : { note: saved.delivery === 'none' ? undefined : t('It goes out by itself {when}.', { when: momentOn(saved.scheduledAt) }), action: { label: t('Undo'), run: () => undo(post.id, saved.version) } })
      setTally((old) => ({ ...old, [post.id]: kind }))
      toast(t(STAMPS[kind]!), {
        note: kind === 'approve' ? (saved.delivery === 'none' ? t('Not published yet: {title}', { title: post.title }) : t('It goes out by itself {when}.', { when: momentOn(saved.scheduledAt) })) : post.title,
        action: { label: t('Undo'), run: () => undo(post.id, saved.version) },
      })
      setDoing('done')
      setStamp({ kind, n: Date.now() })
      await wait(calm() ? 450 : 820)
      // Whoever pressed Undo or went somewhere else in the meantime stays there.
      if (!first || !alive.current || round.current !== turnNow || !location.pathname.endsWith(post.id)) return
      const next = nextToReview(
        items.map((one) => (one.id === post.id ? saved : one)),
        post.id,
      )
      // A second press that was meant for this post never reaches the next one.
      quiet.current = Date.now() + 450
      reset(0)
      navigate(next ? address(next.id) : address(null, { board: 'review' }), { replace: true })
    })
  }
  /** The questions stand where the button was. The second half of a double press answers none of them, in either direction. */
  const ask = (next: Asking) => {
    if (Date.now() < quiet.current) return
    if ([asking, next].some((one) => one === 'sure' || one === 'same')) quiet.current = Date.now() + 450
    setAsking(next)
  }
  const release = () => (post?.status === 'hold' ? decide('release') : setAsking('hold'))

  const publish = (name: Step, body: object = {}) =>
    post &&
    void act(name, async () => {
      const saved = await send<PostFull>('POST', at(`/posts/${post.id}/${name}`), { version: post.version, ...body })
      settle(saved)
      if (name === 'unmark') toast(t('It does not count as live any more'))
      else if (name === 'mark-posted' && post.delivery === 'live') toast(t('Saved'))
      else if (name !== 'saw-words' && saved.delivery === 'live') toast(t('It is live'))
      else if (name === 'take-back' || name === 'let-go') toast(t('Taken back. It stays approved.'))
    })
  const answer = (accept: boolean) =>
    post &&
    void act(accept ? 'proposal-yes' : 'proposal-no', async () => {
      const saved = await send<PostFull>('POST', at(`/posts/${post.id}/proposal`), { version: post.version, accept })
      settle(saved)
      toast(accept ? t('Moved to {when}', { when: momentIn(saved.scheduledAt) }) : t('It keeps its time'))
    })
  const bringBack = async (id: string) => {
    const saved = await send<PostFull>('POST', at(`/posts/${id}/restore`))
    refresh(at('/'))
    if (alive.current) queue.put(saved, true), navigate(address(saved.id), { replace: true })
    toast(t('Restored'), { note: saved.title })
  }
  const remove = () =>
    post &&
    void act('delete', async () => {
      await send('DELETE', `${at(`/posts/${post.id}`)}?version=${post.version}`)
      const next = after ?? before
      queue.drop(post.id)
      for (const part of ['/board', '/counts', '/posts?']) refresh(at(part))
      setDialog(null)
      toast(t('Deleted'), {
        note: post.title,
        icon: 'trash',
        action: {
          label: t('Undo'),
          run: () => void bringBack(post.id).catch(toastError),
        },
      })
      if (next) open(next.id)
      else close()
    })

  // On its way to Buffer: look again every few seconds until there is an answer.
  const moving = !!post && ['waiting', 'sending', 'unsure'].includes(post.delivery)
  useEffect(() => {
    if (!moving) return
    const timer = setInterval(() => !document.hidden && void loaded.reload(), 4000)
    return () => clearInterval(timer)
  }, [moving, id])

  // Somebody else moved the post while it was open.
  const time = useRef<{ id: string; at: number | null } | null>(null)
  useEffect(() => {
    if (!post) return
    const old = time.current
    time.current = { id: post.id, at: post.scheduledAt }
    const by = post.events[0]
    if (old?.id === post.id && old.at !== post.scheduledAt && by?.kind === 'moved' && by.by.id !== me.id) toast(t('{name} moved this post to {when}.', { name: by.by.name, when: momentIn(post.scheduledAt) }), { tone: 'info', icon: 'calendar' })
  }, [post?.id, post?.scheduledAt])

  /* ---- Without an address: the first post that waits, or the end of the work ---- */

  const [checked, setChecked] = useState(false)
  const [finished, setFinished] = useState(false)
  const first = waiting[0]?.id
  useEffect(() => {
    setChecked(false)
    setFinished(false)
    if (id) return
    let stop = false
    // Only a new answer of the server can say that nothing is left.
    void queue.reload().then(() => !stop && setChecked(true))
    return () => void (stop = true)
  }, [id, filter.account, filter.campaign, filter.q])
  useEffect(() => {
    if (id || !checked || finished || queue.error) return
    if (first) navigate(address(first, { board: filter.board || 'review' }), { replace: true })
    else setFinished(true)
  }, [id, first, checked, finished, queue.error])

  useLayoutEffect(() => {
    document.title = `${post?.title ?? t('Review')} · ${brand.name}`
  }, [post?.title, brand.name])

  /* ---- Keys ---- */

  const keys = useRef<(event: KeyboardEvent) => void>(() => {})
  keys.current = (event) => {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || layerOpen() || target.closest('input,textarea,select,[contenteditable]')) return
    const key = event.key.toLowerCase()
    if ((event.metaKey || event.ctrlKey) && key === 'z' && !event.shiftKey) {
      const last = lastUndo()
      if (!last && !(post && can.approve && undoable(post, me.id))) return
      event.preventDefault()
      if (event.repeat) return
      clearToasts()
      return last ? last.run() : undo(post!.id, post!.version)
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const does = (work: () => void) => {
      event.preventDefault()
      // A key that is held down approves one post, not a row of them.
      if (!event.repeat) work()
    }
    if (key === 'arrowright' || key === 'arrowleft') {
      event.preventDefault()
      if (!doing) turn(key === 'arrowright' ? 1 : -1)
    } else if (key === 'escape') does(() => (asking ? setAsking(null) : pulled ? setPulled(false) : looking !== null ? setLooking(null) : close()))
    else if (key === '?') does(() => setDialog('keys'))
    else if (key === ' ') {
      if (target.closest('button,a,[role=slider]') && target.matches(':focus-visible')) return
      if (togglePlay(stage.current)) event.preventDefault()
    } else if (!post || post.delivery === 'live' || Date.now() < quiet.current) return
    else if (key === 'e' && can.create) does(() => edit())
    else if (looking !== null && ['a', 's', 'h'].includes(key)) does(() => toast(t('This is an older version. Go back to the current one first.'), { tone: 'info' }))
    else if (!can.approve || (post.status === 'draft' && ['a', 's', 'h'].includes(key))) return
    else if (replaced && ['a', 's', 'h'].includes(key)) does(seen)
    else if (key === 'a' && post.status !== 'approved') {
      if (!post.issues.some((one) => one.level === 'block')) does(() => (asking === 'sure' ? decide('approve') : post.status === 'hold' ? ask('sure') : decide('approve')))
    } else if (key === 's') does(() => setAsking('send-back'))
    else if (key === 'h') does(release)
  }
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])

  /* ---- The room for the preview ---- */

  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const box = stage.current
    if (!box) return
    const measure = () => {
      const style = getComputedStyle(box)
      const line = box.querySelector<HTMLElement>('.rv-only')
      setRoom(box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - (line ? line.offsetHeight + 10 : 0))
    }
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(box)
    return () => watcher.disconnect()
  }, [phone, !post, finished])

  const go = useCallback((where: string) => {
    setPulled(true)
    setTimeout(() => {
      const el = document.getElementById(where)
      el?.scrollIntoView({ behavior: calm() ? 'instant' : 'smooth', block: 'start' })
      el?.focus({ preventScroll: true })
    }, 60)
  }, [])

  /* ---- Drawing ---- */

  const mineToUndo = post && can.approve && doing !== 'done' ? undoable(post, me.id) : null
  /** What an approver decided is not for a writer to move or delete. They suggest a time instead. */
  const guarded = !!post && stands(post) && !can.approve
  const lookNow = look ?? theme
  const settled = post?.delivery === 'live'
  const full = !!platform && !!shown && isFull(platform, shown.format)
  const menu: (MenuItem | false | null | undefined)[] = post
    ? [
        can.create && !settled && { label: t('Edit'), icon: 'edit', onClick: () => edit() },
        can.create && !settled && { label: guarded ? t('Suggest a different time') : t('Change the date'), icon: 'calendar', onClick: () => setDialog('date') },
        can.create && { label: t('Copy to other accounts'), icon: 'copy', onClick: () => setDialog('copy') },
        { label: t('History'), icon: 'history', onClick: () => go('rv-history') },
        !!post.caption.trim() && {
          label: t('Copy the caption'),
          icon: 'text',
          onClick: () => void copyText(post.caption).then(() => toast(t('Caption copied'))),
        },
        !!post.liveUrl && { label: t('Open on {network}', { network: networkName(post.platform) }), icon: 'open', href: post.liveUrl },
        'line',
        phone && { label: device === 'phone' ? t('Show it as on a computer') : t('Show it as on a phone'), icon: device === 'phone' ? 'computer' : 'phone', onClick: () => chooseDevice(device === 'phone' ? 'computer' : 'phone') },
        full && { label: guides ? t('Hide the safe area') : t('Show the safe area'), icon: 'grid', onClick: () => setGuides(!guides) },
        !full && { label: lookNow === 'dark' ? t('Show the post in light mode') : t('Show the post in dark mode'), icon: lookNow === 'dark' ? 'sun' : 'moon', onClick: () => setLook(lookNow === 'dark' ? 'light' : 'dark') },
        !phone && { label: t('Shortcuts'), icon: 'info', onClick: () => setDialog('keys') },
        can.create && !settled && !guarded && 'line',
        can.create && !settled && !guarded && { label: t('Delete'), icon: 'trash', danger: true, onClick: () => setDialog('delete') },
      ]
    : []
  const scope = filter.board || 'all'
  const setScope = (value: Which) => navigate(address(value === 'review' && post?.board !== 'review' ? null : (id ?? null), { board: value === 'all' ? null : value }), { replace: true })
  // A list of another status says nothing about what is left to review.
  const remaining = scope === 'all' || scope === 'review' ? waiting.length : undefined
  const outside = Math.max(0, (all.data?.review ?? 0) - waiting.length)
  const position = place >= 0 && queue.ready ? t('{n} of {count}', { n: place + 1, count: items.length }) : ''
  const shows = [me.brands.length > 1 && brand.name, queue.ready && (remaining === undefined ? t(STATUS[scope as BoardStatus].label) : left(remaining)), ...filteredBy]
  const about = shows.filter(Boolean).join(' · ')

  const preview = post && shown && platform && room > 0 && (
    <div className="rv-shown" style={{ viewTransitionName: 'post-media' }}>
      <PostPreview
        key={post.id + (looking ?? '')}
        brand={brand.id}
        platform={platform}
        handle={past ? (accounts?.find((one) => one.id === past.accountId)?.handle ?? post.handle) : post.handle}
        accountName={account?.name}
        content={shown}
        device={device}
        slide={slideNow}
        onSlide={setSlide}
        when={post.liveAt ?? post.scheduledAt}
        maxHeight={phone && !full ? undefined : room}
        look={look ?? undefined}
        guides={guides && full}
      />
      {stamp && (
        <div key={stamp.n} className={cx('rv-stamp', `is-${stamp.kind}`)} role="status">
          {t(STAMPS[stamp.kind]!)}
        </div>
      )}
    </div>
  )
  const ribbon = past && (
    <div className="rv-ribbon">
      <Icon name="history" />
      <span>{looking === 'before' ? t('Before the change') : t('Version {n}', { n: looking as number })}</span>
      <Button small onClick={() => setLooking(null)}>
        {t('Show the current one')}
      </Button>
    </div>
  )
  const details = post && (
    <Details
      key={post.id}
      post={post}
      account={account}
      replaced={replaced}
      theirs={theirs}
      onSeen={seen}
      looking={looking}
      onLook={(next) => (setLooking(next), phone && setPulled(false))}
      onSlide={(n) => (setSlide(n), phone && setPulled(false))}
      can={can}
      doing={doing}
      onEdit={() => edit()}
      onDate={() => setDialog('date')}
      onProposal={answer}
      onStep={publish}
      onOpen={(next) => (setPulled(false), open(next))}
    />
  )
  const refused = post?.delivery === 'failed'
  const waits = !!post && NEEDS_PERSON.includes(post.deliveryCode)
  const unsent = phone && can.approve && post?.status === 'approved' && (waits || refused || post.delivery === 'none')
  const why = unsent && (waits || refused) ? noteWords(post.deliveryNote, post.deliveryCode, post.platform) : ''
  const onward = !unsent
    ? null
    : {
        say: refused ? <span className="t-red">{why || t('It did not go out')}</span> : waits ? why : t('Approved, not published yet'),
        busy: doing === 'schedule',
        ...(refused && can.create && needsEdit(post.deliveryNote, post.deliveryCode)
          ? { label: t('Edit'), run: () => edit() }
          : canSchedule(post, Date.now())
            ? { label: t('Schedule'), run: () => void publish('schedule') }
            : { label: t('Publishing'), run: () => go('rv-publishing') }),
      }
  const decisions = post && (
    <Decide
      post={post}
      can={can}
      approvers={approvers}
      phone={phone}
      doing={doing}
      unread={!!replaced}
      onSeen={() => (seen(), phone ? go('rv-changes') : document.getElementById('rv-changes')?.scrollIntoView({ block: 'nearest' }))}
      old={looking !== null}
      onNow={() => setLooking(null)}
      asking={asking}
      onAsk={ask}
      onDecide={decide}
      onEdit={() => edit()}
      onward={onward}
      undo={mineToUndo && { event: mineToUndo, run: () => undo(post.id, post.version) }}
    />
  )
  const strip = <Strip items={items} id={id} onOpen={open} />
  const form = post && (asking === 'send-back' || asking === 'hold') && (
    <NoteForm key={asking + post.id} post={post} kind={asking} phone={phone} busy={doing === asking} close={() => setAsking(null)} onSend={(note) => decide(asking, note)} />
  )
  const problem = gone ? (
    <Empty
      icon="trash"
      title={deleted ? loaded.error!.message : t('This post is no longer here.')}
      note={next ? [t('The next try took its place.'), carried === next && t('What you wrote here goes along.')].filter(Boolean).join(' ') : deleted ? (can.create ? t('Restore it, and it is where it was.') : t('Somebody who writes for this brand can restore it.')) : t('Somebody deleted it, or the link belongs to another brand.')}
    >
      <div className="row">
        {!next && <Button onClick={close}>{t('Back')}</Button>}
        {deleted && can.create && <Button kind={next ? 'ghost' : 'main'} icon="undo" busy={doing === 'restore'} onClick={() => void act('restore', () => bringBack(id!))}>{t('Restore this post')}</Button>}
        {next && <Button kind="main" onClick={() => open(next)}>{t('Open it')}</Button>}
        {!deleted && !!waiting.length && <Button kind="main" onClick={() => open(waiting[0].id)}>{t('Go on reviewing')}</Button>}
      </div>
    </Empty>
  ) : loaded.error && !post ? (
    <Empty icon="cloud" title={loaded.error.message}>
      <Button icon="refresh" onClick={() => void loaded.reload()}>{t('Try again')}</Button>
    </Empty>
  ) : null
  const end = !id && (
    finished && (!narrow || all.data || all.error) ? (
      <Finished
        tally={tally}
        open={unscheduled(items.filter((one) => tally[one.id] === 'approve'), accounts, Date.now())}
        onScheduled={(saved) => saved.forEach((one) => queue.put(one, true))}
        more={waiting.length}
        onMore={() => waiting[0] && open(waiting[0].id)}
        outside={outside}
        onOutside={() => navigate(address(null, { board: 'review', account: null, campaign: null, q: null }), { replace: true })}
        onClose={close}
        back={back}
      >
        {!!items.length && strip}
      </Finished>
    ) : queue.error ? (
      <Empty icon="cloud" title={queue.error.message}>
        <Button icon="refresh" onClick={() => void queue.reload()}>{t('Try again')}</Button>
      </Empty>
    ) : (
      <Worm />
    )
  )

  return (
    <div
      className={cx('so-full rv no-dock', !post && 'is-bare')}
      onClickCapture={(event) => {
        // After a click with the mouse, Space and the letters belong to the page again.
        if (event.detail) (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.rv button, .rv a')?.blur()
      }}
    >
      <main className="so-work" id="content">
        <header className="so-top">
          <div className="so-title rv-title">
            <button type="button" className="icb is-bare is-close" onClick={close} aria-label={t('Close')} title={`${t('Close')} (Esc)`}>
              <Icon name="close" />
            </button>
            <div className={phone ? 'rv-unseen' : undefined}>
              <h1>{t('Review')}</h1>
              {about && <p className="clip">{about}</p>}
            </div>
          </div>
          <div className="so-tools">
            {position && (
              <div className="rv-steps">
                <button type="button" className="so-tool is-icon" onClick={() => step(-1)} disabled={place <= 0 || !!doing} aria-label={t('Previous post')} title={t('Previous post')}>
                  <Icon name="back" />
                </button>
                <span>
                  <b aria-live="polite">{position}</b>
                  {/* On phones there is no title beside it. */}
                  {phone && <small aria-hidden="true">{inParts(...shows)}</small>}
                </span>
                <button type="button" className="so-tool is-icon" onClick={() => step(1)} disabled={place >= items.length - 1 || !!doing} aria-label={t('Next post')} title={t('Next post')}>
                  <Icon name="next" />
                </button>
              </div>
            )}
            {!phone && post && (
              <Segmented
                className="rv-device"
                label={t('Phone or computer')}
                value={device}
                onChange={chooseDevice}
                options={[
                  { value: 'phone', label: t('Phone'), icon: 'phone' },
                  { value: 'computer', label: t('Computer'), icon: 'computer' },
                ]}
              />
            )}
            {!phone && <ThemeButton />}
            {post && (
              <span className="rv-more">
                <MoreMenu items={menu} label={t('More')} bare />
              </span>
            )}
          </div>
        </header>

        {end || problem ? (
          <div className="rv-end">{end || problem}</div>
        ) : phone ? (
          <>
            <div className="rv-mid">
              <div className={cx('rv-stage', full && 'is-full')} ref={stage}>
                {ribbon}
                {preview || <Bone height={Math.max(200, room)} width="100%" borderRadius={0} />}
              </div>
              <Pull open={pulled} onOpen={setPulled} head={post ? <Peek post={post} /> : <Bone height={44} />}>
                {strip}
                <div className="rv-side">{details}</div>
              </Pull>
            </div>
            <footer className="rv-bar">{decisions}</footer>
          </>
        ) : (
          <div className="rv-body">
            <div className="rv-stage" ref={stage}>
              {ribbon}
              {preview || <Bone height={Math.max(200, room)} width={390} borderRadius={20} margin="0 auto" />}
              {post && <p className="rv-only">{t('A preview. {network} may show small details differently.', { network: networkName(platform!) })}</p>}
            </div>
            <div className="rv-side" ref={side} data-scroll>
              {details || <Waiting />}
            </div>
            <footer className="rv-bar">
              <div className="rv-films">
                <Scope value={scope} onChange={setScope} open={remaining} />
                {strip}
              </div>
              {decisions}
              {form}
            </footer>
          </div>
        )}
        {phone && form}
      </main>

      {holding && can.create && !settled && <DropHint>{t('Drop to add')}</DropHint>}
      {post && dialog === 'edit' && (
        <Composer
          postId={post.id}
          files={brought}
          close={() => setDialog(null)}
          onSaved={() => {
            setLooking(null)
            void loaded.reload().then(() => {
              for (const part of ['/board', '/counts', '/posts?']) refresh(at(part))
            })
          }}
        />
      )}
      {post && dialog === 'date' && (
        <DateDialog
          post={post}
          slots={account?.slots ?? []}
          suggest={guarded}
          close={() => setDialog(null)}
          onSaved={settle}
          onFailed={() => void loaded.reload()}
        />
      )}
      {post && dialog === 'copy' && <CopyDialog post={post} close={() => setDialog(null)} onOpen={(next) => (alive.current ? navigate(address(next), { replace: true }) : navigate(`/${brand.id}/review/${next}`))} />}
      {dialog === 'keys' && <KeysDialog approver={can.approve} close={() => setDialog(null)} />}
      {post && dialog === 'delete' && (
        <Confirm
          title={t('Delete this post?')}
          note={post.delivery === 'scheduled' ? t('Buffer already has it, so it is taken back there first. You can undo this for a moment.') : t('You can undo this for a moment.')}
          yes={t('Delete')}
          danger
          busy={doing === 'delete'}
          onYes={remove}
          close={() => setDialog(null)}
        />
      )}
    </div>
  )
}

const Waiting = () => (
  <div className="stack">
    <Bone width={120} />
    <Bone height={28} width="80%" />
    <Bone height={150} borderRadius={20} />
    <Bone height={90} borderRadius={20} />
  </div>
)

/** The first lines of the sheet on phones. */
const Peek = ({ post }: { post: PostFull }) => (
  <>
    <span className="rv-line">
      <State board={post.board} />
      <Since post={post} />
      <span className="faint clip">{post.scheduledAt === null && !post.liveAt ? t('No date yet') : `${momentWords(post.liveAt ?? post.scheduledAt)} · ${away((post.liveAt ?? post.scheduledAt)!)}`}</span>
    </span>
    <strong className="clip">{post.title}</strong>
  </>
)

/** A sheet that lies under the preview and comes up with a tap or a pull. */
function Pull({ open, onOpen, head, children }: { open: boolean; onOpen: (open: boolean) => void; head: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const grip = useRef<{ y: number; t: number; moved: number } | null>(null)
  const pulled = useRef(false)
  useEffect(() => {
    if (!open) body.current?.scrollTo(0, 0)
  }, [open])
  useEffect(() => {
    // A quick pull is ours. Otherwise the browser takes it for the start of a glide, and the next tap would only stop that.
    const head = box.current!.firstElementChild as HTMLElement
    const keep = (event: TouchEvent) => Math.abs(grip.current?.moved ?? 0) > 4 && event.cancelable && event.preventDefault()
    head.addEventListener('touchmove', keep, { passive: false })
    return () => head.removeEventListener('touchmove', keep)
  }, [])
  const drag = (y: number | null) => {
    const el = box.current!
    el.classList.toggle('is-held', y !== null)
    el.style.setProperty('--pull', y === null ? '0px' : `${y}px`)
  }
  return (
    <>
      {open && <div className="rv-shade" onClick={() => onOpen(false)} />}
      <div ref={box} className={cx('rv-pull', open && 'is-open')}>
        <button
          type="button"
          className="rv-pull-head"
          aria-expanded={open}
          aria-label={open ? t('Close the details') : t('Show the details')}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            grip.current = { y: event.clientY, t: Date.now(), moved: 0 }
            pulled.current = false
          }}
          onPointerMove={(event) => {
            if (!grip.current) return
            const by = event.clientY - grip.current.y
            grip.current.moved = by
            if (Math.abs(by) > 4) drag(open ? Math.max(0, by) : Math.min(0, by))
          }}
          onPointerUp={() => {
            const held = grip.current
            grip.current = null
            drag(null)
            if (!held || Math.abs(held.moved) < 5) return
            pulled.current = true
            const fast = Math.abs(held.moved) / Math.max(1, Date.now() - held.t) > 0.4
            if (Math.abs(held.moved) > 70 || fast) onOpen(held.moved < 0)
          }}
          onPointerCancel={() => ((grip.current = null), drag(null))}
          onClick={() => {
            // The end of a pull is not a tap.
            if (!pulled.current) onOpen(!open)
            pulled.current = false
          }}
        >
          {head}
        </button>
        <div className="rv-pull-body" ref={body} inert={!open}>
          {children}
        </div>
      </div>
    </>
  )
}

/**
 * Everything is decided, or everything that a filter shows while others still wait outside of it. What was approved here still has to be
 * scheduled, so that is the next thing to press.
 */
function Finished({ tally, open, onScheduled, more, onMore, outside, onOutside, onClose, back, children }: { tally: Record<string, Decision>; open: Unscheduled; onScheduled: (saved: PostFull[]) => void; more: number; onMore: () => void; outside: number; onOutside: () => void; onClose: () => void; back: string; children: ReactNode }) {
  const done = Object.values(tally)
  const count = (kind: Decision) => done.filter((one) => one === kind).length
  const words = [
    count('approve') && tn(count('approve'), '{n} approved', '{n} approved'),
    count('send-back') && tn(count('send-back'), '{n} sent back', '{n} sent back'),
    count('hold') && tn(count('hold'), '{n} on hold', '{n} on hold'),
  ].filter(Boolean)
  return (
    <div className="rv-finished">
      <i>
        <Icon name="check" />
      </i>
      <h2>{outside ? (done.length ? t('Everything here is reviewed') : t('Nothing to review here')) : done.length ? t('Everything is reviewed') : t('Nothing to review')}</h2>
      <p>
        {done.length > 0 && `${words.join(', ')}. `}
        {outside ? t('Others still wait outside of this filter.') : done.length ? t('Thank you.') : t('New and changed posts show up here as soon as somebody sends them for review.')}
      </p>
      {open.ready.length > 0 && <p>{t('Approved posts go out only when somebody schedules them.')}</p>}
      {open.hand.length > 0 && (
        <p>{tn(open.hand.length, '{n} post is for an account without a connection. Post it by hand at its time, then mark it as posted.', '{n} posts are for accounts without a connection. Post them by hand at their time, then mark them as posted.')}</p>
      )}
      {open.timeless.length > 0 && <p>{tn(open.timeless.length, '{n} post still needs a date and time.', '{n} posts still need a date and time.')}</p>}
      <div className="row">
        <ScheduleAll posts={open.ready} onDone={onScheduled} tall main />
        {more > 0 && <Button tall onClick={onMore}>{tn(more, '{n} new post came in', '{n} new posts came in')}</Button>}
        {outside > 0 && (
          <Button tall kind={open.ready.length ? 'ghost' : 'main'} onClick={onOutside}>
            {tn(outside, 'Review the other one', 'Review the other {n}')}
          </Button>
        )}
        <Button tall kind={open.ready.length || outside ? 'ghost' : 'main'} onClick={onClose}>
          {back.endsWith('/calendar') ? t('Back to the calendar') : t('Back')}
        </Button>
      </div>
      {children}
    </div>
  )
}
