import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { t } from '../../app/i18n.ts'
import { Button, Field, IconButton, Segmented, Select, TextArea, TextField, cx, type Option } from '../../ui/controls.tsx'
import { Dialog, MoreMenu, usePhone } from '../../ui/overlay.tsx'
import { Icon, type IconName } from '../../ui/icons.tsx'
import { PublicField } from '../../ui/public.tsx'
import {
  BLOCKS, EMPTY_BLOCK, LIMITS, MOST_BLOCKS, SITE_PLACES, blockRule, blockTitle, marketplaceOf, newBlock, newBlockId, newButton, phoneOf, productsFor, siteOf, youtubeId,
  type Block, type BlockField, type BlockType, type ButtonKind, type Item, type PageButton, type PageDoc, type Picture,
} from '../../../shared/pages.ts'
import { toHref } from '../../../shared/rich.ts'
import { useDesk } from './desk.ts'
import { TooLong, limit, sayIssue } from './limit.tsx'
import { PictureField, PicturesField } from './pictures.tsx'
import { RichField } from './rich.tsx'

export type Change = (next: (doc: PageDoc) => PageDoc, key?: string) => void
export const DETAILS = 'head'

/* ---- The fields of one block. They come from the same description as the checks and the guide for agents ---- */

export function BlockForm({ block, change }: { block: Block; change: Change }) {
  const { issues } = useDesk()
  const value = block as unknown as Record<string, any>
  // An empty form says by itself that it is empty, and a text that is too long says so at its field.
  const own = issues.filter((i) => i.block === block.id && i.message !== EMPTY_BLOCK && !i.long)
  const put = (patch: Record<string, unknown>, typing = false) =>
    change((doc) => ({ ...doc, blocks: doc.blocks.map((b) => (b.id === block.id ? ({ ...b, ...patch } as Block) : b)) }), typing ? `${block.id}.${Object.keys(patch).join()}` : undefined)
  return (
    <div className="pg-form">
      {own.map((issue, i) => (
        <p key={i} className={cx('pg-issue', issue.level === 'block' && 'is-stop')}>
          <Icon name={issue.level === 'block' ? 'alert' : 'info'} />
          {sayIssue(issue)}
        </p>
      ))}
      {blockRule(block.type)!.fields.map((field) => (
        <One key={field.key} field={field} value={value[field.key]} block={block} set={(next, typing) => put({ [field.key]: next }, typing)} put={put} />
      ))}
    </div>
  )
}

function One({ field, value, block, set, put }: { field: BlockField; value: any; block: Block; set: (next: unknown, typing?: boolean) => void; put: (patch: Record<string, unknown>, typing?: boolean) => void }) {
  const label = t(field.label)
  const hint = field.hint && t(field.hint)
  switch (field.kind) {
    case 'line':
      return <PublicField label={label} value={value} onChange={(v) => set(v, true)} placeholder={field.example} hint={hint} {...limit(value, field.max)} />
    case 'rich':
      return <RichField label={label} value={value} onChange={(v) => set(v, true)} max={field.max} headings={block.type === 'text'} example={field.example} hint={hint} />
    case 'picture':
      return <PictureField label={label} value={value} onChange={set} />
    case 'pictures':
      return (
        <PicturesField label={label} value={value as Picture[]} max={field.max} onChange={set}>
          <TooLong block={block.id} fields={[field.key]} />
        </PicturesField>
      )
    case 'side':
      return (
        <div className="field">
          <span className="label">{label}</span>
          <Segmented label={label} value={value as 'left' | 'right'} onChange={set} options={[{ value: 'left', label: t('Left') }, { value: 'right', label: t('Right') }]} className="pg-low" />
        </div>
      )
    case 'items':
      return <ItemsField field={field} value={value} set={set} plain={block.type !== 'faq'} />
    case 'buttons':
      return <ButtonsField label={label} max={field.max} value={value} set={set} />
    case 'products':
      return <ProductsField label={label} max={field.max} value={value} set={set} />
    case 'video':
      return <LinkField label={label} value={value} placeholder="https://youtu.be/…" read={youtubeId} show={(id) => `https://youtu.be/${id}`} wrong={t('This is not a link to a YouTube video.')} set={set} />
    case 'url':
      return <LinkField label={label} value={value} placeholder="https://" read={toHref} wrong={t('This link does not look right. Start it with https://')} long={limit(value, field.max).wrong} hint={hint} set={set} />
    case 'columns':
      return null
    case 'rows':
      return block.type === 'compare' ? (
        <CompareField columns={block.columns} rows={block.rows} maxColumns={4} maxRows={field.max} set={(columns, rows, typing) => put({ columns, rows }, typing)}>
          <TooLong block={block.id} fields={['columns', 'rows']} />
        </CompareField>
      ) : null
  }
}

