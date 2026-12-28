import type { Schema } from '../../shared/schema.ts'
import { validate } from '../../shared/schema.ts'
import type { Need, Scope } from '../../shared/access.ts'
import type { Attention } from '../../shared/types.ts'
import { at, clockOf, dayOf, isDay } from '../../shared/time.ts'
import type { App } from './app.ts'
import type { Ctx } from './ctx.ts'
import { Problem } from './errors.ts'

/**
 * One thing that Claude or ChatGPT can do. Tools call the same service functions as the browser, with an agent as the actor,
 * so every permission, brand and review rule holds without being written twice.
 */
export type Tool = {
  /** area_action, for example posts_list. */
  name: string
  title: string
  /** Tells the model when to use it, what comes back, and what it cannot do. */
  description: string
  scope: Scope
  need: Need
  /** Most tools work inside one brand and get a `brand` argument. */
  brand: 'one' | 'none'
  input: Schema
  readOnly: boolean
  /** Changing something that somebody else wrote, or that is hard to get back. */
  destructive?: boolean
  /**
   * The same call twice within a few minutes is a repeat, because some apps send a slow call again. A repeat gets the first answer and
   * changes nothing, for as long as nobody touched what the first one made or changed. Set this for a tool that has to act every time,
   * such as one that hands out a link for one use.
   */
  always?: boolean
  /** It fetches something from a place outside of this dashboard. */
  outside?: boolean
  /** Only one kind of app sees this tool, because the others cannot use it: chatgpt.com or claude.ai. */
  only?: string
  /** Extra fields for one of the apps, such as which arguments are files in ChatGPT. */
  meta?: Record<string, unknown>
  run: (ctx: Ctx, args: any) => unknown | Promise<unknown>
}

/** What a tool returns when the model should also see a picture. */
export class WithPictures {
  data: unknown
  pictures: { mime: string; bytes: Buffer }[]
  constructor(data: unknown, pictures: { mime: string; bytes: Buffer }[]) {
    this.data = data
    this.pictures = pictures
  }
}

export class Tools {
  app: App
  list: Tool[] = []
  constructor(app: App) {
    this.app = app
  }
  add(...tools: Tool[]) {
    for (const tool of tools) {
      if (!/^[a-z]+(_[a-z]+)+$/.test(tool.name)) throw new Error(`Tool name ${tool.name}`)
      if (this.list.some((t) => t.name === tool.name)) throw new Error(`Tool ${tool.name} exists twice`)
      this.list.push(tool)
    }
  }
  find(name: string) {
    return this.list.find((t) => t.name === name)
  }
}

/** Checks a value against a schema and says what is wrong in words. */
export function accept<T = any>(schema: Schema, value: unknown): T {
  const issue = validate(schema, value)
  if (issue) throw new Problem(400, issue.message, issue.vars, 'invalid')
  return value as T
}

/* ---- Room for an answer ---- */

/** An answer travels twice, as data and as text, and both together have to stay under 50,000 characters. */
export const LARGEST = 22_000
export const LARGEST_BOTH = 49_000
export const sizeOf = (value: unknown) => JSON.stringify(value).length
/** Is this answer shown whole? Otherwise its lists lose their last rows, and the model hears how many. */
export const fits = (value: unknown) => sizeOf(value) <= LARGEST && sizeOf(value) + sizeOf(JSON.stringify(value)) <= LARGEST_BOTH

/**
 * As many rows from the front as fit into one answer beside the rest of it, and `least` of them in any case. `answer` also says how the
 * model gets the others, so that it can read everything, however long it is.
 */
export function rowsThatFit<T>(rows: T[], answer: (some: T[]) => unknown, least = 1): T[] {
  let [low, high] = [Math.min(least, rows.length), rows.length]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(answer(rows.slice(0, middle)))) low = middle
    else high = middle - 1
  }
  return rows.slice(0, low)
}

/* ---- Words for a model ---- */

/** A moment as a model reads and writes it: '2026-12-30T19:00', always Jakarta time. */
export const wib = (ms: number | null | undefined) => (ms == null ? null : `${dayOf(ms)}T${clockOf(ms)}`)
export function fromWib(text: string): number {
  const [day, clock] = text.split('T')
  if (!isDay(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock ?? '')) throw new Problem(400, 'Write the time as 2026-12-30T19:00, in Jakarta time.', {}, 'invalid')
  return at(day, clock)
}
/** A sentence with its changing parts filled in. */
export { fill as say } from '../../shared/text.ts'
/** The parts of a to-do, with its moment and its day written out. */
export const todoVars = (item: Attention) => ({ ...item.vars, ...(item.at && { when: wib(item.at)! }), ...(item.day && { day: item.day }) })
