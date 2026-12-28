import { useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { t } from '../../app/i18n.ts'
import { Button, IconButton, TextField, cx } from '../../ui/controls.tsx'
import { Popover } from '../../ui/overlay.tsx'
import { cleanHref, neat, parseRich, richHtml, tidy, writeRich, type Inline, type Para } from '../../../shared/rich.ts'

/* ---- From what the browser holds to our own small tree. Everything that is not on the list turns into plain words ---- */

const SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|TITLE|META|LINK|HEAD|IFRAME|OBJECT|SVG|MATH)$/i
const BLOCK = /^(P|DIV|SECTION|ARTICLE|BLOCKQUOTE|TABLE|TBODY|THEAD|TR|TD|TH|FIGURE|FIGCAPTION|HEADER|FOOTER|MAIN|ASIDE|DL|DT|DD|PRE|FORM|FIELDSET|ADDRESS|CENTER)$/
const isElement = (node: Node): node is HTMLElement => node.nodeType === 1
const words = (node: Node) => tidy(node.textContent ?? '').replace(/\s+/g, ' ')

function inlineOf(node: Node, lists: HTMLElement[] = []): Inline[] {
  const out: Inline[] = []
  for (const child of node.childNodes) {
    if (child.nodeType === 3) out.push({ t: 'text', v: words(child) })
    if (!isElement(child) || SKIP.test(child.tagName)) continue
    const { tagName: tag } = child
    if (tag === 'BR') out.push({ t: 'br' })
    else if (tag === 'UL' || tag === 'OL') lists.push(child)
    else {
      let inside = inlineOf(child, lists)
      if (!inside.length) continue
      const { fontWeight, fontStyle } = child.style
      if (tag === 'A') inside = [{ t: 'a', href: (child as HTMLAnchorElement).getAttribute('href') ?? '', c: inside }]
      if (tag === 'I' || tag === 'EM' || (fontStyle === 'italic' && tag !== 'A')) inside = [{ t: 'i', c: inside }]
      if (((tag === 'B' || tag === 'STRONG') && fontWeight !== 'normal' && fontWeight !== '400') || Number(fontWeight) >= 600 || fontWeight === 'bold') inside = [{ t: 'b', c: inside }]
      out.push(...inside)
      if (BLOCK.test(tag)) out.push({ t: 'text', v: ' ' })
    }
  }
  return out
}
/** No empty space or line ends at the edges. */
function trim(parts: Inline[]): Inline[] {
  const list = neat(parts)
  while (list[0]?.t === 'br' || (list[0]?.t === 'text' && !list[0].v.trim())) list.shift()
  while (list.at(-1)?.t === 'br' || (list.at(-1)?.t === 'text' && !(list.at(-1) as { v: string }).v.trim())) list.pop()
  if (list[0]?.t === 'text') list[0].v = list[0].v.trimStart()
  const last = list.at(-1)
  if (last?.t === 'text') last.v = last.v.trimEnd()
  return list
}
const itemsOf = (list: HTMLElement): Inline[][] =>
  [...list.children].flatMap((li) => {
    if (li.tagName === 'UL' || li.tagName === 'OL') return itemsOf(li as HTMLElement)
    const deeper: HTMLElement[] = []
    const own = trim(inlineOf(li, deeper))
    return [...(own.length ? [own] : []), ...deeper.flatMap(itemsOf)]
  })

export function readDom(root: Node, headings: boolean): Para[] {
  const out: Para[] = []
  let run: Inline[] = []
  const flush = (kind: 'p' | 'h2' | 'h3' = 'p') => {
    const c = trim(run)
    run = []
    if (c.length) out.push({ t: kind, c })
  }
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) run.push({ t: 'text', v: words(child) })
      if (!isElement(child) || SKIP.test(child.tagName)) continue
      const { tagName: tag } = child
      if (tag === 'UL' || tag === 'OL') {
        flush()
        const items = itemsOf(child)
        if (items.length) out.push({ t: tag === 'UL' ? 'ul' : 'ol', items })
      } else if (/^H[1-6]$/.test(tag)) {
        flush()
        run = inlineOf(child)
        flush(!headings ? 'p' : tag === 'H1' || tag === 'H2' ? 'h2' : 'h3')
      } else if (BLOCK.test(tag)) {
        flush()
        walk(child)
        flush()
      } else {
        const holder = document.createElement('div')
        holder.append(child.cloneNode(true))
        // Google Docs wraps a whole copied text in one <b>, so look for paragraphs inside.
        if (child.querySelector('p,div,ul,ol,h1,h2,h3,h4')) (flush(), walk(child), flush())
        else run.push(...inlineOf(holder))
      }
    }
  }
  walk(root)
  flush()
  return out
}

