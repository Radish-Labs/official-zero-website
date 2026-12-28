import type { App } from '../../../core/app.ts'
import type { BrandId } from '../../../../shared/brands.ts'
import type { Platform } from '../../../../shared/platforms.ts'
import { DAY, HOUR, type Day } from '../../../../shared/time.ts'
import type { Point } from '../facade.ts'

/** Why a network gave no numbers. Each reason asks for something else from a person, or for nothing but patience. */
export type Reason =
  /** The key ended or was taken back. Somebody has to connect again. */
  | 'key'
  /** The connection may not read numbers. */
  | 'rights'
  /** Too many questions. `wait` says how long to leave it alone. */
  | 'busy'
  /** No answer, or an answer that makes no sense. */
  | 'silent'
  /** The account or the post is not there. */
  | 'gone'
  /** The network does not know this question. */
  | 'refused'

export class Trouble extends Error {
  why: Reason
  wait: number | null
  constructor(why: Reason, said = '', wait: number | null = null) {
    super(said)
    this.name = 'Trouble'
    this.why = why
    this.wait = wait
  }
}

export type LivePost = { id: string; url: string; externalId: string; format: string; bornAt: number; title: string; caption: string; /** When this source last read it. */ readAt: number | null }

/** Everything a collector needs for one visit. It never sees another brand and never writes by itself. */
export type Visit = {
  app: App
  brand: BrandId
  now: number
  account: { id: string; platform: Platform; handle: string }
  /** The account at the provider: a channel, a Page or a user. */
  channel: string
  /** What the connection knows about itself. */
  info: Record<string, any>
  token: string
  /** Days of the network that should be read, the newest days again because they still change. */
  from: Day
  to: Day
  /** Live posts of this account that are due for a new reading. */
  posts: LivePost[]
  /** When this moment has passed, a collector stops and hands over what it has. */
  until: number
}
export type Found = {
  points: Point[]
  /** Days for which the account itself was read. `part`: the network may still correct them. */
  days: { day: Day; part: boolean }[]
  /** What was not available, in plain words. */
  notes: string[]
  /** How many posts were read, and how many were due. */
  posts: { read: number; due: number }
}
export type Collector = {
  id: string
  provider: string
  platforms: Platform[]
  /** What `metric_points.source` says. */
  source: string
  /** The newest days are read again, because the network corrects them. */
  again: number
  /** How far back the network remembers. */
  history: number
  /** The longest stretch of days in one visit. */
  stretch: number
  /** Can it read the account itself, or only posts? */
  accounts: boolean
  /** True when every post is a question of its own, so posts that were read a moment ago wait. */
  each: boolean
  read(visit: Visit): Promise<Found>
}

/** Posts that were looked at a moment ago can wait. New posts change quickly, old ones hardly at all. */
export function due(post: Pick<LivePost, 'readAt' | 'bornAt'>, now: number): boolean {
  if (!post.readAt) return true
  const age = now - post.bornAt
  return now - post.readAt >= (age < 3 * DAY ? 5 * HOUR : age < 14 * DAY ? 20 * HOUR : 3 * DAY)
}

const PATIENCE = 20_000
/** Where a network lives. `names` are the stand-ins that can play it, the best one first. */
export const base = (app: App, names: string[], address: string) => {
  const double = names.map((name) => app.config.endpoints[name]).find(Boolean)
  if (double) return double
  // Tests and the demo never leave this computer.
  if (app.config.mode === 'test' || app.config.mode === 'demo') throw new Trouble('silent', 'offline')
  return address
}

export type Answer = { status: number; headers: Headers; body: any }
export async function call(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}, patience = PATIENCE): Promise<Answer> {
  let res: Response
  let text: string
  try {
    res = await fetch(url, { ...init, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(patience) })
    text = await res.text()
  } catch {
    throw new Trouble('silent')
  }
  let body: any = null
  try {
    body = JSON.parse(text)
  } catch {
    if (res.status < 400) throw new Trouble('silent', 'not JSON')
  }
  return { status: res.status, headers: res.headers, body }
}

/** Seconds or a date in Retry-After, between one minute and a day. */
export function waitOf(headers: Headers, now: number, usual = 15 * 60_000): number {
  const value = headers.get('retry-after')
  const seconds = Number(value)
  const wait = value && Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - now : usual
  return Math.min(86_400_000, Math.max(60_000, Number.isFinite(wait) ? wait : usual))
}

/** A number as it arrives: a number, a text with a number, or an object with parts that belong together. Anything else is unknown. */
export function count(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const parts = Object.values(value).map(count).filter((v): v is number => v !== null)
    return parts.length ? parts.reduce((s, v) => s + v, 0) : null
  }
  return null
}

/** Collects points and leaves out everything that is unknown. */
export class Basket {
  points: Point[] = []
  visit: Visit
  constructor(visit: Visit) {
    this.visit = visit
  }
  day(metric: string, day: Day, value: unknown) {
    const n = count(value)
    if (n !== null) this.points.push({ subject: 'account', subjectId: this.visit.account.id, accountId: this.visit.account.id, metric, kind: 'day', day, value: n })
  }
  level(metric: string, day: Day, value: unknown) {
    const n = count(value)
    if (n !== null) this.points.push({ subject: 'account', subjectId: this.visit.account.id, accountId: this.visit.account.id, metric, kind: 'total', day, value: n })
  }
  post(postId: string, metric: string, day: Day, value: unknown, scale = 1) {
    const n = count(value)
    if (n !== null) this.points.push({ subject: 'post', subjectId: postId, accountId: this.visit.account.id, metric, kind: 'total', day, value: n * scale })
  }
}

export const query = (values: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(values).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)])).toString()

/** The networks tell the average time per play. With the total time that gives the plays, so that averages can be added up correctly. */
export const playsOf = (total: number | null, average: number | null) => (total !== null && average ? Math.round(total / average) : null)
