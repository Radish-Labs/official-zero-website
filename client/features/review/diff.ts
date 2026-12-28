/** What changed between the version that a reviewer saw and the one that is here now. */

export type Piece = { kind: 'same' | 'old' | 'new'; text: string }

/** Words, spaces and punctuation, one by one. Emoji and Indonesian accents stay whole. */
const pieces = (text: string) => text.match(/[\p{L}\p{N}\p{M}_#@]+|\s+|[^\p{L}\p{N}\p{M}_#@\s]+/gu) ?? []

/** Marks removed and added words. Neighbours of the same kind become one piece, with the removed words first. */
export function compare(before: string, now: string): Piece[] {
  if (before === now) return now ? [{ kind: 'same', text: now }] : []
  const a = pieces(before)
  const b = pieces(now)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const old = a.slice(start, a.length - end)
  const fresh = b.slice(start, b.length - end)
  const out: Piece[] = []
  const add = (kind: Piece['kind'], text: string) => {
    const last = out.at(-1)
    if (last?.kind === kind) last.text += text
    else if (text) out.push({ kind, text })
  }
  add('same', a.slice(0, start).join(''))
  if (old.length * fresh.length > 4_000_000) {
    // A long text that was written anew. Word by word would take too long and say nothing.
    add('old', old.join(''))
    add('new', fresh.join(''))
  } else walk(old, fresh, add)
  add('same', end ? a.slice(a.length - end).join('') : '')
  return tidy(out)
}

function walk(a: string[], b: string[], add: (kind: Piece['kind'], text: string) => void) {
  const width = b.length + 1
  const best = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) best[i * width + j] = a[i] === b[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1])
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) add('same', (j++, a[i++]))
    else if (j >= b.length || (i < a.length && best[(i + 1) * width + j] >= best[i * width + j + 1])) add('old', a[i++])
    else add('new', b[j++])
  }
}

/** A single space or comma between two changes reads better as part of them. */
function tidy(list: Piece[]): Piece[] {
  const out: Piece[] = []
  let old = ''
  let fresh = ''
  const close = () => {
    if (old) out.push({ kind: 'old', text: old })
    if (fresh) out.push({ kind: 'new', text: fresh })
    old = fresh = ''
  }
  list.forEach((piece, i) => {
    if (piece.kind === 'old') old += piece.text
    else if (piece.kind === 'new') fresh += piece.text
    else if ((old || fresh) && i < list.length - 1 && !/[\p{L}\p{N}]/u.test(piece.text) && !piece.text.includes('\n')) {
      old += piece.text
      fresh += piece.text
    } else {
      close()
      out.push(piece)
    }
  })
  close()
  return out
}

export type SlideChange<T> = { kind: 'same' | 'new' | 'moved' | 'alt' | 'gone'; item: T; from: number | null; to: number | null }
/** Every slide of now with what happened to it, and the ones that are gone at the end. */
export function compareMedia<T extends { assetId: string; alt: string }>(before: T[], now: T[]): SlideChange<T>[] {
  const left = before.map((item, i) => ({ item, i, used: false }))
  const out: SlideChange<T>[] = now.map((item, to) => {
    const match = left.find((one) => !one.used && one.i === to && one.item.assetId === item.assetId) ?? left.find((one) => !one.used && one.item.assetId === item.assetId && now[one.i]?.assetId !== item.assetId)
    if (!match) return { kind: 'new', item, from: null, to }
    match.used = true
    return { kind: match.i !== to ? 'moved' : match.item.alt !== item.alt ? 'alt' : 'same', item, from: match.i, to }
  })
  // Slides that only slid along because another one was added or removed have not moved. The longest row in the old order stays.
  const kept = out.filter((one) => one.kind === 'moved' || one.kind === 'same' || one.kind === 'alt')
  const length = kept.map(() => 1)
  const prior = kept.map(() => -1)
  kept.forEach((one, i) => {
    for (let j = 0; j < i; j++) if (kept[j].from! < one.from! && length[j] + 1 > length[i]) (length[i] = length[j] + 1), (prior[i] = j)
  })
  for (let i = length.indexOf(Math.max(...length)); i >= 0; i = prior[i]) if (kept[i].kind === 'moved') kept[i].kind = before[kept[i].from!].alt !== kept[i].item.alt ? 'alt' : 'same'
  for (const one of left) if (!one.used) out.push({ kind: 'gone', item: one.item, from: one.i, to: null })
  return out
}