type Props = { label: string; value: string; onChange: (value: string) => void; onLeave?: () => void; hint?: string; headings?: boolean; example?: string; max: number; small?: boolean; className?: string }

/** Text with headings, lists, bold, italic and links. Looks finished while you write; what is saved is our own simple form. */
export function RichField({ label, value, onChange, hint, headings = false, example, max, small, className }: Props) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const written = useRef<string | null>(null)
  const [on, setOn] = useState<{ b?: boolean; i?: boolean; h2?: boolean; h3?: boolean; ul?: boolean; ol?: boolean; a?: boolean }>({})
  const [near, setNear] = useState(false)
  const [linking, setLinking] = useState<{ anchor: HTMLElement; range: Range; href: string } | null>(null)

  // Only replaces what stands there when the text changed somewhere else, for example through Undo.
  useLayoutEffect(() => {
    if (!box.current || written.current === value) return
    written.current = value
    box.current.innerHTML = richHtml(value, headings)
  }, [value, headings])

  const read = () => {
    const text = writeRich(readDom(box.current!, headings))
    if (text === written.current) return
    written.current = text
    onChange(text)
  }
  const look = () => {
    const selection = getSelection()
    if (!selection?.anchorNode || !box.current?.contains(selection.anchorNode)) return
    const above = (tags: RegExp) => {
      for (let node: Node | null = selection.anchorNode; node && node !== box.current; node = node.parentNode) if (tags.test(node.nodeName)) return true
      return false
    }
    setOn({ b: above(/^(B|STRONG)$/), i: above(/^(I|EM)$/), h2: above(/^H2$/), h3: above(/^H3$/), ul: above(/^UL$/), ol: above(/^OL$/), a: above(/^A$/) })
  }
  useEffect(() => {
    document.addEventListener('selectionchange', look)
    return () => document.removeEventListener('selectionchange', look)
  })

  const run = (command: string, argument?: string) => {
    box.current!.focus()
    document.execCommand('styleWithCSS', false, 'false')
    document.execCommand(command, false, argument)
    look()
    read()
  }
  const heading = (tag: 'h2' | 'h3') => run('formatBlock', on[tag] ? 'p' : tag)
  const startLink = (anchor: HTMLElement) => {
    const selection = getSelection()
    if (!selection?.rangeCount || !box.current?.contains(selection.anchorNode)) {
      box.current!.focus()
      return
    }
    const link = (selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode!.parentElement)?.closest('a')
    const range = selection.getRangeAt(0).cloneRange()
    if (link && range.collapsed) range.selectNodeContents(link)
    setLinking({ anchor, range, href: link?.getAttribute('href') ?? '' })
  }
  const setLink = (href: string) => {
    if (!linking) return
    const { range } = linking
    setLinking(null)
    box.current!.focus()
    const selection = getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    if (!href) return run('unlink')
    if (range.collapsed) return run('insertHTML', richHtml(`[${href.replace(/^https:\/\//, '').replace(/[[\]\\]/g, '')}](${href})`).replace(/^<p>|<\/p>$/g, ''))
    run('createLink', href)
  }
  const paste = (event: ClipboardEvent) => {
    event.preventDefault()
    const html = event.clipboardData.getData('text/html')
    const text = event.clipboardData.getData('text/plain')
    // A detached document: nothing in it loads or runs.
    const paras = html ? readDom(new DOMParser().parseFromString(html, 'text/html').body, headings) : text.split(/\n{2,}/).map((p): Para => ({ t: 'p', c: trim(p.split('\n').flatMap((l, i): Inline[] => [...(i ? [{ t: 'br' } as const] : []), { t: 'text', v: tidy(l) }])) })).filter((p) => 'c' in p && p.c.length)
    if (!paras.length) return
    const safe = richHtml(writeRich(paras), headings)
    const single = paras.length === 1 && paras[0].t === 'p'
    run('insertHTML', single ? safe.replace(/^<p>|<\/p>$/g, '') : safe)
  }
  const keys = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'k') {
      event.preventDefault()
      startLink(box.current!)
    }
    // The browser would underline or insert its own formats.
    if (key === 'u') event.preventDefault()
  }

  const long = [...value].length
  const tool = (icon: Parameters<typeof IconButton>[0]['icon'] | string, name: string, pressed: boolean | undefined, act: (anchor: HTMLElement) => void) => (
    <button type="button" className={cx('pg-mark', typeof icon === 'string' && icon.length < 3 && `is-${icon.toLowerCase()}`)} aria-label={name} title={name} aria-pressed={!!pressed} onPointerDown={(e) => e.preventDefault()} onClick={(e) => act(e.currentTarget)}>
      {icon === 'ul' ? <Bullets /> : icon === 'ol' ? <Numbers /> : icon === 'link' ? <Chain /> : icon}
    </button>
  )
  return (
    <div className={cx('field', className)} onFocus={() => setNear(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setNear(false)}>
      <span className="label" id={id}>
        {label}
        {long > max * 0.85 && <em className={long > max ? 't-red' : undefined}>{`${long} / ${max}`}</em>}
      </span>
      <div className={cx('pg-rich', small && 'is-small', near && 'is-near')}>
        <div
          ref={box}
          className="pg-text"
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-labelledby={id}
          data-empty={!value || undefined}
          data-example={example}
          spellCheck
          onInput={read}
          onPaste={paste}
          onDrop={(e) => e.preventDefault()}
          onKeyDown={keys}
          onFocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
        />
        <div className="pg-marks" role="toolbar" aria-label={t('Format')}>
          {tool('B', t('Bold'), on.b, () => run('bold'))}
          {tool('I', t('Italic'), on.i, () => run('italic'))}
          {headings && tool('H1', t('Heading'), on.h2, () => heading('h2'))}
          {headings && tool('H2', t('Small heading'), on.h3, () => heading('h3'))}
          {tool('ul', t('Bullets'), on.ul, () => run('insertUnorderedList'))}
          {tool('ol', t('Numbers'), on.ol, () => run('insertOrderedList'))}
          {tool('link', t('Link'), on.a, startLink)}
        </div>
      </div>
      {hint && <span className="hint">{hint}</span>}
      {linking && <LinkBox anchor={linking.anchor} href={linking.href} done={setLink} close={() => setLinking(null)} />}
    </div>
  )
}

