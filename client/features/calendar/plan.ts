import { SOON, slotOn } from '../../../shared/compose.ts'
import { stands, type BoardStatus, type PostCard } from '../../../shared/posts.ts'
import { HOUR, addDays, at, clockOf, dayOf, monthOf, weekStart, type Day } from '../../../shared/time.ts'

/**
 * The rules of the plan, without any drawing: which day a post is on, what a filter shows, and what happens when somebody puts a
 * post on another day. The server decides again; this is what the page promises before the answer is there.
 */
export type Filters = { status: BoardStatus | ''; account: string; campaign: string; q: string }

/** When it went out, or when it should. */
export const momentOf = (post: PostCard): number | null => post.liveAt ?? post.scheduledAt
export const dayOfPost = (post: PostCard): Day | '' => {
  const moment = momentOf(post)
  return moment === null ? '' : dayOf(moment)
}
/** Live posts, and posts that are leaving this very moment, stay where they are. */
export const isSettled = (post: PostCard) => post.delivery === 'live' || post.delivery === 'sending' || post.delivery === 'unsure'
/** The provider has it or is about to get it, so a new time only counts once the provider says yes. */
export const isHanded = (post: PostCard) => post.delivery === 'scheduled' || post.delivery === 'waiting'
/** Its time has passed and it did not go out. */
export const isLate = (post: PostCard, now: number) => !isSettled(post) && !isHanded(post) && post.scheduledAt !== null && post.scheduledAt < now

export const inOrder = (a: PostCard, b: PostCard) => (momentOf(a) ?? Infinity) - (momentOf(b) ?? Infinity) || a.id.localeCompare(b.id)

export const isFiltered = (f: Filters) => !!(f.status || f.account || f.campaign || f.q.trim())
/**
 * Whether a post fits. A card has only the start of the caption, so `ids` are the posts that hold the words, from the server. Until they
 * are there, the page goes by what it has.
 */
export function matches(post: PostCard, f: Filters, ids?: Set<string>): boolean {
  if (f.status && post.board !== f.status) return false
  if (f.account && post.accountId !== f.account && post.platform !== f.account) return false
  if (f.campaign && post.campaign?.id !== f.campaign && post.campaign?.code !== f.campaign) return false
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  if (ids) return ids.has(post.id)
  const text = `${post.title} ${post.excerpt} ${post.handle} ${post.platform} ${post.campaign?.code ?? ''} ${post.campaign?.name ?? ''}`.toLowerCase()
  return words.every((word) => text.includes(word))
}

/**
 * The name of an account in two parts: 'zerofoods.' and 'resep'. Where there is little room the first part gives way and the second one
 * stays, because it tells this account from the others of its network. An account that is alone there needs no second part.
 */
export function inTwo(handle: string, others: string[]): [head: string, tail: string] {
  const letters = [...handle]
  /** As many letters as this name shares with the start of another one. */
  const same = Math.max(0, ...others.map((other) => {
    const twin = [...other]
    const at = letters.findIndex((letter, i) => letter.toLowerCase() !== twin[i]?.toLowerCase())
    return at < 0 ? letters.length : at
  }))
  // At least three letters stay, or the whole word when it begins close by. The first letter that differs is always among them.
  const from = Math.min(same, letters.length - 3)
  const mark = letters.findLastIndex((letter, i) => i <= from && i >= from - 4 && /[\s._-]/.test(letter))
  const cut = mark > 0 ? Math.min(mark + 1, same) : from
  return cut < 3 ? [handle, ''] : [letters.slice(0, cut).join(''), letters.slice(cut).join('')]
}

/** Posts by day, each day in the order of the clock. */
export function byDay(posts: PostCard[]): Map<Day | '', PostCard[]> {
  const out = new Map<Day | '', PostCard[]>()
  for (const post of [...posts].sort(inOrder)) {
    const day = dayOfPost(post)
    const list = out.get(day)
    if (list) list.push(post)
    else out.set(day, [post])
  }
  return out
}

export type Goal =
  /** Moves at once. `at` is null for “No date yet”. */
  | { kind: 'move'; at: number | null }
  /** Approved, and this person may not move it. An approver decides. */
  | { kind: 'suggest'; at: number }
  | { kind: 'trade'; other: PostCard }
  | { kind: 'stay' }
  /** An English sentence that is also the translation key. */
  | { kind: 'no'; why: string }

export type Aim = {
  posts: PostCard[]
  now: number
  approver: boolean
  /** The usual times of an account, for posts that never had one. */
  slots: (accountId: string) => string[]
  /** The time of day that a post had before it made room for another one. */
  own?: (postId: string) => string | undefined
}

