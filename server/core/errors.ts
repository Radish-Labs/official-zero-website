/**
 * A problem that the person can read. The message is plain English and doubles as the key of its Indonesian translation,
 * so put changing parts in `vars`: fail(409, 'Only {n} photos fit in one post.', { n: 10 }).
 */
export class Problem extends Error {
  status: number
  vars: Record<string, string | number>
  code: string
  constructor(status: number, message: string, vars: Record<string, string | number> = {}, code = '') {
    super(message)
    this.name = 'Problem'
    this.status = status
    this.vars = vars
    this.code = code
  }
  /** The sentence with its parts filled in, for logs and for agents. */
  get text() {
    return this.message.replace(/\{(\w+)\}/g, (_, key) => String(this.vars[key] ?? ''))
  }
}

export function fail(status: number, message: string, vars?: Record<string, string | number>, code?: string): never {
  throw new Problem(status, message, vars, code)
}

export function check(ok: unknown, message: string, status = 400, vars?: Record<string, string | number>, code?: string): asserts ok {
  if (!ok) throw new Problem(status, message, vars, code)
}

/** Things outside the person's brands do not exist for them. The message is a whole sentence, because an English word in a translated one stays English. */
export const missing = (what: string) => new Problem(404, `${what} is not here any more.`, {}, 'missing')