function LinkBox({ anchor, href: first, done, close }: { anchor: HTMLElement; href: string; done: (href: string) => void; close: () => void }) {
  const [href, setHref] = useState(first)
  // People paste “zerofoods.id/lab-tests” too.
  const full = /^(https?:\/\/|\/|#)/i.test(href.trim()) || !href.trim() ? href.trim().replace(/^http:\/\//i, 'https://') : `https://${href.trim()}`
  const good = cleanHref(full)
  return (
    <Popover anchor={anchor} close={close} label={t('Link')}>
      <form
        className="pg-link"
        onSubmit={(e) => {
          e.preventDefault()
          if (good) done(good)
        }}
      >
        <TextField label={t('Where does it lead?')} value={href} onChange={setHref} autoFocus placeholder="https://" inputMode="url" wrong={href.trim() && !good ? t('This link does not look right. Start it with https://') : null} hint={t('For a place on our own website you can write /lab-tests/')} />
        <div className="row">
          {first && <Button small onClick={() => done('')}>{t('Remove the link')}</Button>}
          <Button small kind="main" type="submit" className="push" disabled={!good}>{t('Set the link')}</Button>
        </div>
      </form>
    </Popover>
  )
}

const draw = (d: string) => (
  <svg viewBox="0 0 24 24" className="ic" aria-hidden="true">
    <path d={d} />
  </svg>
)
const Bullets = () => draw('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01')
const Numbers = () => draw('M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M4 14.5c.3-1.7 2.8-1.6 2.8.1 0 1-2.8 2.2-2.8 3.4h3')
const Chain = () => draw('M10 14l4-4M8.5 11.5 7 13a3 3 0 0 0 4.2 4.2l1.5-1.5M15.5 12.5 17 11a3 3 0 0 0-4.2-4.2l-1.5 1.5')

/** For compare and history: the words without any format. */
export const wordsOfRich = (value: string) =>
  parseRich(value)
    .map((para) => ('items' in para ? para.items.map(flat).join(' · ') : flat(para.c)))
    .join('\n')
const flat = (parts: Inline[]): string => parts.map((p) => (p.t === 'text' ? p.v : p.t === 'br' ? ' ' : flat(p.c))).join('')
