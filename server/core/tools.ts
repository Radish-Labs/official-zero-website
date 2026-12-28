import type { Schema } from '../../shared/schema.ts'
import { validate } from '../../shared/schema.ts'
import type { Need, Scope } from '../../shared/access.ts'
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
  run: (ctx: Ctx, args: any) => unknown | Promise<unknown>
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