/** What somebody writes goes into the page with every letter, so closing the form loses nothing. `read` makes a link of it, and what is none stays as it is. */
function LinkField({ label, value, placeholder, read, show = (link) => link, wrong, long, hint, set }: { label: string; value: string; placeholder: string; read: (text: string) => string; show?: (link: string) => string; wrong: string; long?: string | null; hint?: string; set: (value: string, typing: boolean) => void }) {
  const [text, setText] = useState(read(value) ? show(value) : value)
  const [left, setLeft] = useState(true)
  const meant = (text: string) => read(text) || text.trim()
  // Undo or another version brought another link.
  useEffect(() => {
    if (meant(text) !== meant(value)) setText(read(value) ? show(value) : value)
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <TextField
      label={label}
      value={text}
      placeholder={placeholder}
      inputMode="url"
      hint={hint}
      wrong={left && text.trim() && !read(text) ? wrong : long}
      onChange={(v) => {
        setText(v)
        setLeft(false)
        if (meant(v) !== value) set(meant(v), true)
      }}
      onBlur={() => setLeft(true)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

/** Moves one entry of a list. */
const moved = <T,>(list: T[], from: number, to: number) => {
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
const Tools = ({ i, n, move, drop }: { i: number; n: number; move: (to: number) => void; drop: () => void }) => (
  <>
    <IconButton icon="up" label={t('Move up')} bare small disabled={!i} onClick={() => move(i - 1)} />
    <IconButton icon="down" label={t('Move down')} bare small disabled={i === n - 1} onClick={() => move(i + 1)} />
    <IconButton icon="trash" label={t('Delete')} bare small onClick={drop} />
  </>
)

function ItemsField({ field, value, set }: { field: BlockField; value: Item[]; set: (next: Item[], typing?: boolean) => void; plain: boolean }) {
  const names = field.names!
  const [example, exampleText] = (field.example ?? '|').split('|')
  const put = (i: number, patch: Partial<Item>) => set(value.map((item, n) => (n === i ? { ...item, ...patch } : item)), true)
  return (
    <div className="field">
      {value.map((item, i) => (
        <div className="pg-item" key={i}>
          <header>
            <strong>{t(names.one, { n: i + 1 })}</strong>
            <Tools i={i} n={value.length} move={(to) => set(moved(value, i, to))} drop={() => set(value.filter((_, n) => n !== i))} />
          </header>
          <PublicField label={t(names.title)} value={item.title} placeholder={example} onChange={(title) => put(i, { title })} {...limit(item.title, LIMITS.itemTitle)} />
          <RichField label={t(names.text)} value={item.text} max={LIMITS.itemText} small example={exampleText} onChange={(text) => put(i, { text })} />
        </div>
      ))}
      {value.length < field.max && (
        <Button small icon="plus" className="pg-add-item" onClick={() => set([...value, { title: '', text: '' }])}>
          {t(names.add)}
        </Button>
      )}
    </div>
  )
}

const BUTTON_WORDS: Record<ButtonKind, { name: string; what: string }> = {
  product: { name: 'A product of our shop', what: 'Which product?' },
  link: { name: 'A campaign link', what: 'Which link?' },
  marketplace: { name: 'Shopee, Tokopedia, TikTok Shop…', what: 'Address of the product there' },
  whatsapp: { name: 'WhatsApp', what: 'Phone number' },
  page: { name: 'Another page or article', what: 'Which page?' },
  website: { name: 'A place on our website', what: 'Which place?' },
}
const LABELS: Record<ButtonKind, string> = { product: 'Tambah ke keranjang', link: 'Beli sekarang', marketplace: 'Beli di Shopee', whatsapp: 'Tanya lewat WhatsApp', page: 'Baca selengkapnya', website: 'Lihat selengkapnya' }

function ButtonsField({ label, max, value, set }: { label: string; max: number; value: PageButton[]; set: (next: PageButton[], typing?: boolean) => void }) {
  const { id, brand, choices } = useDesk()
  const put = (i: number, patch: Partial<PageButton>, typing = false) => set(value.map((b, n) => (n === i ? { ...b, ...patch } : b)), typing)
  const place = (b: PageButton, i: number) => {
    const words = t(BUTTON_WORDS[b.kind].what)
    const pick = (options: Option[], none: string) => <Select label={words} value={b.value} onChange={(v) => put(i, { value: v })} empty={options.length ? t('Choose') : none} options={options} />
    switch (b.kind) {
      case 'product':
        return pick(productsFor(brand).map((p) => ({ value: p.key, label: p.name })), '')
      case 'link':
        return pick((choices?.links ?? []).filter((l) => l.active || l.id === b.value).map((l) => ({ value: l.id, label: l.label, group: l.campaign })), t('No campaign links yet'))
      case 'page':
        return pick((choices?.pages ?? []).filter((p) => p.id !== id).map((p) => ({ value: p.id, label: p.online ? p.title : t('{title} (not online)', { title: p.title || t('Untitled') }), group: p.kind === 'article' ? t('Articles') : t('Landing pages') })), t('No other pages yet'))
      case 'website':
        return pick(SITE_PLACES[siteOf(brand)].map((p) => ({ value: p.path, label: t(p.name) })), '')
      case 'marketplace': {
        const wrong = b.value && !marketplaceOf(b.value) ? t('This is not an address at Shopee, Tokopedia, TikTok Shop, Lazada or Blibli.') : null
        return <TextField label={words} value={b.value} inputMode="url" placeholder="https://shopee.co.id/…" onChange={(v) => put(i, { value: v }, true)} wrong={wrong ?? limit(b.value, LIMITS.value).wrong} />
      }
      case 'whatsapp':
        return (
          <>
            <TextField label={words} value={b.value} inputMode="tel" placeholder="0812 3456 7890" onChange={(v) => put(i, { value: v }, true)} wrong={b.value.replace(/\D/g, '').length > 6 && !phoneOf(b.value) ? t('This does not look like a phone number.') : null} />
            <TextArea label={t('Message that is already written')} value={b.message} placeholder="Halo, saya mau tanya tentang…" onChange={(v) => put(i, { message: v }, true)} rows={2} {...limit(b.message, LIMITS.message)} />
          </>
        )
    }
  }
  return (
    <div className="field">
      <span className="label">{label}</span>
      {value.map((b, i) => (
        <div className="pg-item" key={i}>
          <header>
            <strong>{b.label || t('Button {n}', { n: i + 1 })}</strong>
            <Tools i={i} n={value.length} move={(to) => set(moved(value, i, to))} drop={() => set(value.filter((_, n) => n !== i))} />
          </header>
          <PublicField label={t('What it says')} value={b.label} placeholder={LABELS[b.kind]} onChange={(v) => put(i, { label: v }, true)} {...limit(b.label, LIMITS.label)} />
          <Select
            label={t('Where it leads')}
            value={b.kind}
            onChange={(kind) => put(i, { kind: kind as ButtonKind, value: '', message: '' })}
            options={(Object.keys(BUTTON_WORDS) as ButtonKind[]).map((kind) => ({ value: kind, label: t(BUTTON_WORDS[kind].name) }))}
          />
          {place(b, i)}
        </div>
      ))}
      {value.length < max && (
        <Button small icon="plus" className="pg-add-item" onClick={() => set([...value, newButton()])}>
          {t('Add a button')}
        </Button>
      )}
    </div>
  )
}

function ProductsField({ label, max, value, set }: { label: string; max: number; value: string[]; set: (next: string[]) => void }) {
  const { brand } = useDesk()
  const all = productsFor(brand)
  return (
    <Field label={label} hint={t('Pictures and prices come from the shop, so they are always right.')}>
      {(props) => (
        <div className="chips" role="group" {...props}>
          {all.map((p) => {
            const place = value.indexOf(p.key)
            return (
              <button key={p.key} type="button" className="chip" aria-pressed={place >= 0} disabled={place < 0 && value.length >= max} onClick={() => set(place >= 0 ? value.filter((k) => k !== p.key) : [...value, p.key])}>
                {place >= 0 && <b>{place + 1}</b>}
                {p.name}
              </button>
            )
          })}
        </div>
      )}
    </Field>
  )
}

function CompareField({ columns, rows, maxColumns, maxRows, set, children }: { columns: string[]; rows: { label: string; cells: string[] }[]; maxColumns: number; maxRows: number; set: (columns: string[], rows: { label: string; cells: string[] }[], typing?: boolean) => void; children: ReactNode }) {
  const cell = (r: number, c: number) => rows[r].cells[c] ?? ''
  return (
    <div className="field">
      <span className="label">{t('Table')}</span>
      <div className="pg-compare">
        <table>
          <thead>
            <tr>
              <th />
              {columns.map((c, i) => (
                <th key={i}>
                  <Cell value={c} max={LIMITS.column} label={t('Column {n}', { n: i + 1 })} hint={t('Column {n}', { n: i + 1 })} onChange={(v) => set(columns.map((x, n) => (n === i ? v : x)), rows, true)} />
                  {columns.length > 1 && <IconButton icon="close" label={t('Delete this column')} bare small onClick={() => set(columns.filter((_, n) => n !== i), rows.map((r) => ({ ...r, cells: r.cells.filter((_, n) => n !== i) })))} />}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <th>
                  <Cell value={row.label} max={LIMITS.row} label={t('Row {n}', { n: r + 1 })} hint={t('Row {n}', { n: r + 1 })} onChange={(v) => set(columns, rows.map((x, n) => (n === r ? { ...x, label: v } : x)), true)} />
                  <IconButton icon="close" label={t('Delete this row')} bare small onClick={() => set(columns, rows.filter((_, n) => n !== r))} />
                </th>
                {columns.map((_, c) => (
                  <td key={c}>
                    <Cell value={cell(r, c)} max={LIMITS.cell} label={`${row.label || t('Row {n}', { n: r + 1 })}, ${columns[c] || t('Column {n}', { n: c + 1 })}`} onChange={(v) => set(columns, rows.map((x, n) => (n === r ? { ...x, cells: columns.map((_, i) => (i === c ? v : (x.cells[i] ?? ''))) } : x)), true)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {children}
      <div className="row tight">
        {rows.length < maxRows && <Button small icon="plus" onClick={() => set(columns, [...rows, { label: '', cells: columns.map(() => '') }])}>{t('Row')}</Button>}
        {columns.length < maxColumns && <Button small icon="plus" onClick={() => set([...columns, ''], rows.map((r) => ({ ...r, cells: [...r.cells, ''] })))}>{t('Column')}</Button>}
      </div>
    </div>
  )
}

/** One line of text that wraps instead of being cut. A hidden copy of the text gives the height, so this works in every browser. */
function Cell({ value, max, label, hint, onChange }: { value: string; max: number; label: string; hint?: string; onChange: (value: string) => void }) {
  return (
    <div className="pg-square" data-text={value || hint || ''}>
      <textarea rows={1} value={value} aria-label={label} aria-invalid={!!limit(value, max).wrong || undefined} placeholder={hint} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, ' '))} />
    </div>
  )
}

/* ---- The list of blocks ---- */

type ListProps = {
  doc: PageDoc
  open: string | null
  onOpen: (id: string | null) => void
  change: Change
  /** The preview follows a block that moved. */
  show: (id: string) => void
  /** Asks before the first change to an approved page. Returns false when it must wait. */
  may: () => boolean
  readOnly: boolean
  /** On phones a block opens in a sheet instead of unfolding. */
  folded?: boolean
  details: ReactNode
}

export function BlockList({ doc, open, onOpen, change, show, may, readOnly, folded, details }: ListProps) {
  const { kind, issues } = useDesk()
  const [adding, setAdding] = useState<number | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<{ id: string; from: number; to: number; dy: number; height: number } | null>(null)
  const rects = useRef<{ top: number; height: number }[]>([])
  const phone = usePhone()

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= doc.blocks.length || !may()) return
    change((d) => ({ ...d, blocks: moved(d.blocks, from, to) }))
    show(doc.blocks[from].id)
  }
  // The server refuses a page with more, and everything else on it as well.
  const full = doc.blocks.length >= MOST_BLOCKS && { disabled: true, note: t('A page has {n} blocks at most.', { n: MOST_BLOCKS }) }
  const copy = (i: number) => {
    if (!may()) return
    const twin = { ...structuredClone(doc.blocks[i]), id: newBlockId() } as Block
    change((d) => ({ ...d, blocks: [...d.blocks.slice(0, i + 1), twin, ...d.blocks.slice(i + 1)] }))
    onOpen(twin.id)
  }
  const drop = (i: number) => {
    if (!may()) return
    if (open === doc.blocks[i].id) onOpen(null)
    change((d) => ({ ...d, blocks: d.blocks.filter((_, n) => n !== i) }))
  }
  const add = (type: BlockType) => {
    const at = adding ?? doc.blocks.length
    setAdding(null)
    const block = newBlock(type) as unknown as Block
    change((d) => ({ ...d, blocks: [...d.blocks.slice(0, at), block, ...d.blocks.slice(at)] }))
    onOpen(block.id)
  }

  // Dragging works with a mouse and a finger alike. The others make room, and the page changes once, when it is let go.
  const grab = (event: PointerEvent<HTMLButtonElement>, i: number) => {
    if (event.button || readOnly || !may()) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    rects.current = [...list.current!.querySelectorAll<HTMLElement>(':scope > li[data-id]')].map((row) => ({ top: row.offsetTop, height: row.offsetHeight }))
    const start = event.clientY
    const scroller = list.current!.closest<HTMLElement>('[data-scroll]')
    const scrolled = scroller?.scrollTop ?? 0
    const own = rects.current[i]
    setDrag({ id: doc.blocks[i].id, from: i, to: i, dy: 0, height: own.height })
    const target = event.currentTarget
    let to = i
    const go = (e: globalThis.PointerEvent) => {
      if (scroller) {
        const box = scroller.getBoundingClientRect()
        if (e.clientY < box.top + 50) scroller.scrollTop -= 12
        if (e.clientY > box.bottom - 50) scroller.scrollTop += 12
      }
      const dy = e.clientY - start + ((scroller?.scrollTop ?? 0) - scrolled)
      const middle = own.top + own.height / 2 + dy
      to = rects.current.reduce((n, r, k) => (k !== i && middle > r.top + r.height / 2 ? n + 1 : n), 0)
      setDrag({ id: doc.blocks[i].id, from: i, to, dy, height: own.height })
    }
    const end = (e: globalThis.PointerEvent) => {
      target.removeEventListener('pointermove', go)
      target.removeEventListener('pointerup', end)
      target.removeEventListener('pointercancel', end)
      setDrag(null)
      if (e.type === 'pointerup') move(i, to)
    }
    target.addEventListener('pointermove', go)
    target.addEventListener('pointerup', end)
    target.addEventListener('pointercancel', end)
  }
  const shift = (i: number) => {
    if (!drag) return undefined
    if (i === drag.from) return { transform: `translateY(${drag.dy}px)` }
    const gap = drag.height + 6
    if (i > drag.from && i <= drag.to) return { transform: `translateY(${-gap}px)` }
    if (i < drag.from && i >= drag.to) return { transform: `translateY(${gap}px)` }
    return undefined
  }
  const arrows = (event: KeyboardEvent, i: number) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    move(i, i + (event.key === 'ArrowUp' ? -1 : 1))
  }
  const worst = (id: string) => {
    const own = issues.filter((i) => i.block === id)
    return own.some((i) => i.level === 'block') ? 'is-red' : own.length ? 'is-amber' : ''
  }

  // The open block scrolls into view when somebody pressed it in the preview.
  useEffect(() => {
    if (!open || folded) return
    const row = list.current?.querySelector<HTMLElement>(`[data-id="${open}"]`)
    const scroller = row?.closest<HTMLElement>('[data-scroll]')
    if (!row || !scroller) return
    const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    if (top < 0 || top > scroller.clientHeight * 0.55) scroller.scrollTo({ top: scroller.scrollTop + top - 14, behavior: 'smooth' })
  }, [open, folded])

  const headIssues = issues.filter((i) => !i.block && ['title', 'summary', 'topic', 'author'].includes(i.field ?? ''))
  return (
    <>
      <ol className={cx('pg-blocks', drag && 'is-dragging')} ref={list}>
        <li className={cx('pg-block', open === DETAILS && !folded && 'is-open')} data-id-head>
          <div className="pg-block-head">
            <span className="pg-grip" aria-hidden="true"><Icon name="pages" /></span>
            <button type="button" className="pg-block-name" aria-expanded={open === DETAILS} onClick={() => onOpen(open === DETAILS && !folded ? null : DETAILS)}>
              <strong>{kind === 'article' ? t('Title and summary') : t('Name and description')}</strong>
              <span className="clip">{doc.title || t('Not written yet')}</span>
            </button>
            {headIssues.length > 0 && <span className={cx('dot', headIssues.some((i) => i.level === 'block') ? 'is-red' : 'is-amber')} />}
          </div>
          {open === DETAILS && !folded && details}
        </li>
        {doc.blocks.map((block, i) => {
          const rule = blockRule(block.type)!
          const mine = open === block.id && !folded
          const title = blockTitle(block)
          return (
            <li key={block.id} data-id={block.id} className={cx('pg-block', mine && 'is-open', drag?.id === block.id && 'is-held')} style={shift(i)}>
              <div className="pg-block-head">
                {readOnly ? (
                  <span className="pg-grip" aria-hidden="true"><Icon name={rule.icon as IconName} /></span>
                ) : (
                  <button type="button" className="pg-grip" aria-label={t('Move “{name}”. Use the arrow keys, or drag.', { name: t(rule.name) })} title={t('Drag to move')} onPointerDown={(e) => grab(e, i)} onKeyDown={(e) => arrows(e, i)}>
                    <Icon name={rule.icon as IconName} />
                    <Icon name="grip" />
                  </button>
                )}
                <button type="button" className="pg-block-name" aria-expanded={mine} onClick={() => onOpen(mine ? null : block.id)}>
                  <strong>{t(rule.name)}</strong>
                  <span className="clip">{title && title !== rule.name ? title : t('Still empty')}</span>
                </button>
                {worst(block.id) && <span className={cx('dot', worst(block.id))} title={t('Something to check here')} />}
                {!readOnly && (
                  <MoreMenu
                    small
                    bare
                    label={t('More for “{name}”', { name: t(rule.name) })}
                    items={[
                      { label: t('Add a block above'), icon: 'plus', ...full, onClick: () => may() && setAdding(i) },
                      { label: t('Add a block below'), icon: 'plus', ...full, onClick: () => may() && setAdding(i + 1) },
                      'line',
                      { label: t('Move up'), icon: 'up', disabled: i === 0, onClick: () => move(i, i - 1) },
                      { label: t('Move down'), icon: 'down', disabled: i === doc.blocks.length - 1, onClick: () => move(i, i + 1) },
                      { label: t('Duplicate'), icon: 'copy', ...full, onClick: () => copy(i) },
                      'line',
                      { label: t('Delete'), icon: 'trash', danger: true, onClick: () => drop(i) },
                    ]}
                  />
                )}
              </div>
              {mine && <BlockForm block={block} change={change} />}
            </li>
          )
        })}
      </ol>
      {!readOnly && doc.blocks.length < MOST_BLOCKS && (
        <button type="button" className="pg-add" onClick={() => may() && setAdding(doc.blocks.length)}>
          <Icon name="plus" />
          {t('Add a block')}
        </button>
      )}
      {adding !== null && <BlockPalette kind={kind} phone={phone} hero={doc.blocks.some((b) => b.type === 'hero')} pick={add} close={() => setAdding(null)} />}
    </>
  )
}

function BlockPalette({ kind, pick, close, hero }: { kind: 'landing' | 'article'; phone: boolean; hero: boolean; pick: (type: BlockType) => void; close: () => void }) {
  return (
    <Dialog title={t('Add a block')} size="wide" close={close}>
      <div className="pg-palette">
        {BLOCKS.filter((b) => b.kinds.includes(kind) && !(b.type === 'hero' && hero)).map((b) => (
          <button key={b.type} type="button" onClick={() => pick(b.type)}>
            <i><Icon name={b.icon as IconName} /></i>
            <span>
              <strong>{t(b.name)}</strong>
              <small>{t(b.about)}</small>
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}
