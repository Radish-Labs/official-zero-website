/**
 * Formatted text on pages is a strict, small part of Markdown: paragraphs, ## and ### headings, - and 1. lists, **bold**, _italic_
 * and [links](https://…). It is parsed into a tree and only that tree becomes HTML, so nothing that somebody types can turn into a
 * tag. Everything that is not on this list is shown as plain letters.
 */
export type Inline = { t: 'text'; v: string } | { t: 'br' } | { t: 'b' | 'i'; c: Inline[] } | { t: 'a'; href: string; c: Inline[] }
export type Para = { t: 'p' | 'h2' | 'h3'; c: Inline[] } | { t: 'ul' | 'ol'; items: Inline[][] }

/** One kind of line end, no control characters, and none of the marks that make text run backwards. */
export const tidy = (text: string) =>
  text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\u00a0\t]/g, ' ')

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
/** The shops refuse a page when something inside a tag looks like onclick=, so an equals sign in a description must not. */
export const escapeAttr = (text: string) => escapeHtml(text).replace(/=/g, '&#61;')

/** https addresses, places on the same website and places on the same page. Everything else is ''. */
export function cleanHref(value: string): string {
  const href = value.trim()
  if (!href || href.length > 2000 || /[\u0000-\u0020\u007f\\<>"`]/.test(href)) return ''
  if (/^#[a-z0-9][a-z0-9-]{0,60}$/i.test(href)) return href
  try {
    if (href.startsWith('/')) {
      if (href.startsWith('//')) return ''
      const url = new URL(href, 'https://site.invalid')
      return url.origin === 'https://site.invalid' ? url.pathname + url.search + url.hash : ''
    }
    const url = new URL(href)
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return ''
    return url.href
  } catch {
    return ''
  }
}

/** The same for a link as people write it: “zerofoods.id/lab-tests” is https://zerofoods.id/lab-tests. A word or a number alone is none. */
export function toHref(value: string): string {
  const text = value.trim().replace(/^http:\/\//i, 'https://')
  return cleanHref(/^([\p{L}\d-]+\.)+\p{L}{2,}(?=[:/?#]|$)/iu.test(text) ? `https://${text}` : text)
}

/* ---- Reading ---- */

const MARKS = /[\\*_[\]()#\-.>`!+~|]/
const letter = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)

/** Where a run of stars or a single line ends, or -1. */
function closing(text: string, from: number, mark: '**' | '*' | '_'): number {
  for (let i = from; i < text.length; ) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (mark === '_') {
      if (text[i] === '_' && !letter(text[i + 1]) && !/\s/.test(text[i - 1])) return i
      i++
      continue
    }
    let run = 0
    while (text[i + run] === '*') run++
    // In “***” the outer pair closes last, so an inner italic still finds its own star. After a space a star is only a star.
    if (run && !/\s/.test(text[i - 1])) {
      if (mark === '**' && run >= 2) return i + run - 2
      if (mark === '*' && run % 2 === 1) return i + run - 1
    }
    i += run || 1
  }
  return -1
}

function linkAt(text: string, at: number): { words: string; href: string; end: number } | null {
  let depth = 0
  let close = -1
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '[') depth++
    else if (text[i] === ']' && --depth === 0) {
      close = i
      break
    }
  }
  if (close < 0 || text[close + 1] !== '(') return null
  // An address may hold brackets of its own, as long as they come in pairs.
  let end = -1
  for (let i = close + 2, open = 0; i < text.length && !/\s/.test(text[i]); i++) {
    if (text[i] === '(') open++
    else if (text[i] === ')' && open-- === 0) {
      end = i
      break
    }
  }
  if (end < 0) return null
  const href = text.slice(close + 2, end).trim()
  return href && !/\s/.test(href) ? { words: text.slice(at + 1, close), href, end: end + 1 } : null
}

export function parseInline(text: string, inLink = false, depth = 0): Inline[] {
  const out: Inline[] = []
  let plain = ''
  const flush = () => {
    if (plain) out.push({ t: 'text', v: plain })
    plain = ''
  }
  for (let i = 0; i < text.length; ) {
    const c = text[i]
    if (c === '\\' && text[i + 1] && MARKS.test(text[i + 1])) {
      plain += text[i + 1]
      i += 2
      continue
    }
    if (c === '\n') {
      flush()
      out.push({ t: 'br' })
      i++
      continue
    }
    if (depth < 6 && (c === '*' || (c === '_' && !letter(text[i - 1])))) {
      const mark = c === '_' ? '_' : text[i + 1] === '*' ? '**' : '*'
      const from = i + mark.length
      const end = text[from] && !/\s/.test(text[from]) ? closing(text, from, mark) : -1
      if (end > from) {
        flush()
        out.push({ t: mark === '**' ? 'b' : 'i', c: parseInline(text.slice(from, end), inLink, depth + 1) })
        i = end + mark.length
        continue
      }
    }
    if (c === '[' && !inLink) {
      const link = linkAt(text, i)
      if (link) {
        flush()
        out.push({ t: 'a', href: link.href, c: parseInline(link.words, true, depth + 1) })
        i = link.end
        continue
      }
    }
    plain += c
    i++
  }
  flush()
  return out
}

const HEAD = /^#{1,6}\s+(.+?)\s*#*$/
const BULLET = /^\s{0,3}[-*•]\s+(.+)$/
const NUMBER = /^\s{0,3}\d{1,3}[.)]\s+(.+)$/

export function parseRich(source: string, headings = true): Para[] {
  const out: Para[] = []
  for (const chunk of source.split(/\n[ \t]*\n/)) {
    const lines = chunk.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim())
    const special = (l: string) => (headings && HEAD.test(l)) || BULLET.test(l) || NUMBER.test(l)
    for (let i = 0; i < lines.length; ) {
      const head = headings ? HEAD.exec(lines[i]) : null
      if (head) {
        out.push({ t: /^#{1,2}\s/.test(lines[i]) ? 'h2' : 'h3', c: parseInline(head[1]) })
        i++
        continue
      }
      const rule = BULLET.test(lines[i]) ? BULLET : NUMBER.test(lines[i]) ? NUMBER : null
      if (rule) {
        const items: Inline[][] = []
        for (let m = rule.exec(lines[i]); m; m = i < lines.length ? rule.exec(lines[i]) : null) {
          items.push(parseInline(m[1]))
          i++
        }
        const last = out.at(-1)
        // A blank line between two bullets does not start a new list.
        if (last && last.t === (rule === BULLET ? 'ul' : 'ol')) last.items.push(...items)
        else out.push({ t: rule === BULLET ? 'ul' : 'ol', items })
        continue
      }
      const start = i
      while (i < lines.length && (i === start || !special(lines[i]))) i++
      out.push({ t: 'p', c: parseInline(lines.slice(start, i).join('\n').trim()) })
    }
  }
  return out
}

/* ---- Writing ---- */

const safe = (text: string) => text.replace(/[\\*[\]]/g, '\\$&').replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
const paired = (href: string) => {
  let open = 0
  for (const c of href) if (c === '(') open++
    else if (c === ')' && open-- === 0) return false
  return open === 0
}
const bare = (parts: Inline[]) => parts.every((p) => p.t === 'br' || (p.t === 'text' && !p.v.trim()))
const writeMarks = (parts: Inline[], italic: boolean, inBold = false): string => {
  let out = ''
  parts.forEach((part, i) => {
    if (part.t === 'text') return void (out += safe(part.v))
    if (part.t === 'br') return void (out += '\n')
    const inside = writeMarks(part.c, italic, part.t === 'b')
    if (!inside.trim()) return void (out += inside)
    if (part.t === 'a') return void (out += `[${inside}](${paired(part.href) ? part.href : part.href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`)
    // Spaces belong outside the marks: “**kopi** susu”, not “**kopi **susu”.
    const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inside)!
    const next = parts[i + 1]
    // A line in the middle of a word is a letter, so there italic needs a star. Next to the stars of a bold part nobody could tell
    // them apart, and the words matter more than the slant.
    const joined = (!before && letter(out.at(-1))) || (!after && next?.t === 'text' && letter(next.v[0]))
    const crowded = out.endsWith('*') || words.startsWith('*') || words.endsWith('*') || next?.t === 'b' || (inBold && (!out.trim() || bare(parts.slice(i + 1))))
    const mark = part.t === 'b' ? '**' : !italic ? '' : !joined ? '_' : crowded ? '' : '*'
    out += before + mark + words + mark + after
  })
  return out
}
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
/** However odd the marks are, the words that come back are the words that went in. */
function writeInline(parts: Inline[]): string {
  const words = flat(plain(parts))
  for (const italic of [true, false]) {
    const text = writeMarks(parts, italic)
    if (flat(plain(parseInline(text))) === words) return text
  }
  return safe(plain(parts))
}
/** A line that happens to start like a list or a heading keeps its letters. */
const startSafe = (text: string) => text.replace(/^(\s{0,3})([-•#])(?=[\s#])/gm, '$1\\$2').replace(/^(\s{0,3}\d{1,3})([.)])(?=\s)/gm, '$1\\$2')

/** The tree back as text. Reading it again gives the same tree. */
export const writeRich = (paras: Para[]): string =>
  paras
    .map((para) => {
      if ('items' in para) return para.items.map((item, i) => (para.t === 'ul' ? '- ' : `${i + 1}. `) + writeInline(item).replace(/\s*\n\s*/g, ' ').trim()).filter((l) => !/^(-|\d+\.)$/.test(l.trim())).join('\n')
      const inside = writeInline(para.c).replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n').trim()
      if (!inside) return ''
      return para.t === 'h2' ? '## ' + inside.replace(/\n/g, ' ') : para.t === 'h3' ? '### ' + inside.replace(/\n/g, ' ') : startSafe(inside)
    })
    .filter(Boolean)
    .join('\n\n')

export const inlineHtml = (parts: Inline[]): string =>
  parts
    .map((part) => {
      if (part.t === 'text') return escapeHtml(part.v)
      if (part.t === 'br') return '<br>'
      const inside = inlineHtml(part.c)
      if (part.t !== 'a') return part.t === 'b' ? `<strong>${inside}</strong>` : `<em>${inside}</em>`
      const href = cleanHref(part.href)
      // A link that does not work loses its address and keeps its words.
      return href ? `<a href="${escapeAttr(href)}"${href.startsWith('https://') ? ' rel="noopener nofollow"' : ''}>${inside}</a>` : inside
    })
    .join('')

export const richHtml = (source: string, headings = false): string =>
  parseRich(source, headings)
    .map((para) => ('items' in para ? `<${para.t}>${para.items.map((item) => `<li>${inlineHtml(item)}</li>`).join('')}</${para.t}>` : `<${para.t}>${inlineHtml(para.c)}</${para.t}>`))
    .join('')

const plain = (parts: Inline[]): string => parts.map((p) => (p.t === 'text' ? p.v : p.t === 'br' ? '\n' : plain(p.c))).join('')
/** The words without any formatting. */
export const plainRich = (source: string): string =>
  parseRich(source)
    .map((para) => ('items' in para ? para.items.map(plain).join('\n') : plain(para.c)))
    .join('\n')

/**
 * Text that comes from a browser is untidy: “**bold **” with the space inside, two bold parts in a row, empty links. This gives the
 * tree that the same words would have after writing and reading them.
 */
export function neat(parts: Inline[], within = ''): Inline[] {
  const flat: Inline[] = []
  const put = (part: Inline) => {
    const last = flat.at(-1)
    if (part.t === 'text') {
      if (last?.t === 'text') last.v += part.v
      else if (part.v) flat.push({ ...part })
    } else if (part.t !== 'br' && last?.t === part.t && (part.t !== 'a' || (last.t === 'a' && last.href === part.href)) && 'c' in last) last.c = neat([...last.c, ...part.c], within + part.t)
    else flat.push(part)
  }
  for (const part of parts) {
    if (part.t === 'text' || part.t === 'br') {
      put(part)
      continue
    }
    // Bold inside bold is just bold, and a link holds no other link.
    const known = within.includes(part.t) || (part.t === 'a' && !cleanHref(part.href))
    const inside = neat(part.c, known ? within : within + part.t)
    if (known) {
      inside.forEach(put)
      continue
    }
    // Spaces belong beside a mark, not in it.
    let before = ''
    let after = ''
    const first = inside[0]
    if (first?.t === 'text') {
      before = /^\s*/.exec(first.v)![0]
      first.v = first.v.slice(before.length)
      if (!first.v) inside.shift()
    }
    const last = inside.at(-1)
    if (last?.t === 'text') {
      after = /\s*$/.exec(last.v)![0]
      last.v = last.v.slice(0, last.v.length - after.length)
      if (!last.v) inside.pop()
    }
    put({ t: 'text', v: before })
    if (inside.length) put({ ...part, c: inside } as Inline)
    put({ t: 'text', v: after })
  }
  return flat
}
