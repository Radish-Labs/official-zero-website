/** Finding the post that a file or a network talks about. */

/** The part of an address that names a post, whatever is around it. */
export function postKey(text: string): string {
  const value = text.trim()
  const found =
    value.match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]{5,20})/i) ??
    value.match(/tiktok\.com\/(?:@[\w.-]+\/)?(?:video|photo)\/(\d{10,25})/i) ??
    value.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/i) ??
    value.match(/facebook\.com\/.*?(?:posts|videos|reel|permalink)\/(?:[\w.-]*\/)?(?:pfbid)?(\w{8,})/i) ??
    value.match(/[?&](?:story_fbid|fbid|v)=(\w{8,})/i)
  return (found?.[1] ?? (/^https?:/i.test(value) ? value.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase() : value)).trim()
}
/** Facebook writes page_post; only the second part is the post. */
const tail = (value: string) => value.split('_').at(-1)!

export type Known = { id: string; url: string; externalId: string; bornAt: number; title: string; caption: string }
const start = (text: string) => text.toLocaleLowerCase('id').replace(/\s+/g, ' ').trim().slice(0, 60)

/** By its address, by its number, by the minute of posting, and last by the first words. Two possible posts mean none. */
export function finder<T extends Known>(posts: T[]) {
  const byKey = new Map<string, T>()
  for (const p of posts) for (const value of [p.url, p.externalId]) if (value) byKey.set(postKey(value), p).set(tail(value), p)
  return (clue: { url?: string; id?: string; at?: number | null; text?: string }): T | null => {
    for (const value of [clue.url, clue.id]) {
      const found = value ? (byKey.get(postKey(value)) ?? byKey.get(tail(value))) : undefined
      if (found) return found
    }
    if (clue.at) {
      const near = posts.filter((p) => Math.abs(p.bornAt - clue.at!) <= 5 * 60_000)
      if (near.length === 1) return near[0]
    }
    if (clue.text && clue.text.trim().length >= 12) {
      const same = posts.filter((p) => start(p.title) === start(clue.text!) || start(p.caption) === start(clue.text!))
      if (same.length === 1) return same[0]
    }
    return null
  }
}
