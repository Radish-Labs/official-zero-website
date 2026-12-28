import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, refresh, send, type Loaded } from '../../app/api.ts'
import { t } from '../../app/i18n.ts'
import { dropToast, toast, toastError } from '../../ui/toast.tsx'
import type { BoardStatus, PostCard } from '../../../shared/posts.ts'
import { isHanded, type Goal } from './plan.ts'
import { whenWords } from './words.ts'

export type Board = {
  posts: PostCard[]
  /** Planned outside the weeks that are loaded, but somebody has to do something about it. */
  waiting: PostCard[]
  counts: Record<BoardStatus, number>
  groups: { account: string; campaign: PostCard['campaign']; board: BoardStatus; n: number }[]
  now: number
}
const everything = (board: Board | undefined) => [...(board?.posts ?? []), ...(board?.waiting ?? [])]

type Change = { id: string; to: number | null }
/** One thing that somebody did, and how to take it back. A trade is one step with two changes. */
type Step = { changes: (Change & { from: number | null })[] }
/** `said` is the message about it, which goes away when the move is turned back. */
type Task = { path: string; body: (version: (id: string) => number) => unknown; ids: string[]; said: string; done?: () => void }

/**
 * Puts posts on other days. The page shows a move at once and the server hears about it right after, one move at a time, with the
 * version that the last answer gave. When the server says no, the post goes back to where it was and the reason is shown. A post that
 * the provider already has only counts as moved once the provider has confirmed it, so it shows that it is waiting.
 */
