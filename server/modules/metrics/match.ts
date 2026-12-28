/** Finding the post that a file or a network talks about. */

/** Instagram, TikTok and YouTube give each post one name, so a different name is a different post. */
const nameIn = (address: string): string =>
  (address.match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]{5,20})/i) ??
    address.match(/tiktok\.com\/(?:@[\w.-]+\/)?(?:video|photo)\/(\d{10,25})/i) ??
    address.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/i))?.[1] ?? ''

/** The part of an address that names a post, whatever is around it. Facebook has several addresses for the same post. */
export function postKey(text: string): string {
  const value = text.trim().slice(0, 400)
  const facebook = value.match(/^(?:https?:\/\/)?(?:[\w-]+\.)?facebook\.com\/.*?(?:posts|videos|reel|permalink)\/(?:[\w.-]*\/)?(?:pfbid)?(\w{8,})/i) ?? value.match(/[?&](?:story_fbid|fbid|v)=(\w{8,})/i)
  return nameIn(value) || facebook?.[1] || (/^https?:/i.test(value) ? value.replace(/[?#].*$/, '').replace(/(?<!\/)\/+$/, '').toLowerCase() : value)
}
/** Facebook writes page_post; only the second part is the post. */
const tail = (value: string) => value.split('_').at(-1)!

export type Known = { id: string; url: string; externalId: string; bornAt: number; title: string; caption: string }
const start = (text: string) => text.toLocaleLowerCase('id').replace(/\s+/g, ' ').trim().slice(0, 60)

export type Clue = {
  url?: string
  id?: string
  at?: number | null
  text?: string
  /** Rows of different days may talk about the same post. */
  spot?: string
}
const SURE = 3
/** By its address or number, by the minute of posting, and last by the first words. Two possible posts mean none. */
export function finder<T extends Known>(posts: T[]) {
  const byKey = new Map<string, T>()
  for (const p of posts) for (const value of [p.url, p.externalId]) if (value) byKey.set(postKey(value), p).set(tail(value), p)
  // Prepared once, because a file asks for thousands of rows.
  const byWords = new Map<string, T[]>()
  for (const p of posts)
    for (const words of new Set([start(p.title), start(p.caption)])) {
      const same = byWords.get(words)
      if (same) same.push(p)
      else byWords.set(words, [p])
    }
  return (clue: Clue): { post: T; sure: number } | null => {
    for (const value of [clue.url, clue.id]) {
      const found = value ? (byKey.get(postKey(value)) ?? byKey.get(tail(value))) : undefined
      if (found) return { post: found, sure: SURE }
    }
    const named = !!nameIn(clue.url ?? '')
    const could = (p: T) => !named || !nameIn(p.url)
    if (clue.at) {
      const near = posts.filter((p) => Math.abs(p.bornAt - clue.at!) <= 5 * 60_000 && could(p))
      if (near.length === 1) return { post: near[0], sure: 2 }
    }
    if (clue.text && clue.text.trim().length >= 12) {
      const same = (byWords.get(start(clue.text)) ?? []).filter(could)
      if (same.length === 1) return { post: same[0], sure: 1 }
    }
    return null
  }
}

/**
 * The post of every row. A row that names the post wins over one that only went live in the same minute, and two rows that are
 * equally unsure mean none: otherwise the numbers of a stranger would replace the right ones.
 */
export function assign<T extends Known>(posts: T[], clues: Clue[]): { post: T | null; unsure: boolean }[] {
  const found = clues.map(finder(posts))
  const spot = (i: number) => `${found[i]!.post.id} ${clues[i].spot ?? ''}`
  const best = new Map<string, { sure: number; n: number }>()
  found.forEach((f, i) => {
    if (!f) return
    const b = best.get(spot(i))
    if (!b || f.sure > b.sure) best.set(spot(i), { sure: f.sure, n: 1 })
    else if (f.sure === b.sure) b.n++
  })
  return found.map((f, i) => {
    if (!f) return { post: null, unsure: false }
    const b = best.get(spot(i))!
    if (f.sure < b.sure) return { post: null, unsure: false }
    return b.sure === SURE || b.n === 1 ? { post: f.post, unsure: false } : { post: null, unsure: true }
  })
}
