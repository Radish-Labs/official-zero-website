import { DAY } from '../../../shared/time.ts'
import { blockRule, sameWords, type PageDoc, type PageKind } from '../../../shared/pages.ts'
import type { BrandId } from '../../../shared/brands.ts'

/**
 * Words of a page that the server does not have yet. They stay on this device, per person, brand and page, from the first letter until
 * they are saved or somebody decides against them. Leaving, a closed tab, a lost connection or signing out costs nothing.
 */
export type Unsaved = {
  /** One for every open editor, because two tabs can hold different words of the same page. */
  id: string
  at: number
  /** What the server had when they were written, and what is on its way there without an answer. */
  base: PageDoc
  sent?: PageDoc[]
  doc: PageDoc
  /** What this person has already answered: which approval may go, and that the version of somebody else stays in the history. */
  given?: number
  apart?: boolean
}
const MOST = 5
export const placeOf = (person: string, brand: BrandId, page: string) => `zfm-unsaved-page:${person}:${brand}:${page}`

// For a browser that keeps nothing, or that is full.
const here = new Map<string, Unsaved[]>()
const isDoc = (doc: PageDoc | undefined) => !!doc?.seo && Array.isArray(doc.blocks) && doc.blocks.every((block) => blockRule(block?.type))

/** The newest words first. Another tab may have left some of its own. */
export function unsaved(place: string): Unsaved[] {
  let list: unknown = here.get(place)
  try {
    list ??= JSON.parse(localStorage.getItem(place) ?? '[]')
  } catch {}
  if (!Array.isArray(list)) return []
  return (list as Unsaved[]).filter((one) => typeof one?.id === 'string' && isDoc(one.doc) && isDoc(one.base) && Array.isArray(one.sent ?? []) && Date.now() - one.at < 60 * DAY).sort((a, b) => b.at - a.at)
}
function write(place: string, list: Unsaved[]) {
  here.delete(place)
  try {
    if (list.length) localStorage.setItem(place, JSON.stringify(list))
    else localStorage.removeItem(place)
  } catch {
    here.set(place, list)
  }
}
/** The pages with words of this person that wait here, whatever became of the page. */
export function waiting(person: string, brand: BrandId): { page: string; title: string }[] {
  const start = placeOf(person, brand, '')
  const places = new Set(here.keys())
  try {
    for (const place of Object.keys(localStorage)) places.add(place)
  } catch {}
  return [...places].filter((place) => place.startsWith(start)).flatMap((place) => unsaved(place).slice(0, 1).map(({ doc, base }) => ({ page: place.slice(start.length), title: doc.title || base.title })))
}
/** Somebody decided against them. */
export const forgetWords = (place: string) => write(place, [])
export const keepWords = (place: string, one: Unsaved) => write(place, [one, ...unsaved(place).filter((other) => other.id !== one.id)].slice(0, MOST))
export function dropWords(place: string, id: string) {
  const list = unsaved(place)
  if (list.some((one) => one.id === id)) write(place, list.filter((one) => one.id !== id))
}

/**
 * What another version of the page means for the words on this screen. Its number alone says nothing: a decision, a campaign and a new
 * preview link make a new one too.
 * - saved: the server has exactly these words.
 * - mine: nobody else changed a word, so these can go on top of it. What this person sent before and heard nothing about is theirs too.
 * - theirs: nothing was written here, so the other version is simply the newest one.
 * - both: words were changed there and here. Only a person can say which ones stay.
 */
export function meeting({ base, sent, doc }: Pick<Unsaved, 'base' | 'sent' | 'doc'>, next: PageDoc, kind: PageKind, brand: BrandId): 'saved' | 'mine' | 'theirs' | 'both' {
  const same = (a: PageDoc, b: PageDoc) => sameWords(a, b, kind, brand)
  if (same(next, doc)) return 'saved'
  if (same(next, base) || sent?.some((one) => same(next, one))) return 'mine'
  return !sent?.length && same(doc, base) ? 'theirs' : 'both'
}