export function useMoves({ board, api, before }: { board: Loaded<Board>; api: (path: string) => string; before: () => void }) {
  const [ahead, setAhead] = useState<Record<string, { at: number | null; waits: boolean }>>({})
  const latest = useRef({ board, api, before })
  latest.current = { board, api, before }
  const tasks = useRef<Task[]>([])
  const running = useRef(false)
  const steps = useRef<Step[]>([])
  const gone = useRef(false)
  /** The last message about each post. The next move takes it away, so that none names a day that is no longer true. */
  const told = useRef(new Map<string, string>())
  const tell = (ids: string[], title: string, more: Parameters<typeof toast>[1]) => {
    for (const id of ids) {
      dropToast(told.current.get(id) ?? '')
      told.current.set(id, title)
    }
    toast(title, more)
  }
  /** The newest version that an answer gave, for when the next move is quicker than the next look at the board. */
  const kept = useRef(new Map<string, number>())
  useEffect(() => {
    gone.current = false
    return () => void (gone.current = true)
  }, [])

  const posts = useMemo(() => everything(board.data).map((post) => (post.id in ahead ? { ...post, scheduledAt: ahead[post.id].at } : post)), [board.data, ahead])
  const now = useRef(posts)
  now.current = posts
  const find = (id: string) => now.current.find((post) => post.id === id)
  const versionOf = (id: string) => Math.max(everything(latest.current.board.data).find((post) => post.id === id)?.version ?? 1, kept.current.get(id) ?? 1)

  const drop = (ids: string[]) => {
    latest.current.before()
    setAhead((old) => Object.fromEntries(Object.entries(old).filter(([id]) => !ids.includes(id))))
  }

  const work = async () => {
    if (running.current) return
    running.current = true
    for (let task = tasks.current[0]; task; task = tasks.current[0]) {
      try {
        const answer = await send<PostCard | { posts: PostCard[] }>('POST', latest.current.api(task.path), task.body(versionOf))
        const changed = 'posts' in answer ? answer.posts : [answer]
        for (const post of changed) kept.current.set(post.id, post.version)
        tasks.current.shift()
        // Later moves of the same post are still on their way, so the page keeps showing those.
        const free = task.ids.filter((id) => !tasks.current.some((other) => other.ids.includes(id)))
        const fresh = (list: PostCard[]) => list.map((post) => changed.find((c) => c.id === post.id) ?? post)
        latest.current.board.set((old) => ({ ...old, posts: fresh(old.posts), waiting: fresh(old.waiting) }))
        setAhead((old) => Object.fromEntries(Object.entries(old).filter(([id]) => !free.includes(id))))
        task.done?.()
      } catch (error) {
        // Everything that was built on this move is off as well, and so is what the page said about it.
        const lost = [...new Set(tasks.current.flatMap((other) => other.ids))]
        for (const { said } of tasks.current) dropToast(said)
        tasks.current = []
        steps.current = steps.current.filter((step) => !step.changes.some((change) => lost.includes(change.id)))
        if (!gone.current) drop(lost)
        toastError(error instanceof ApiError ? error : new Error(t('Something went wrong. Try again in a moment.')))
        break
      }
    }
    running.current = false
    refresh(latest.current.api('/board'))
    refresh(latest.current.api('/posts'))
    refresh(latest.current.api('/counts'))
  }

  const put = (changes: Change[], task: Omit<Task, 'ids' | 'said'>, said: string, more: Parameters<typeof toast>[1]) => {
    latest.current.before()
    setAhead((old) => ({ ...old, ...Object.fromEntries(changes.map(({ id, to }) => [id, { at: to, waits: isHanded(find(id)!) }])) }))
    const ids = changes.map((change) => change.id)
    tasks.current.push({ ...task, ids, said })
    tell(ids, said, more)
    void work()
  }
  const moveTask = (id: string, to: number | null, done?: () => void, undo?: true) => ({ path: `/posts/${id}/move`, body: (version: (id: string) => number) => ({ version: version(id), scheduledAt: to, undo }), done })
  const tradeTask = (a: string, b: string) => ({ path: '/posts/swap', body: (version: (id: string) => number) => ({ a: { id: a, version: version(a) }, b: { id: b, version: version(b) } }) })

  /** Takes back one move, or the last one. A post that somebody else moved in the meantime stays where they put it. */
  const undo = useCallback((wanted?: Step) => {
    for (let step = wanted ?? steps.current.at(-1); step; step = wanted ? undefined : steps.current.at(-1)) {
      steps.current = steps.current.filter((other) => other !== step)
      if (step.changes.some((change) => find(change.id)?.scheduledAt !== change.to)) {
        if (wanted) toast(t('Somebody moved it again in the meantime, so it stays there.'), { tone: 'info' })
        continue
      }
      const [a, b] = step.changes
      const more = { tone: 'info', icon: 'undo' } as const
      if (b) put([{ id: a.id, to: a.from }, { id: b.id, to: b.from }], tradeTask(a.id, b.id), t('Both posts have their own times again.'), more)
      else put([{ id: a.id, to: a.from }], moveTask(a.id, a.from, undefined, true), a.from === null ? t('Back to no date.') : t('Back to {when}.', { when: whenWords(a.from) }), more)
      return true
    }
    return false
  }, [])

  const act = (post: PostCard, goal: Goal, note = '') => {
    if (goal.kind === 'no') return void toast(t(goal.why), { tone: 'info' })
    if (goal.kind === 'stay') return
    if (goal.kind === 'suggest') {
      void send('POST', latest.current.api(`/posts/${post.id}/propose`), { version: versionOf(post.id), scheduledAt: goal.at, ...(note ? { note } : {}) })
        .then(() => {
          toast(t('You suggested {when}.', { when: whenWords(goal.at) }), { note: t('This post is approved, so an approver decides. Until then it stays where it is.'), icon: 'clock' })
          refresh(latest.current.api('/board'))
          refresh(latest.current.api('/posts'))
        })
        .catch((error) => (toastError(error), refresh(latest.current.api('/board'))))
      return
    }
    const remember = (changes: Step['changes']) => {
      const step = { changes }
      steps.current.push(step)
      return { label: t('Undo'), run: () => void undo(step) }
    }
    if (goal.kind === 'trade') {
      const { other } = goal
      const takeBack = remember([{ id: post.id, from: post.scheduledAt, to: other.scheduledAt }, { id: other.id, from: other.scheduledAt, to: post.scheduledAt }])
      put([{ id: post.id, to: other.scheduledAt }, { id: other.id, to: post.scheduledAt }], tradeTask(post.id, other.id), t('The two posts traded times.'), { note: `${post.title} · ${whenWords(other.scheduledAt!)}`, action: takeBack })
      return
    }
    // Nobody can put a post back to a time that has passed.
    const action = post.scheduledAt === null || post.scheduledAt > Date.now() ? remember([{ id: post.id, from: post.scheduledAt, to: goal.at }]) : undefined
    const title = goal.at === null ? t('No date any more') : t('Moved to {when}', { when: whenWords(goal.at) })
    if (!isHanded(post)) return put([{ id: post.id, to: goal.at }], moveTask(post.id, goal.at), title, { note: post.title, action })
    const waiting = goal.at === null ? t('Taking it back from Buffer…') : t('Asking Buffer for the new time…')
    const confirmed = () => tell([post.id], title, { note: goal.at === null ? t('Buffer no longer has it.') : t('Buffer confirmed the new time.'), action })
    put([{ id: post.id, to: goal.at }], moveTask(post.id, goal.at, confirmed), waiting, { note: t('Nothing has changed until Buffer confirms it.'), tone: 'info', icon: 'clock', for: 60_000 })
  }

  return { posts, waits: (id: string) => !!ahead[id]?.waits, act, undo, find }
}

