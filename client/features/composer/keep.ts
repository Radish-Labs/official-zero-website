import { readDraft, type Draft, type Shot } from '../../../shared/compose.ts'
import { DAY } from '../../../shared/time.ts'

/**
 * What somebody typed and did not send stays in this browser, per person and brand, until it is sent or thrown away. A closed tab,
 * a dead battery or a lost connection costs nothing.
 */
export type Kept = {
  id: string
  at: number
  draft: Draft
  /** Set when an existing post was being changed: which one, and how it looked when the change began. */
  postId?: string
  base?: Shot
  reply?: string
}
const MOST = 8
const place = (person: string, brand: string) => `zfm-unsent:${person}:${brand}`

function read<T>(key: string, empty: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? empty
  } catch {
    return empty
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

export function kept(person: string, brand: string): Kept[] {
  const list = read<Kept[]>(place(person, brand), [])
  if (!Array.isArray(list)) return []
  return list
    .filter((one) => one && typeof one.id === 'string' && Date.now() - one.at < 60 * DAY)
    .flatMap((one) => {
      const draft = readDraft(one.draft)
      return draft ? [{ ...one, draft, base: Array.isArray(one.base?.media) ? one.base : undefined }] : []
    })
    .sort((a, b) => b.at - a.at)
}
export function keep(person: string, brand: string, one: Kept) {
  write(place(person, brand), [one, ...kept(person, brand).filter((other) => other.id !== one.id)].slice(0, MOST))
}
export function dropKept(person: string, brand: string, id: string) {
  write(place(person, brand), kept(person, brand).filter((one) => one.id !== id))
}

/**
 * The drafts that were sent, each with the post that came of it. Another window can still show such a draft. It says then that it is
 * there already, and does not send it once more.
 */
const sent = (person: string, brand: string) => read<[id: string, post: string][]>(`zfm-sent:${person}:${brand}`, [])
export const sentAs = (person: string, brand: string, id: string) => sent(person, brand).find(([one]) => one === id)?.[1]
export const rememberSent = (person: string, brand: string, id: string, post: string) => write(`zfm-sent:${person}:${brand}`, [[id, post], ...sent(person, brand)].slice(0, 30))

/** The accounts that this person used: the ones of the last post, and all of them with the newest first. */
type Used = { last: string[]; order: string[] }
export function lastAccounts(person: string, brand: string): Used {
  const { last, order } = read<Partial<Used>>(`zfm-accounts:${person}:${brand}`, {})
  const ids = (list: unknown) => (Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [])
  return { last: ids(last), order: ids(order) }
}
export const rememberAccounts = (person: string, brand: string, ids: string[]) =>
  write(`zfm-accounts:${person}:${brand}`, { last: ids, order: [...ids, ...lastAccounts(person, brand).order.filter((id) => !ids.includes(id))].slice(0, 30) })