/** What would happen if somebody let go of `post` over `day`, on top of the post `upon`. An empty day is the tray without dates. */
export function aim(post: PostCard, day: Day | '', upon: string, { posts, now, approver, slots, own }: Aim): Goal {
  const fixed = whyFixed(post)
  if (fixed) return { kind: 'no', why: fixed }
  const suggests = stands(post) && !approver
  const here = dayOfPost(post)
  if (!day) {
    if (post.scheduledAt === null) return { kind: 'stay' }
    return suggests ? { kind: 'no', why: 'Only an approver can take the date off an approved post.' } : { kind: 'move', at: null }
  }
  if (day === here) {
    const other = upon && upon !== post.id ? posts.find((p) => p.id === upon) : undefined
    if (!other) return { kind: 'stay' }
    if (isSettled(other)) return { kind: 'no', why: whyFixed(other)! }
    if (other.scheduledAt === post.scheduledAt) return { kind: 'no', why: 'Both go out at the same time already.' }
    if (!approver && (suggests || stands(other))) return { kind: 'no', why: 'Only an approver can trade the times of approved posts.' }
    if (post.scheduledAt! < now || other.scheduledAt! < now) return { kind: 'no', why: 'This time has passed.' }
    return { kind: 'trade', other }
  }
  if (day < dayOf(now)) return { kind: 'no', why: 'That day has passed.' }
  const taken = posts.filter((p) => p.id !== post.id && p.accountId === post.accountId).map(momentOf).filter((m): m is number => m !== null)
  const moment = slotFor(post, day, taken, now, slots(post.accountId), own?.(post.id))
  if (moment === null) return { kind: 'no', why: day === dayOf(now) ? 'It is too late for today.' : 'This day is full for this account.' }
  return suggests ? { kind: 'suggest', at: moment } : { kind: 'move', at: moment }
}

/** A post keeps its time of day. One that never had a time takes the first usual time of its account that is still free. */
function slotFor(post: PostCard, day: Day, taken: number[], now: number, slots: string[], own?: string): number | null {
  if (post.scheduledAt !== null) return slotOn(day, own ?? clockOf(post.scheduledAt), taken, now)
  for (const slot of slots) {
    const moment = at(day, slot)
    if (moment >= now + SOON && taken.every((other) => Math.abs(other - moment) >= HOUR)) return moment
  }
  return slotOn(day, own ?? slots[0] ?? '19:00', taken, now)
}

export function whyFixed(post: PostCard): string | null {
  if (post.delivery === 'live') return 'This post is live, so it stays on its day.'
  if (post.delivery === 'sending' || post.delivery === 'unsure') return 'This post is going out right now, so it stays where it is.'
  return null
}

/** Where Shift and an arrow key bring a post. One without a date starts from today. */
export const stepDay = (post: PostCard, by: number, now: number): Day => {
  const from = dayOfPost(post)
  return from ? addDays(from, by) : addDays(dayOf(now), Math.max(0, by - 1))
}

/* ---- Weeks ---- */

export const weeksBetween = (from: Day, to: Day): Day[] => {
  const out: Day[] = []
  for (let week = weekStart(from); week <= to && out.length < 120; week = addDays(week, 7)) out.push(week)
  return out
}
export const daysOfWeek = (week: Day): Day[] => Array.from({ length: 7 }, (_, i) => addDays(week, i))

/** The week with the first day of a month: the next one after `week`, or the last one before it. */
export function monthWeek(week: Day, step: 1 | -1): Day {
  for (let w = addDays(week, 7 * step), i = 0; i < 6; w = addDays(w, 7 * step), i++) if (daysOfWeek(w).some((day) => day.endsWith('-01'))) return w
  return addDays(week, 28 * step)
}

/** What the page loads around a week. Never more than a year at once. */
export type Window = { from: Day; to: Day }
export const LONGEST = 52
export function widen(window: Window, week: Day, before = 1, after = 6): Window {
  const start = addDays(week, -7 * before)
  const end = addDays(week, 7 * after + 6)
  const from = start < window.from ? start : window.from
  const to = end > window.to ? end : window.to
  if (weeksBetween(from, to).length <= LONGEST) return { from, to }
  // Somebody travels far. What they left behind is let go.
  return from === window.from ? { from: addDays(weekStart(to), -7 * (LONGEST - 1)), to } : { from, to: addDays(from, 7 * LONGEST - 1) }
}

/** Every second month has a slightly lighter ground, so a week that crosses two months reads at a glance. */
export const isOddMonth = (day: Day) => Number(monthOf(day).slice(5)) % 2 === 1

/** What waits with one status: what goes out first, and what has no date at the end. */
export const queue = (posts: PostCard[], board: BoardStatus = 'review') => posts.filter((p) => p.board === board).sort(inOrder)
