import { BRANDS, type BrandId } from './brands.ts'
import { marksIn } from './marks.ts'
import { cleanHref, escapeAttr, escapeHtml, parseRich, plainRich, richHtml, tidy, toHref, type Inline } from './rich.ts'
import type { Stamp } from './types.ts'

/**
 * Landing pages and articles are lists of blocks, never HTML. This file knows the blocks, checks them, and turns them into the
 * one kind of HTML that the websites accept (docs/CONTRACTS.md, section 2). The editor's preview and the public feed use the same
 * code, so what a reviewer sees is what goes online.
 */

/* ---- Websites ---- */

export type SiteId = 'zero' | 'jenang-gemi'
/** ZERO and ZFIT share zerofoods.id, so they also share its addresses. */
export const SITE_BRANDS: Record<SiteId, BrandId[]> = { zero: ['zero', 'zfit'], 'jenang-gemi': ['jenang-gemi'] }
export const siteOf = (brand: BrandId): SiteId => (brand === 'jenang-gemi' ? 'jenang-gemi' : 'zero')
export const isSite = (value: unknown): value is SiteId => value === 'zero' || value === 'jenang-gemi'

export type Product = { key: string; name: string; brand: BrandId }
/** The keys are the ones that each shop uses itself. Names here are for the editor; the shop shows its own names and prices. */
export const PRODUCTS: Record<SiteId, Product[]> = {
  zero: [
    { key: 'syrup', name: 'ZERO Syrup', brand: 'zero' },
    { key: 'drops', name: 'ZERO Drops', brand: 'zero' },
    { key: 'mapleTopping', name: 'ZERO Maple Topping', brand: 'zero' },
    { key: 'zfitFiberSyrup', name: 'ZFIT Fiber Syrup', brand: 'zfit' },
    { key: 'zfitAcvs', name: 'ZFIT ACVS', brand: 'zfit' },
  ],
  'jenang-gemi': [
    { key: 'bubur', name: 'Jenang Gemi Bubur', brand: 'jenang-gemi' },
    { key: 'jamu', name: 'Jenang Gemi Jamu', brand: 'jenang-gemi' },
  ],
}
/** Everything that the shop of this brand sells, with the brand's own products first. */
export const productsFor = (brand: BrandId): Product[] => [...PRODUCTS[siteOf(brand)]].sort((a, b) => Number(b.brand === brand) - Number(a.brand === brand))

/** Places on each website that a page can point to. Other addresses work too, but nobody has checked them. */
export const SITE_PLACES: Record<SiteId, { path: string; name: string }[]> = {
  zero: [
    { path: '/', name: 'Home' },
    { path: '/catalog/', name: 'Catalog' },
    { path: '/zero-syrup/', name: 'ZERO Syrup' },
    { path: '/zero-drops/', name: 'ZERO Drops' },
    { path: '/zero-maple-topping/', name: 'ZERO Maple Topping' },
    { path: '/zfit/', name: 'ZFIT' },
    { path: '/articles/', name: 'Articles' },
    { path: '/lab-tests/', name: 'Lab tests' },
    { path: '/about-zero/', name: 'About ZERO' },
  ],
  'jenang-gemi': [
    { path: '/', name: 'Home' },
    { path: '/bubur.html', name: 'Jenang Gemi Bubur' },
    { path: '/jamu.html', name: 'Jenang Gemi Jamu' },
    { path: '/artikel/', name: 'Articles' },
    { path: '/faq.html', name: 'FAQ' },
    { path: '/about.html', name: 'About Jenang Gemi' },
    { path: '/program-kemitraan.html', name: 'Partnership' },
  ],
}

/** The four fixed topics of zerofoods.id. They are part of the address of an article. */
export const TOPICS = [
  { id: 'healthy-eating', name: 'Healthy eating' },
  { id: 'keeping-fit', name: 'Keeping fit' },
  { id: 'losing-weight', name: 'Losing weight' },
  { id: 'diabetes-remission', name: 'Diabetes remission' },
] as const
export const hasTopics = (brand: BrandId) => siteOf(brand) === 'zero'

const MARKETPLACES: { id: string; name: string; hosts: string[] }[] = [
  { id: 'shopee', name: 'Shopee', hosts: ['shopee.co.id', 'shope.ee', 'id.shp.ee'] },
  { id: 'tokopedia', name: 'Tokopedia', hosts: ['tokopedia.com', 'tokopedia.link', 'tk.tokopedia.com'] },
  { id: 'tiktok', name: 'TikTok Shop', hosts: ['tiktok.com', 'shop-id.tokopedia.com', 'vt.tiktok.com'] },
  { id: 'lazada', name: 'Lazada', hosts: ['lazada.co.id', 's.lazada.co.id'] },
  { id: 'blibli', name: 'Blibli', hosts: ['blibli.com'] },
]
export function marketplaceOf(address: string): { id: string; name: string } | null {
  try {
    const host = new URL(address).hostname.replace(/^www\./, '')
    return MARKETPLACES.find((m) => m.hosts.some((h) => host === h || host.endsWith('.' + h))) ?? null
  } catch {
    return null
  }
}

/* ---- What a page is ---- */

export type PageKind = 'landing' | 'article'
export const KINDS: { id: PageKind; name: string }[] = [
  { id: 'landing', name: 'Landing page' },
  { id: 'article', name: 'Article' },
]
export type PageStatus = 'draft' | 'review' | 'sent_back' | 'approved'
/** The one word that lists show. `live` is only used when the newest version is the one that is online. */
export type PageBoard = 'review' | 'sent_back' | 'approved' | 'draft' | 'live'
export const PAGE_BOARD: { id: PageBoard; label: string }[] = [
  { id: 'review', label: 'To review' },
  { id: 'sent_back', label: 'Sent back' },
  { id: 'approved', label: 'Approved' },
  { id: 'draft', label: 'Drafts' },
  { id: 'live', label: 'Online' },
]
export const pageBoard = (page: { status: PageStatus; revision: number; liveRevision: number | null }): PageBoard =>
  page.status === 'approved' && page.liveRevision === page.revision ? 'live' : page.status

export type Picture = { assetId: string; alt: string }
export const BUTTON_KINDS = ['product', 'link', 'marketplace', 'whatsapp', 'page', 'website'] as const
export type ButtonKind = (typeof BUTTON_KINDS)[number]
/** `value` is a product key, a campaign link, an address, a phone number, a page or a path, depending on `kind`. */
export type PageButton = { label: string; kind: ButtonKind; value: string; message: string }
export type Item = { title: string; text: string }

export type Block = { id: string } & (
  | { type: 'hero'; eyebrow: string; title: string; text: string; image: Picture | null; buttons: PageButton[] }
  | { type: 'text'; text: string }
  | { type: 'image'; image: Picture | null; caption: string }
  | { type: 'split'; side: 'left' | 'right'; image: Picture | null; title: string; text: string; buttons: PageButton[] }
  | { type: 'points'; title: string; items: Item[] }
  | { type: 'steps'; title: string; items: Item[] }
  | { type: 'quote'; text: string; name: string; role: string; url: string }
  | { type: 'faq'; title: string; items: Item[] }
  | { type: 'products'; title: string; text: string; keys: string[] }
  | { type: 'button'; buttons: PageButton[] }
  | { type: 'note'; text: string }
  | { type: 'video'; youtube: string; title: string }
  | { type: 'gallery'; title: string; images: Picture[] }
  | { type: 'compare'; title: string; columns: string[]; rows: { label: string; cells: string[] }[] }
)
export type BlockType = Block['type']

export type PageDoc = {
  slug: string
  lang: 'id' | 'en'
  title: string
  /** One or two sentences: under the title of an article, in lists, and for Google when nothing else is written there. */
  summary: string
  seo: { title: string; description: string; image: string; index: boolean }
  topic: string
  author: string
  blocks: Block[]
}

/* ---- The blocks, as data. The editor, the checks and the guide for agents are all made from this ---- */

export type FieldKind = 'line' | 'rich' | 'picture' | 'pictures' | 'buttons' | 'items' | 'products' | 'side' | 'video' | 'url' | 'columns' | 'rows'
export type BlockField = {
  key: string
  kind: FieldKind
  label: string
  /** Characters for text, entries for lists. */
  max: number
  needed?: boolean
  hint?: string
  /** Stands in the empty field, and pale in the preview. Page texts are Indonesian, so these are too. */
  example?: string
  /** For lists of title and text. */
  names?: { one: string; title: string; text: string; add: string }
}
export type BlockRule = { type: BlockType; name: string; about: string; icon: string; kinds: PageKind[]; fields: BlockField[] }

/** How many characters the texts beside the blocks may have, and the small ones inside of them. The other limits stand in BLOCKS. */
export const LIMITS = { title: 150, summary: 400, seoTitle: 150, seoDescription: 400, topic: 40, author: 80, alt: 300, label: 60, value: 1000, message: 500, itemTitle: 200, itemText: 2000, column: 80, row: 120, cell: 200 }
/** A text over its limit is saved like every other one, and only stops the page on its way online. Nobody writes more than this by hand, so that is refused. */
export const LONGEST = 20_000

const TITLE: BlockField = { key: 'title', kind: 'line', label: 'Heading', max: 120 }
const BOTH: PageKind[] = ['landing', 'article']
export const BLOCKS: BlockRule[] = [
  {
    type: 'hero', name: 'Opening', about: 'The big title with a picture and a button', icon: 'star', kinds: ['landing'],
    fields: [
      { key: 'eyebrow', kind: 'line', label: 'Small line above', max: 60, example: 'Baru' },
      { key: 'title', kind: 'line', label: 'Big title', max: 120, needed: true, example: 'Judul utama halaman ini' },
      { key: 'text', kind: 'rich', label: 'Text', max: 500, example: 'Satu atau dua kalimat yang menjelaskan manfaatnya.' },
      { key: 'image', kind: 'picture', label: 'Picture', max: 1 },
      { key: 'buttons', kind: 'buttons', label: 'Buttons', max: 2 },
    ],
  },
  { type: 'text', name: 'Text', about: 'Paragraphs, headings and lists', icon: 'text', kinds: BOTH, fields: [{ key: 'text', kind: 'rich', label: 'Text', max: LONGEST, needed: true, example: 'Tulis di sini.' }] },
  {
    type: 'image', name: 'Picture', about: 'One picture across the page', icon: 'image', kinds: BOTH,
    fields: [
      { key: 'image', kind: 'picture', label: 'Picture', max: 1, needed: true },
      { key: 'caption', kind: 'line', label: 'Picture caption', max: 300 },
    ],
  },
  {
    type: 'split', name: 'Picture and text', about: 'A picture with text beside it', icon: 'slides', kinds: BOTH,
    fields: [
      { key: 'image', kind: 'picture', label: 'Picture', max: 1, needed: true },
      { key: 'side', kind: 'side', label: 'Picture on the', max: 1 },
      { ...TITLE, example: 'Judul bagian ini' },
      { key: 'text', kind: 'rich', label: 'Text', max: 3000, needed: true, example: 'Ceritakan bagian ini dalam beberapa kalimat.' },
      { key: 'buttons', kind: 'buttons', label: 'Button', max: 1 },
    ],
  },
  {
    type: 'points', name: 'Points', about: 'Short reasons, side by side', icon: 'grid', kinds: BOTH,
    fields: [
      { ...TITLE, example: 'Kenapa Anda akan suka' },
      { key: 'items', kind: 'items', label: 'Points', max: 12, needed: true, names: { one: 'Point {n}', title: 'Title', text: 'Text', add: 'Add a point' }, example: 'Alasan singkat|Satu kalimat penjelasan.' },
    ],
  },
  {
    type: 'steps', name: 'Steps', about: 'How it works, in order', icon: 'list', kinds: BOTH,
    fields: [
      { ...TITLE, example: 'Cara menikmati' },
      { key: 'items', kind: 'items', label: 'Steps', max: 12, needed: true, names: { one: 'Step {n}', title: 'Title', text: 'Text', add: 'Add a step' }, example: 'Langkah singkat|Apa yang dilakukan di langkah ini.' },
    ],
  },
  {
    type: 'products', name: 'Products', about: 'Names, pictures and prices come from the shop', icon: 'bag', kinds: BOTH,
    fields: [
      { ...TITLE, example: 'Pilih produk Anda' },
      { key: 'text', kind: 'rich', label: 'Text', max: 500 },
      { key: 'keys', kind: 'products', label: 'Products', max: 6, needed: true },
    ],
  },
  { type: 'button', name: 'Button', about: 'To the shop, a marketplace or WhatsApp', icon: 'cursor', kinds: BOTH, fields: [{ key: 'buttons', kind: 'buttons', label: 'Buttons', max: 2, needed: true }] },
  {
    type: 'faq', name: 'Questions', about: 'Questions with answers that open', icon: 'comment', kinds: BOTH,
    fields: [
      { ...TITLE, example: 'Yang sering ditanyakan' },
      { key: 'items', kind: 'items', label: 'Questions', max: 20, needed: true, names: { one: 'Question {n}', title: 'Question', text: 'Answer', add: 'Add a question' }, example: 'Pertanyaan pelanggan?|Jawaban singkat dan jujur.' },
    ],
  },
  {
    type: 'quote', name: 'Quote', about: 'What a real person said, with their name', icon: 'comment', kinds: BOTH,
    fields: [
      { key: 'text', kind: 'rich', label: 'What they said', max: 600, needed: true, example: 'Kalimat asli dari orangnya.' },
      { key: 'name', kind: 'line', label: 'Who said it', max: 80, needed: true, hint: 'The real name. Ask for permission first.', example: 'Nama' },
      { key: 'role', kind: 'line', label: 'Who that is', max: 120, example: 'Barista di Yogyakarta' },
      { key: 'url', kind: 'url', label: 'Where they said it', max: 500, hint: 'A link to the post or review, if there is one.' },
    ],
  },
  {
    type: 'video', name: 'Video', about: 'A video from YouTube', icon: 'video', kinds: BOTH,
    fields: [
      { key: 'youtube', kind: 'video', label: 'YouTube link', max: 200, needed: true },
      { key: 'title', kind: 'line', label: 'What it shows', max: 200, needed: true, example: 'Isi video ini' },
    ],
  },
  {
    type: 'gallery', name: 'Gallery', about: 'Several pictures together', icon: 'library', kinds: BOTH,
    fields: [TITLE, { key: 'images', kind: 'pictures', label: 'Pictures', max: 12, needed: true }],
  },
  {
    type: 'compare', name: 'Comparison', about: 'A small table', icon: 'analytics', kinds: BOTH,
    fields: [
      { ...TITLE, example: 'Perbandingan' },
      { key: 'columns', kind: 'columns', label: 'Columns', max: 4, needed: true },
      { key: 'rows', kind: 'rows', label: 'Rows', max: 20, needed: true },
    ],
  },
  { type: 'note', name: 'Note', about: 'Small print, such as a health notice', icon: 'info', kinds: BOTH, fields: [{ key: 'text', kind: 'rich', label: 'Text', max: 1500, needed: true, example: 'Catatan kecil.' }] },
]
export const blockRule = (type: string) => BLOCKS.find((b) => b.type === type)
export const MOST_BLOCKS = 60

export const newBlockId = () => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('')
}
export const newButton = (kind: ButtonKind = 'product', value = '', label = ''): PageButton => ({ label, kind, value, message: '' })

const EMPTY: Record<BlockType, () => object> = {
  hero: () => ({ eyebrow: '', title: '', text: '', image: null, buttons: [] }),
  text: () => ({ text: '' }),
  image: () => ({ image: null, caption: '' }),
  split: () => ({ side: 'left', image: null, title: '', text: '', buttons: [] }),
  points: () => ({ title: '', items: items(3) }),
  steps: () => ({ title: '', items: items(3) }),
  quote: () => ({ text: '', name: '', role: '', url: '' }),
  faq: () => ({ title: '', items: items(2) }),
  products: () => ({ title: '', text: '', keys: [] }),
  button: () => ({ buttons: [newButton()] }),
  note: () => ({ text: '' }),
  video: () => ({ youtube: '', title: '' }),
  gallery: () => ({ title: '', images: [] }),
  compare: () => ({ title: '', columns: ['', ''], rows: [0, 1, 2].map(() => ({ label: '', cells: ['', ''] })) }),
}
const items = (n: number): Item[] => Array.from({ length: n }, () => ({ title: '', text: '' }))
export const newBlock = <T extends BlockType>(type: T, filled: Partial<Extract<Block, { type: T }>> = {}) => ({ id: newBlockId(), type, ...EMPTY[type](), ...filled }) as unknown as Extract<Block, { type: T }>

/* ---- Addresses ---- */

export const slugify = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' dan ')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '')

/** Names that the websites use themselves. */
const RESERVED = new Set(['preview', 'pratinjau', 'index', 'sandbox', 'sitemap', 'assets', 'admin', 'api', 'go', 'p', 'articles', 'artikel', 'null', 'undefined', ...TOPICS.map((t) => t.id)])
export function slugProblem(slug: string): string | null {
  if (!slug) return 'Give the page an address.'
  if (slug.length < 3 || slug.length > 80) return 'An address has 3 to 80 characters.'
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return 'Use small letters, numbers and single dashes, for example kopi-tanpa-gula.'
  if (RESERVED.has(slug)) return 'The website uses this address itself. Choose another one.'
  return null
}
/** The part after the domain. An article on zerofoods.id has its topic in the address. */
export function pagePath(brand: BrandId, page: { kind: PageKind; slug: string; topic: string }): string {
  const { landingPath, articlePath } = BRANDS[brand]
  if (page.kind === 'landing') return `${landingPath}${page.slug}/`
  return hasTopics(brand) ? `${articlePath}${page.topic || '…'}/${page.slug}/` : `${articlePath}${page.slug}/`
}

/* ---- Reading what somebody sent ---- */

/** A sentence for the person or agent who sent something that cannot be a page. */
export class PageProblem extends Error {
  readonly vars: Record<string, string | number>
  constructor(message: string, vars: Record<string, string | number> = {}) {
    super(message)
    this.vars = vars
  }
}
const no = (message: string, vars?: Record<string, string | number>): never => {
  throw new PageProblem(message, vars)
}

/** A text that a person wrote. How long it may be is a check, see tooLong. */
function line(value: unknown, name: string, lines = false): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return no('{field} must be text.', { field: name })
  return lines ? tidy(value) : tidy(value).replace(/\s+/g, ' ').trim()
}
/** An address, an id or a key. A program makes it, so one that is too long is a mistake. */
function short(value: unknown, max: number, name: string): string {
  const text = line(value, name)
  return [...text].length > max ? no('{field} is too long. {max} characters is the limit.', { field: name, max }) : text
}
const list = (value: unknown, max: number, name: string): unknown[] => {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return no('{field} must be a list.', { field: name })
  if (value.length > max) no('{field} can hold {max} at most.', { field: name, max })
  return value
}
const record = (value: unknown, name: string, allowed: string[]): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return no('{field} does not look right.', { field: name })
  for (const key of Object.keys(value)) if (!allowed.includes(key)) no('{field} is not something this accepts.', { field: `${name}.${key}` })
  return value as Record<string, unknown>
}
const ASSET = /^as_[0-9a-z]{16}$/
function picture(value: unknown, name: string): Picture | null {
  if (value === undefined || value === null || value === '') return null
  const raw = record(value, name, ['assetId', 'alt'])
  if (typeof raw.assetId !== 'string' || !ASSET.test(raw.assetId)) return no('{field} is not a picture from the library.', { field: name })
  return { assetId: raw.assetId, alt: line(raw.alt, `${name}.alt`) }
}
function button(value: unknown, name: string): PageButton {
  const raw = record(value, name, ['label', 'kind', 'value', 'message'])
  if (!BUTTON_KINDS.includes(raw.kind as ButtonKind)) return no('{field} must be one of: {options}.', { field: `${name}.kind`, options: BUTTON_KINDS.join(', ') })
  return { label: line(raw.label, `${name}.label`), kind: raw.kind as ButtonKind, value: line(raw.value, `${name}.value`), message: line(raw.message, `${name}.message`, true).trim() }
}

/** Accepts a YouTube address in any of its forms, or the id itself. */
export function youtubeId(value: string): string {
  const text = value.trim()
  if (/^[\w-]{11}$/.test(text)) return text
  const found = /^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(text)
  return found?.[1] ?? ''
}

function readField(field: BlockField, value: unknown, name: string): unknown {
  switch (field.kind) {
    case 'line':
      return line(value, name)
    case 'rich':
      return line(value, name, true).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
    case 'picture':
      return picture(value, name)
    case 'pictures':
      return list(value, field.max, name).map((one, i) => picture(one, `${name}[${i}]`)).filter((one) => one !== null)
    case 'buttons':
      return list(value, field.max, name).map((one, i) => button(one, `${name}[${i}]`))
    case 'items':
      return list(value, field.max, name).map((one, i) => {
        const raw = record(one, `${name}[${i}]`, ['title', 'text'])
        return { title: line(raw.title, `${name}[${i}].title`), text: line(raw.text, `${name}[${i}].text`, true).trim() }
      })
    case 'products':
      return [...new Set(list(value, field.max, name).map((one, i) => short(one, 40, `${name}[${i}]`)))].filter(Boolean)
    case 'side':
      if (value !== undefined && value !== 'left' && value !== 'right') no('{field} must be one of: {options}.', { field: name, options: 'left, right' })
      return value ?? 'left'
    // What is no link stays as somebody wrote it. The checks say so, and nothing leads there.
    case 'video':
      return youtubeId(line(value, name)) || line(value, name)
    case 'url':
      return toHref(line(value, name)) || line(value, name)
    case 'columns':
      return list(value, field.max, name).map((one, i) => line(one, `${name}[${i}]`))
    case 'rows':
      return list(value, field.max, name).map((one, i) => {
        const raw = record(one, `${name}[${i}]`, ['label', 'cells'])
        return { label: line(raw.label, `${name}[${i}].label`), cells: list(raw.cells, 4, `${name}[${i}].cells`).map((cell, c) => line(cell, `${name}[${i}].cells[${c}]`)) }
      })
  }
}

function readBlock(value: unknown, index: number, kind: PageKind, taken: Set<string>): Block {
  const name = `blocks[${index}]`
  const type = (value as { type?: unknown } | null)?.type
  const rule = typeof type === 'string' ? blockRule(type) : undefined
  if (!rule) return no('{field} must be one of: {options}.', { field: `${name}.type`, options: BLOCKS.map((b) => b.type).join(', ') })
  if (!rule.kinds.includes(kind)) no('An article cannot have this block: {type}.', { type: rule.type })
  const raw = record(value, name, ['id', 'type', ...rule.fields.map((f) => f.key)])
  let id = typeof raw.id === 'string' && /^[a-z0-9]{4,20}$/.test(raw.id) ? raw.id : newBlockId()
  while (taken.has(id)) id = newBlockId()
  taken.add(id)
  const block: Record<string, unknown> = { id, type }
  for (const field of rule.fields) block[field.key] = readField(field, raw[field.key], `${name}.${field.key}`)
  if (type === 'compare') {
    const width = (block.columns as string[]).length
    block.rows = (block.rows as { label: string; cells: string[] }[]).map((row) => ({ ...row, cells: Array.from({ length: width }, (_, i) => row.cells[i] ?? '') }))
  }
  return block as unknown as Block
}

export type PageInput = Partial<Omit<PageDoc, 'seo' | 'blocks'>> & { seo?: Partial<PageDoc['seo']>; blocks?: unknown[] }

export const emptyDoc = (kind: PageKind): PageDoc => ({ slug: '', lang: 'id', title: '', summary: '', seo: { title: '', description: '', image: '', index: kind === 'article' }, topic: '', author: '', blocks: [] })

/** Lays what somebody sent over what is there. Whatever comes out is well-formed, though it may still be unfinished, or hold a text that is too long. */
export function readDoc(input: PageInput, before: PageDoc, kind: PageKind, brand: BrandId): PageDoc {
  const doc = inOrder(input, before, kind, brand)
  const huge = tooLong(doc, kind).find(({ vars }) => Number(vars!.n) + Number(vars!.max) > LONGEST)
  if (huge) no(huge.message, huge.vars)
  return doc
}
function inOrder(input: PageInput, before: PageDoc, kind: PageKind, brand: BrandId): PageDoc {
  const seo = input.seo ? record(input.seo, 'seo', ['title', 'description', 'image', 'index']) : {}
  const image = seo.image === undefined ? before.seo.image : short(seo.image, 40, 'seo.image')
  if (image && !ASSET.test(image)) no('{field} is not a picture from the library.', { field: 'seo.image' })
  const topic = input.topic === undefined ? before.topic : line(input.topic, 'topic')
  if (kind === 'article' && topic && hasTopics(brand) && !TOPICS.some((t) => t.id === topic)) no('{field} must be one of: {options}.', { field: 'topic', options: TOPICS.map((t) => t.id).join(', ') })
  const taken = new Set<string>()
  return {
    slug: input.slug === undefined ? before.slug : short(input.slug, 80, 'slug').toLowerCase(),
    lang: input.lang === undefined ? before.lang : input.lang === 'en' ? 'en' : 'id',
    title: input.title === undefined ? before.title : line(input.title, 'title'),
    summary: input.summary === undefined ? before.summary : line(input.summary, 'summary'),
    seo: {
      title: seo.title === undefined ? before.seo.title : line(seo.title, 'seo.title'),
      description: seo.description === undefined ? before.seo.description : line(seo.description, 'seo.description'),
      image,
      index: seo.index === undefined ? before.seo.index : seo.index === true,
    },
    topic: kind === 'article' ? topic : '',
    author: kind === 'article' ? (input.author === undefined ? before.author : line(input.author, 'author')) : '',
    blocks: input.blocks === undefined ? before.blocks : list(input.blocks, MOST_BLOCKS, 'blocks').map((b, i) => readBlock(b, i, kind, taken)),
  }
}

/** What an approval is for: everything that the public can see. The ids of the blocks are only for the editor. */
export const materialOf = (doc: PageDoc) => ({ ...doc, blocks: doc.blocks.map(({ id: _, ...rest }) => rest) })

/** Whether two versions say and show the same. The server puts texts in order, so a space at the end of one makes no difference. */
export function sameWords(a: PageDoc, b: PageDoc, kind: PageKind, brand: BrandId): boolean {
  const print = (doc: PageDoc) => {
    try {
      return JSON.stringify(materialOf(inOrder(doc, doc, kind, brand)))
    } catch {
      return JSON.stringify(materialOf(doc))
    }
  }
  return a === b || print(a) === print(b)
}

/* ---- Looking into a page ---- */

export function picturesIn(block: Block): Picture[] {
  if (block.type === 'gallery') return block.images
  return 'image' in block && block.image ? [block.image] : []
}
export const buttonsIn = (block: Block): PageButton[] => ('buttons' in block ? block.buttons : [])
/** The picture for lists, WhatsApp and Google: the chosen one, or the first one on the page. */
export const coverOf = (doc: PageDoc): string => doc.seo.image || doc.blocks.flatMap(picturesIn)[0]?.assetId || ''
export const assetsOf = (doc: PageDoc): string[] => [...new Set([doc.seo.image, ...doc.blocks.flatMap(picturesIn).map((p) => p.assetId)].filter(Boolean))]
export const productsOf = (doc: PageDoc): string[] => [...new Set(doc.blocks.flatMap((b) => [...(b.type === 'products' ? b.keys : []), ...buttonsIn(b).filter((x) => x.kind === 'product').map((x) => x.value)]).filter(Boolean))]

export type Piece = { block: string; field: string; label: string; text: string }
/** Every text that visitors read, without formatting. For the checks, the search, the reading time and the comparison. */
export function piecesOf(block: Block): Piece[] {
  const rule = blockRule(block.type)!
  const out: Piece[] = []
  for (const field of rule.fields) {
    const value = (block as unknown as Record<string, unknown>)[field.key]
    const add = (text: string, label = field.label) => text && out.push({ block: block.id, field: field.key, label, text })
    if (field.kind === 'line' || field.kind === 'side' || field.kind === 'video' || field.kind === 'url') add(value as string)
    else if (field.kind === 'rich') add(plainRich(value as string))
    else if (field.kind === 'picture' && value) add((value as Picture).alt, 'Picture description')
    else if (field.kind === 'pictures') for (const one of value as Picture[]) add(one.alt, 'Picture description')
    else if (field.kind === 'buttons') for (const one of value as PageButton[]) add(one.label, 'Button')
    else if (field.kind === 'items') for (const one of value as Item[]) (add(one.title, field.names!.title), add(plainRich(one.text), field.names!.text))
    else if (field.kind === 'products') add((value as string[]).join(', '))
    else if (field.kind === 'columns') add((value as string[]).filter(Boolean).join(' · '))
    else if (field.kind === 'rows') for (const row of value as { label: string; cells: string[] }[]) add([row.label, ...row.cells].filter(Boolean).join(' · '))
  }
  return out
}
const SILENT = new Set(['side', 'youtube', 'url', 'keys'])
const readable = (doc: PageDoc) => doc.blocks.flatMap(piecesOf).filter((p) => !SILENT.has(p.field))
export const wordsOf = (doc: PageDoc) => readable(doc).filter((p) => p.label !== 'Picture description').reduce((n, p) => n + (p.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0)
/** Whole minutes at 200 words a minute. */
export const minutesOf = (doc: PageDoc) => Math.max(1, Math.round(wordsOf(doc) / 200))

/** What a list shows for a block: its own first words. */
export function blockTitle(block: Block): string {
  if (block.type === 'products') return block.title
  if (block.type === 'video') return block.title || (block.youtube && 'YouTube')
  if (block.type === 'button') return block.buttons.map((b) => b.label).filter(Boolean).join(' · ')
  return piecesOf(block).find((p) => p.field !== 'side' && p.field !== 'eyebrow')?.text ?? ''
}

/* ---- The HTML of the contract ---- */

export type Shown = { src: string; width: number | null; height: number | null }
export type RenderEnv = {
  site: SiteId
  kind: PageKind
  picture(assetId: string): Shown | null
  /** The path of one of our own pages, or null when it does not exist any more. */
  page(id: string): string | null
  link(id: string): { code: string; kind: string; url: string } | null
  /** For the editor: marks each block, and draws something in the place of what only the website can load. */
  preview?: boolean
  /** Pale examples where something is still empty. They are for whoever writes, because the website leaves these parts out. */
  examples?: boolean
}

const tag = (name: string, inside: string) => (inside ? `<${name}>${inside}</${name}>` : '')

/** Where a button leads, or null when it leads nowhere yet. */
export function buttonTarget(button: PageButton, env: Pick<RenderEnv, 'site' | 'page' | 'link'>): { href: string; buy?: string; handoff?: string } | null {
  const value = button.value.trim()
  if (!value) return null
  switch (button.kind) {
    case 'product':
      return PRODUCTS[env.site].some((p) => p.key === value) ? { href: '#produk', buy: value } : null
    case 'link': {
      const link = env.link(value)
      if (!link) return null
      const away = link.kind === 'whatsapp' ? 'whatsapp' : link.kind === 'marketplace' ? (marketplaceOf(link.url)?.id ?? 'marketplace') : undefined
      return { href: `/go/${link.code}`, handoff: away }
    }
    case 'marketplace': {
      const place = marketplaceOf(value)
      const href = cleanHref(value)
      return place && href.startsWith('https://') ? { href, handoff: place.id } : null
    }
    case 'whatsapp': {
      const phone = phoneOf(value)
      return phone ? { href: `https://wa.me/${phone}${button.message ? '?text=' + encodeURIComponent(button.message) : ''}`, handoff: 'whatsapp' } : null
    }
    case 'page': {
      const path = env.page(value)
      return path ? { href: path } : null
    }
    case 'website': {
      const href = cleanHref(value)
      return href.startsWith('/') || href.startsWith('#') ? { href } : null
    }
  }
}
/** 0812…, +62 812… and 62812… are the same number. Returns digits with the country code, or ''. */
export function phoneOf(value: string): string {
  const digits = value.replace(/[\s().-]/g, '').replace(/^\+/, '')
  if (!/^\d{9,15}$/.test(digits)) return ''
  return digits.startsWith('0') ? '62' + digits.slice(1) : digits
}

function buttonHtml(button: PageButton, env: RenderEnv): string {
  const target = buttonTarget(button, env)
  const label = escapeHtml(button.label)
  if (!target || !label) return env.examples ? `<a class="mk-button" data-empty>${label || '<span data-hint>Tombol</span>'}</a>` : ''
  // These three forms are written down in the contract, so their attributes stay in this order.
  if (target.buy) return `<a class="mk-button" data-mk-buy="${escapeAttr(target.buy)}" href="#produk">${label}</a>`
  const away = target.href.startsWith('https://') ? ' rel="noopener nofollow"' : ''
  return `<a class="mk-button" href="${escapeAttr(target.href)}"${target.handoff ? ` data-mk-handoff="${escapeAttr(target.handoff)}"` : ''}${away}>${label}</a>`
}

/** Stands where a picture is still missing. It is a real picture, so the page is already laid out as it will be. As a GIF, Safari takes it for solid and does not draw the stripes behind it. */
const BLANK = '<img data-blank alt="" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221%22 height=%221%22/%3E">'
function pictureHtml(image: Picture | null, env: RenderEnv, first = false): string {
  const found = image && env.picture(image.assetId)
  if (!image || !found) return env.examples ? `<figure>${BLANK}</figure>` : ''
  const size = found.width && found.height ? ` width="${found.width}" height="${found.height}"` : ''
  return `<figure><img src="${escapeAttr(found.src)}" alt="${escapeAttr(image.alt)}"${size}${first ? '' : ' loading="lazy"'} decoding="async"></figure>`
}

function blockHtml(block: Block, env: RenderEnv, first: boolean, h1: boolean): string {
  const rule = blockRule(block.type)!
  // For the writer an empty block shows what it is for. Once something is in it, only what is still needed stays pale.
  const blank = !!env.examples && piecesOf(block).every((p) => p.field === 'side') && !picturesIn(block).length
  const example = (key: string) => {
    const field = env.examples && rule.fields.find((f) => f.key === key)
    return field && (blank || field.needed) ? field.example : undefined
  }
  const pale = (text: string) => `<span data-hint>${escapeHtml(text)}</span>`
  const words = (key: string) => {
    const value = (block as unknown as Record<string, string>)[key]
    const other = example(key)
    return value ? escapeHtml(value) : other ? pale(other) : ''
  }
  const rich = (key: string, headings = false) => {
    const value = (block as unknown as Record<string, string>)[key]
    const other = example(key)
    return value ? richHtml(value, headings) : other ? `<p>${pale(other)}</p>` : ''
  }
  const pairs = (list: Item[], key: string) => {
    const [title, text] = example(key)?.split('|') ?? []
    // Only a question always needs its answer.
    const open = (item: Item) => (!item.title && !item.text) || block.type === 'faq'
    return list
      .map((item) => ({ title: item.title ? escapeHtml(item.title) : title ? pale(title) : '', text: item.text ? richHtml(item.text) : text && open(item) ? `<p>${pale(text)}</p>` : '' }))
      .filter((item) => item.title || item.text)
  }
  // Both websites style buttons that stand together in one paragraph.
  const buttons = (list: PageButton[]) => tag('p', list.map((b) => buttonHtml(b, env)).filter(Boolean).join(' '))
  switch (block.type) {
    case 'hero': {
      const title = words('title')
      const inside = tag('small', words('eyebrow')) + (title ? `<h${h1 ? 1 : 2}>${title}</h${h1 ? 1 : 2}>` : '') + rich('text') + buttons(block.buttons)
      return `<section class="mk-hero"><div>${inside}</div>${pictureHtml(block.image, env, first)}</section>`
    }
    case 'text':
      return `<section class="mk-text">${rich('text', true)}</section>`
    case 'image': {
      const image = pictureHtml(block.image, env, first)
      return image && image.replace('<figure>', '<figure class="mk-image">').replace('</figure>', `${tag('figcaption', words('caption'))}</figure>`)
    }
    case 'split': {
      const image = pictureHtml(block.image, env)
      const text = `<div>${tag('h2', words('title'))}${rich('text')}${buttons(block.buttons)}</div>`
      return `<section class="mk-split">${block.side === 'right' ? text + image : image + text}</section>`
    }
    case 'points':
      return `<section class="mk-points">${tag('h2', words('title'))}<ul>${pairs(block.items, 'items').map((i) => `<li>${tag('h3', i.title)}${i.text}</li>`).join('')}</ul></section>`
    case 'steps':
      return `<section class="mk-steps">${tag('h2', words('title'))}<ol>${pairs(block.items, 'items').map((i) => `<li>${tag('h3', i.title)}${i.text}</li>`).join('')}</ol></section>`
    case 'quote': {
      // Nobody's words go online without their name.
      if (!block.name && !env.examples) return ''
      const source = block.url && cleanHref(block.url)
      const role = words('role')
      const by = `<strong>${words('name')}</strong>${role ? `, ${role}` : ''}${source ? ` (<a href="${escapeAttr(source)}" rel="noopener nofollow">sumber</a>)` : ''}`
      return `<figure class="mk-quote"><blockquote>${rich('text')}</blockquote><figcaption>${by}</figcaption></figure>`
    }
    case 'faq':
      return `<section class="mk-faq">${tag('h2', words('title'))}${pairs(block.items, 'items').map((i) => `<details><summary>${i.title}</summary>${i.text}</details>`).join('')}</section>`
    case 'products': {
      const keys = block.keys.filter((key) => PRODUCTS[env.site].some((p) => p.key === key))
      const head = tag('h2', words('title')) + rich('text')
      // zerofoods.id puts its cards under what is already in the place. jenanggemi.com replaces it, and knows a heading right before it.
      const inside = env.site === 'zero' ? head : ''
      const place = env.preview
        ? `<div class="mk-products" data-mk-products="${keys.join(',')}">${inside}<div data-products>${keys.map((key) => `<div data-product><span></span><div><strong>${escapeHtml(PRODUCTS[env.site].find((p) => p.key === key)!.name)}</strong><em>Gambar dan harga dari toko</em></div></div>`).join('') || '<div data-product><span></span><div><em>Belum ada produk</em></div></div>'}</div></div>`
        : `<div class="mk-products" data-mk-products="${keys.join(',')}">${inside}</div>`
      if (!keys.length && !env.examples) return ''
      return (head && !inside ? `<section class="mk-text">${head}</section>` : '') + place
    }
    case 'button':
      return buttons(block.buttons)
    case 'note':
      return `<aside class="mk-note">${rich('text')}</aside>`
    case 'video': {
      const caption = words('title')
      const video = youtubeId(block.youtube)
      if (!video) return env.examples ? `<figure class="mk-video">${BLANK}${tag('figcaption', caption)}</figure>` : ''
      const frame = env.preview
        ? '<span data-video></span>'
        : `<iframe src="https://www.youtube-nocookie.com/embed/${escapeAttr(video)}" title="${escapeAttr(block.title || 'Video')}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`
      return `<figure class="mk-video">${frame}${tag('figcaption', caption)}</figure>`
    }
    case 'gallery': {
      const all = block.images.map((image) => pictureHtml(image, env)).join('') || (env.examples ? pictureHtml(null, env).repeat(3) : '')
      return all && `<section class="mk-gallery">${tag('h2', words('title'))}${all}</section>`
    }
    case 'compare': {
      const cell = (text: string, other: string) => escapeHtml(text) || (env.examples ? pale(other) : '')
      const head = block.columns.map((c, i) => `<th scope="col">${cell(c, `Kolom ${i + 1}`)}</th>`).join('')
      const rows = block.rows
        .filter((row) => env.examples || row.label || row.cells.some(Boolean))
        .map((row) => `<tr><th scope="row">${cell(row.label, 'Baris')}</th>${row.cells.map((c) => `<td>${cell(c, '–')}</td>`).join('')}</tr>`)
        .join('')
      return `<section class="mk-compare">${tag('h2', words('title'))}<table><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></section>`
    }
  }
}

/** For the editor: which block an element belongs to. It goes on the element itself, so the look of the websites stays untouched. */
const marked = (html: string, block: Block) => {
  const mark = (part: string) => part.replace(/^<[a-z]+/, (open) => `${open} data-block="${block.id}"`)
  // Products are the only block with two parts: a heading and the place that the shop fills in.
  const cut = block.type === 'products' ? html.indexOf('<div class="mk-products"') : 0
  return cut > 0 ? mark(html.slice(0, cut)) + mark(html.slice(cut)) : mark(html)
}

/** The page as the websites get it. Everything that people wrote is escaped, and nothing but the agreed classes comes out. */
export function renderPage(doc: Pick<PageDoc, 'blocks'>, env: RenderEnv): string {
  let titled = env.kind === 'article'
  return doc.blocks
    .map((block, i) => {
      const h1 = !titled && block.type === 'hero'
      if (h1) titled = true
      const html = blockHtml(block, env, i === 0, h1)
      return env.preview ? marked(html, block) : html
    })
    .join('')
}

/** What stands above the text of an article. The websites draw this themselves, so only the preview needs it. */
export function articleHead(doc: PageDoc, env: RenderEnv, topic: string): string {
  const words = (text: string, example: string) => (text ? escapeHtml(text) : env.examples ? `<span data-hint>${escapeHtml(example)}</span>` : '')
  const facts = [doc.author, `${minutesOf(doc)} menit baca`].filter(Boolean).map((f) => `<span>${escapeHtml(f)}</span>`)
  const cover = coverOf(doc)
  const shown = cover && !['image', 'gallery', 'video'].includes(doc.blocks[0]?.type ?? '') ? env.picture(cover) : null
  return `<header data-block="head">${topic ? `<small>${escapeHtml(topic)}</small>` : ''}<h1>${words(doc.title, 'Judul artikel')}</h1>${tag('p', words(doc.summary, 'Ringkasan satu atau dua kalimat.'))}<p>${facts.join('')}</p></header>${shown ? `<img data-block="head" src="${escapeAttr(shown.src)}" alt="">` : ''}`
}

/* ---- Checks ---- */

export type PageIssue = {
  level: 'block' | 'warn'
  message: string
  vars?: Record<string, string | number>
  block?: string
  field?: string
  /** A text over its limit. The editor counts along by itself and says it at the field too. */
  long?: true
}
export type PageFacts = {
  kind: PageKind
  brand: BrandId
  /** Our own page behind an id. */
  page(id: string): { title: string; online: boolean } | null
  /** Our own page behind a path of the website: 'other' is a place that we do not manage. */
  path(path: string): 'online' | 'offline' | 'missing' | 'other'
  link(id: string): { active: boolean } | null
  code(code: string): boolean
  picture(id: string): { width: number | null; height: number | null; bytes: number } | null
}

const HEALTH: RegExp[] = [
  /\b(?:menyembuh|(?:di|ter)?sembuh)(?:kan|nya)?\b/giu,
  /\b(?:kesembuhan|penyembuh\w*)\b/giu,
  /\b(?:meng|di|ter)?obati\b/giu,
  /\bpengobatan\b/giu,
  // “Apakah ini obat?” is an honest question.
  /\bobat\b(?![^.!\n]*\?)/giu,
  /\b(?:pasti|dijamin|garansi|terjamin)\s+(?:\w+\s+)?(?:turun|kurus|langsing|berhasil|sehat|aman|hilang)\b/giu,
  /\b(?:mencegah|cegah|menghilangkan|hilangkan|mengatasi|atasi|akhiri|mengakhiri|basmi|melawan|redakan|meredakan)\s+(?:\w+\s+)?(?:diabetes|kanker|stroke|kolesterol|maag|gerd|asam lambung|asam urat|hipertensi|penyakit|sembelit|obesitas)\b/giu,
  /\b(?:menurunkan|turunkan)\s+(?:gula darah|kolesterol|tekanan darah|berat badan|asam urat|kadar gula)\b/giu,
  /\bbebas\s+(?:diabetes|maag|gerd|penyakit|kolesterol)\b/giu,
  /\btanpa efek samping\b/giu,
  /\b100\s?%\s?(?:aman|alami|natural)\b/giu,
  /\b(?:teruji|terbukti)(?:\s+secara)?\s+(?:klinis|medis|ilmiah)\b/giu,
  /\b(?:ampuh|mujarab|manjur|ajaib)\b/giu,
  /\bterdaftar\s+(?:di\s+)?bpom\b/giu,
  /\b(?:detoks(?:ifikasi)?|detox|membakar lemak|fat ?burn\w*|pelangsing)\b/giu,
  /\b(?:cures?|heals?|treats?|clinically proven|guaranteed|weight loss guarantee)\b/giu,
]
const DENIED = /\b(?:bukan|tidak|tak|jangan|belum|not|no|never)\b(?!\s+(?:hanya|cuma|sekadar|saja|only|just))/iu
/** Words that sound like a medical promise. “Bukan obat” and other denials in the same sentence are fine. */
export function healthClaims(text: string): string[] {
  const found = new Map<string, string>()
  for (const sentence of text.split(/(?<=[.!?\n])\s+/)) {
    for (const rule of HEALTH) {
      for (const match of sentence.matchAll(rule)) if (!DENIED.test(sentence.slice(0, match.index))) found.set(match[0].toLowerCase(), match[0])
    }
  }
  // “menyembuhkan” already says what “sembuh” would.
  const all = [...found.values()]
  return all.filter((word) => !all.some((other) => other !== word && other.toLowerCase().includes(word.toLowerCase())))
}

/** Links inside texts, with their words. */
function linksIn(doc: PageDoc): { block: string; field: string; href: string; words: string }[] {
  const out: { block: string; field: string; href: string; words: string }[] = []
  for (const block of doc.blocks) {
    const look = (field: string, text: string) => {
      const walk = (parts: Inline[]) => {
        for (const part of parts) {
          if (part.t === 'a') out.push({ block: block.id, field, href: part.href, words: plainInline(part.c) })
          else if (part.t === 'b' || part.t === 'i') walk(part.c)
        }
      }
      for (const para of parseRich(text)) for (const parts of 'items' in para ? para.items : [para.c]) walk(parts)
    }
    for (const field of blockRule(block.type)!.fields) {
      const value = (block as unknown as Record<string, unknown>)[field.key]
      if (field.kind === 'rich') look(field.key, value as string)
      if (field.kind === 'items') for (const item of value as Item[]) look(field.key, item.text)
    }
  }
  return out
}
const plainInline = (parts: Inline[]): string => parts.map((p) => (p.t === 'text' ? p.v : p.t === 'br' ? ' ' : plainInline(p.c))).join('')

/** The path of an address on the brand's own website, or null for every other place. */
function ownPath(value: string, brand: BrandId): string | null {
  const href = cleanHref(value)
  if (href.startsWith('/')) return href
  const url = href.startsWith('https://') ? new URL(href) : null
  return url && BRANDS[brand].hosts.includes(url.hostname) ? url.pathname : null
}
/** Where a page sends people on our own websites: to a page or a campaign link by its id, or to a path. */
export function leadsOf(doc: PageDoc, brand: BrandId): { page?: string; link?: string; path?: string }[] {
  const buttons = doc.blocks.flatMap(buttonsIn)
  const paths = [...buttons.filter((b) => b.kind === 'website').map((b) => b.value), ...linksIn(doc).map((l) => l.href)].map((href) => ownPath(href, brand))
  return [
    ...buttons.filter((b) => b.kind === 'page').map((b) => ({ page: b.value })),
    ...buttons.filter((b) => b.kind === 'link').map((b) => ({ link: b.value })),
    ...paths.filter((path) => path !== null).map((path) => ({ path })),
  ]
}

/** How many characters of a text are too many. An emoji counts as one. */
export const tooMany = (text: string, max: number) => (text.length > max ? Math.max(0, [...text].length - max) : 0)

/** Texts over their limit, by the names that they have on the screen. */
export function tooLong(doc: PageDoc, kind: PageKind): PageIssue[] {
  const out: PageIssue[] = []
  const look = (text: string, max: number, at: { block?: string; field: string }, vars: Record<string, string | number>) => {
    const n = tooMany(text, max)
    if (!n) return
    out.push({
      level: 'block',
      message: 'entry' in vars ? '{name}, {entry}, {field}: {n} characters too many. {max} fit.' : 'name' in vars ? '{name}, {field}: {n} characters too many. {max} fit.' : '{field}: {n} characters too many. {max} fit.',
      ...at,
      vars: { ...vars, n, max },
      long: true,
    })
  }
  const article = kind === 'article'
  look(doc.title, LIMITS.title, { field: 'title' }, { field: article ? 'Title' : 'Name of the page' })
  look(doc.summary, LIMITS.summary, { field: 'summary' }, { field: article ? 'Summary' : 'Short description' })
  look(doc.topic, LIMITS.topic, { field: 'topic' }, { field: 'Topic' })
  look(doc.author, LIMITS.author, { field: 'author' }, { field: 'Author' })
  look(doc.seo.title, LIMITS.seoTitle, { field: 'seo' }, { field: 'Title for Google' })
  look(doc.seo.description, LIMITS.seoDescription, { field: 'seo' }, { field: 'Description for Google' })
  for (const block of doc.blocks) {
    const { name, fields } = blockRule(block.type)!
    for (const { key, kind, label, max, names } of fields) {
      const value = (block as unknown as Record<string, any>)[key]
      const see = (text: string, most: number, field: string, more: Record<string, string | number> = {}) => look(text, most, { block: block.id, field: key }, { name, field, ...more })
      if (kind === 'line' || kind === 'rich' || kind === 'url' || kind === 'video') see(value, max, label)
      else if (kind === 'picture' && value) see(value.alt, LIMITS.alt, 'Picture description')
      else if (kind === 'pictures') (value as Picture[]).forEach((one, i) => see(one.alt, LIMITS.alt, 'Picture description', { entry: 'Picture {n}', entry_n: i + 1 }))
      else if (kind === 'items')
        (value as Item[]).forEach((one, i) => {
          const entry = { entry: names!.one, entry_n: i + 1 }
          see(one.title, LIMITS.itemTitle, names!.title, entry)
          see(one.text, LIMITS.itemText, names!.text, entry)
        })
      else if (kind === 'buttons')
        (value as PageButton[]).forEach((one, i) => {
          const entry = { entry: 'Button {n}', entry_n: i + 1 }
          see(one.label, LIMITS.label, 'What it says', entry)
          see(one.value, LIMITS.value, one.kind === 'marketplace' ? 'Address of the product there' : one.kind === 'whatsapp' ? 'Phone number' : 'Where it leads', entry)
          see(one.message, LIMITS.message, 'Message that is already written', entry)
        })
      else if (kind === 'columns') (value as string[]).forEach((one, i) => see(one, LIMITS.column, 'Column {n}', { field_n: i + 1 }))
      else if (kind === 'rows')
        (value as { label: string; cells: string[] }[]).forEach((row, i) => {
          see(row.label, LIMITS.row, 'Row {n}', { field_n: i + 1 })
          row.cells.forEach((cell, c) => see(cell, LIMITS.cell, 'Column {n}', { entry: 'Row {n}', entry_n: i + 1, field_n: c + 1 }))
        })
    }
  }
  return out
}

/** A check names a block, an entry of it and a field in English. `say` turns those names into the words of the reader, such as “Point 3”. */
export const withNames = (vars: Record<string, string | number> = {}, say: (name: string, vars: Record<string, string | number>) => string): Record<string, string | number> =>
  Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, typeof value === 'string' && ['name', 'entry', 'field'].includes(key) ? say(value, { n: vars[`${key}_n`] ?? '' }) : value]))

export const EMPTY_BLOCK = 'The block “{name}” is empty. Fill it in or delete it.'
/** What stands between this page and the public. `block` stops it from being submitted, `warn` is for a person to judge. */
export function pageIssues(doc: PageDoc, facts: PageFacts): PageIssue[] {
  const out: PageIssue[] = []
  const add = (level: PageIssue['level'], message: string, more: Omit<PageIssue, 'level' | 'message'> = {}) => out.push({ level, message, ...more })
  const site = siteOf(facts.brand)
  const size = (text: string) => [...text].length

  if (!doc.title) add('block', 'Give the page a title.', { field: 'title' })
  const address = slugProblem(doc.slug)
  if (address) add('block', address, { field: 'slug' })
  if (!doc.seo.description && !doc.summary) add('block', 'Write a short description. Google and WhatsApp show it.', { field: 'summary' })
  if (facts.kind === 'article') {
    if (hasTopics(facts.brand) && !doc.topic) add('block', 'Choose a topic. It is part of the address.', { field: 'topic' })
    if (!doc.author) add('warn', 'Say who wrote this article.', { field: 'author' })
  }
  if (size(doc.seo.title || doc.title) > 60) add('warn', 'The title for Google is long. It cuts off after about 60 characters.', { field: 'seo' })
  if (size(doc.seo.description || doc.summary) > 160) add('warn', 'The description for Google is long. It cuts off after about 160 characters.', { field: 'seo' })
  if (!coverOf(doc)) add('warn', 'Add a picture. Without one, a shared link looks empty in WhatsApp.', { field: 'seo' })

  out.push(...tooLong(doc, facts.kind))
  if (!doc.blocks.length) add('block', 'This page is empty. Add a first block.', {})
  if (doc.blocks.length && facts.kind === 'landing') {
    if (!doc.blocks.some((b) => b.type === 'hero')) add('block', 'Add an opening with a big title.', {})
    const acts = doc.blocks.some((b) => (b.type === 'products' && b.keys.length) || buttonsIn(b).some((x) => x.label && buttonLeads(x, facts, site)))
    if (!acts) add('block', 'There is nothing to press yet. Add products or a button.', {})
  }

  for (const block of doc.blocks) {
    const rule = blockRule(block.type)!
    const at = { block: block.id }
    const value = block as unknown as Record<string, any>
    const filled = (field: BlockField) => {
      const v = value[field.key]
      if (field.kind === 'picture') return !!v
      if (field.kind === 'items') return v.some((i: Item) => i.title || i.text)
      if (field.kind === 'rows') return v.some((r: { label: string; cells: string[] }) => r.label || r.cells.some(Boolean))
      if (field.kind === 'columns') return v.some(Boolean)
      if (field.kind === 'buttons') return v.some((b: PageButton) => b.label || b.value)
      return v.length > 0
    }
    if (rule.fields.filter((f) => f.kind !== 'side').every((f) => !filled(f))) {
      add('block', EMPTY_BLOCK, { ...at, vars: { name: rule.name } })
      continue
    }
    for (const field of rule.fields) {
      if (field.kind === 'video' && filled(field) && !youtubeId(value[field.key])) add('block', 'This is not a link to a YouTube video.', { ...at, field: field.key })
      if (field.kind === 'url' && filled(field) && !cleanHref(value[field.key])) add('block', 'This link does not look right. Start it with https://', { ...at, field: field.key })
      if (!field.needed || filled(field)) continue
      if (block.type === 'quote' && field.key === 'name') add('block', 'Write who said this. A quote needs a real name.', { ...at, field: field.key })
      else if (field.kind === 'products') add('block', 'Choose at least one product.', { ...at, field: field.key })
      else if (field.kind === 'items') add('block', '“{name}” only has a heading so far. Fill in the first one.', { ...at, field: field.key, vars: { name: rule.name } })
      else add('block', '“{field}” is missing in the block “{name}”.', { ...at, field: field.key, vars: { field: field.label, name: rule.name } })
    }
    for (const image of picturesIn(block)) {
      const found = facts.picture(image.assetId)
      if (!found) add('block', 'A picture is not in the library any more. Choose another one.', { ...at, field: 'image' })
      else if (Math.max(found.width ?? 0, found.height ?? 0) < 700) add('warn', 'A picture is small and may look blurry on a computer.', { ...at, field: 'image' })
      else if (found.bytes > 2_000_000) add('warn', 'A picture is large ({size} MB) and slow to load on a phone.', { ...at, field: 'image', vars: { size: Math.round(found.bytes / 100_000) / 10 } })
      if (!image.alt) add('block', 'Describe the picture for people who cannot see it.', { ...at, field: 'image' })
    }
    if ('items' in block) {
      const half = block.items.findIndex((i) => !i.title !== !i.text && (block.type === 'faq' || !i.title))
      if (half >= 0) add('block', block.type === 'faq' ? 'Question {n} has no answer or no question.' : 'Number {n} has no title.', { ...at, field: 'items', vars: { n: half + 1 } })
    }
    for (const [i, button] of buttonsIn(block).entries()) {
      if (!button.label && !button.value) {
        add('block', 'Button {n} is empty. Fill it in or delete it.', { ...at, field: 'buttons', vars: { n: i + 1 } })
        continue
      }
      if (!button.label) add('block', 'Write what the button says.', { ...at, field: 'buttons' })
      if (!button.value) add('block', 'Choose where the button “{label}” leads.', { ...at, field: 'buttons', vars: { label: button.label } })
      else if (button.kind === 'page') {
        const page = facts.page(button.value)
        if (!page) add('block', 'The button “{label}” leads to a page that does not exist any more.', { ...at, field: 'buttons', vars: { label: button.label } })
        else if (!page.online) add('warn', 'The button “{label}” leads to “{title}”, which is not online.', { ...at, field: 'buttons', vars: { label: button.label, title: page.title } })
      } else if (button.kind === 'link') {
        const link = facts.link(button.value)
        if (!link) add('block', 'The button “{label}” uses a campaign link that does not exist any more.', { ...at, field: 'buttons', vars: { label: button.label } })
        else if (!link.active) add('block', 'The button “{label}” uses a campaign link that is switched off.', { ...at, field: 'buttons', vars: { label: button.label } })
      } else if (!buttonLeads(button, facts, site)) {
        const why = { product: 'The shop does not sell the product behind “{label}”.', marketplace: 'The button “{label}” needs an address at Shopee, Tokopedia, TikTok Shop, Lazada or Blibli.', whatsapp: 'The button “{label}” needs a full WhatsApp number.', website: 'The button “{label}” needs an address on your website, such as /catalog/.' }[button.kind]
        add('block', why, { ...at, field: 'buttons', vars: { label: button.label || '…' } })
      } else if (button.kind === 'website') pathIssue(button.value, button.label, { ...at, field: 'buttons' })
    }
    if (block.type === 'products') {
      const strange = block.keys.find((key) => !PRODUCTS[site].some((p) => p.key === key))
      if (strange) add('block', 'The shop does not sell “{name}”.', { ...at, field: 'keys', vars: { name: strange } })
    }
    if (block.type === 'quote' && block.name && block.text) add('warn', 'Check that {name} really said this and agreed to be named.', { ...at, field: 'name', vars: { name: block.name } })
  }

  function pathIssue(href: string, words: string, more: Omit<PageIssue, 'level' | 'message'>) {
    const go = /^\/go\/([a-z0-9]+)\/?$/.exec(href)
    if (go) {
      if (!facts.code(go[1])) add('block', 'The link “{words}” uses a campaign link that does not exist.', { ...more, vars: { words } })
      return
    }
    const state = facts.path(href)
    if (state === 'missing') add('block', 'The link “{words}” leads to {address}, and there is no such page.', { ...more, vars: { words, address: href } })
    if (state === 'offline') add('warn', 'The link “{words}” leads to {address}, which is not online.', { ...more, vars: { words, address: href } })
  }
  for (const link of linksIn(doc)) {
    const more = { block: link.block, field: link.field }
    const path = ownPath(link.href, facts.brand)
    if (!cleanHref(link.href)) add('block', 'The link “{words}” does not work. Start it with https:// or /', { ...more, vars: { words: link.words } })
    else if (path) pathIssue(path, link.words, more)
  }

  const claims = new Map<string, Piece | undefined>()
  const marks = new Map<string, Piece | undefined>()
  const see = (text: string, piece?: Piece) => {
    healthClaims(text).forEach((word) => claims.has(word.toLowerCase()) || claims.set(word.toLowerCase(), piece))
    marksIn(text).forEach((mark) => marks.has(mark) || marks.set(mark, piece))
  }
  for (const text of [doc.title, doc.summary, doc.seo.title, doc.seo.description]) see(text)
  for (const piece of readable(doc)) see(piece.text, piece)
  for (const [mark, piece] of marks) add('warn', 'Visitors would see the formatting mark “{mark}”.', { block: piece?.block, field: piece?.field, vars: { mark } })
  for (const [word, piece] of claims) add('warn', '“{word}” can sound like a medical promise. Say what it is, not what it heals.', { block: piece?.block, field: piece?.field, vars: { word } })
  return out
}
const buttonLeads = (button: PageButton, facts: PageFacts, site: SiteId) =>
  !!buttonTarget(button, { site, page: (id) => (facts.page(id) ? '/' : null), link: (id) => (facts.link(id) ? { code: 'x', kind: 'url', url: '' } : null) })

export const stops = (issues: PageIssue[]) => issues.filter((i) => i.level === 'block')

/* ---- Comparing two versions ---- */

export type Change = {
  kind: 'added' | 'removed' | 'changed' | 'moved'
  /** The name of the block, or '' for the page itself. */
  part: string
  field: string
  before: string
  after: string
  /** Pictures that came or went. */
  pictures?: { before: string[]; after: string[] }
}

export function comparePages(before: PageDoc, after: PageDoc): Change[] {
  const out: Change[] = []
  const flat = (field: string, a: string, b: string) => a !== b && out.push({ kind: 'changed', part: '', field, before: a, after: b })
  flat('Title', before.title, after.title)
  flat('Address', before.slug, after.slug)
  flat('Summary', before.summary, after.summary)
  flat('Topic', before.topic, after.topic)
  flat('Author', before.author, after.author)
  flat('Title for Google', before.seo.title, after.seo.title)
  flat('Description for Google', before.seo.description, after.seo.description)
  flat('Language', before.lang, after.lang)
  if (before.seo.index !== after.seo.index) out.push({ kind: 'changed', part: '', field: 'Shown in Google', before: before.seo.index ? 'yes' : 'no', after: after.seo.index ? 'yes' : 'no' })
  if (before.seo.image !== after.seo.image) out.push({ kind: 'changed', part: '', field: 'Picture for sharing', before: '', after: '', pictures: { before: [before.seo.image].filter(Boolean), after: [after.seo.image].filter(Boolean) } })

  const old = new Map(before.blocks.map((b) => [b.id, b]))
  const now = new Map(after.blocks.map((b) => [b.id, b]))
  const whole = (block: Block) => piecesOf(block).filter((p) => !SILENT.has(p.field)).map((p) => p.text).join('\n')
  const shown = (block: Block) => picturesIn(block).map((p) => p.assetId)
  for (const block of after.blocks) {
    const was = old.get(block.id)
    const part = blockRule(block.type)!.name
    if (!was || was.type !== block.type) {
      out.push({ kind: 'added', part, field: '', before: '', after: whole(block), pictures: { before: [], after: shown(block) } })
      continue
    }
    for (const field of blockRule(block.type)!.fields) {
      const a = (was as unknown as Record<string, unknown>)[field.key]
      const b = (block as unknown as Record<string, unknown>)[field.key]
      if (JSON.stringify(a) === JSON.stringify(b)) continue
      const text = (one: Block) => (field.kind === 'buttons' ? buttonsIn(one).map(sayButton).join('\n') : piecesOf(one).filter((p) => p.field === field.key).map((p) => p.text).join('\n'))
      const change: Change = { kind: 'changed', part, field: field.label, before: text(was), after: text(block) }
      if (field.kind === 'picture' || field.kind === 'pictures') change.pictures = { before: shown(was), after: shown(block) }
      out.push(change)
    }
  }
  for (const block of before.blocks) if (!now.has(block.id)) out.push({ kind: 'removed', part: blockRule(block.type)!.name, field: '', before: whole(block), after: '', pictures: { before: shown(block), after: [] } })
  const common = (list: Block[], other: Map<string, Block>) => list.filter((b) => other.has(b.id)).map((b) => b.id).join()
  if (common(before.blocks, now) !== common(after.blocks, old)) out.push({ kind: 'moved', part: '', field: '', before: '', after: '' })
  return out
}
const sayButton = (button: PageButton) => [button.label, button.value, button.message].filter(Boolean).join(' → ')

/** Which words went and which came. Good enough for texts of a page; very long ones fall back to before and after. */
export function diffWords(before: string, after: string): { t: 'same' | 'gone' | 'new'; v: string }[] {
  const a = before.match(/\s+|[^\s]+/g) ?? []
  const b = after.match(/\s+|[^\s]+/g) ?? []
  const out: { t: 'same' | 'gone' | 'new'; v: string }[] = []
  const push = (t: 'same' | 'gone' | 'new', v: string) => {
    const last = out.at(-1)
    if (last?.t === t) last.v += v
    else if (v) out.push({ t, v })
  }
  if (a.length * b.length > 4_000_000) return [{ t: 'gone', v: before }, { t: 'new', v: after }]
  const width = b.length + 1
  const best = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i * width + j] = a[i] === b[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1])
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) (push('same', a[i++]), j++)
    else if (i < a.length && (j >= b.length || best[(i + 1) * width + j] >= best[i * width + j + 1])) push('gone', a[i++])
    else push('new', b[j++])
  }
  return out
}

/* ---- What the server sends to the editor ---- */

/** ok: seen on the website. old: the website still shows something else. missing: it says that there is no such page. silent: no answer. */
export type LiveCheck = '' | 'ok' | 'old' | 'missing' | 'silent' | 'gone' | 'still'
export type PageCard = {
  id: string
  kind: PageKind
  title: string
  topic: string
  path: string
  url: string
  status: PageStatus
  board: PageBoard
  /** Some version is online, though maybe not the newest one. */
  online: boolean
  wasOnline: boolean
  changed: boolean
  noted: boolean
  revision: number
  liveRevision: number | null
  liveAt: number | null
  check: LiveCheck
  checkedAt: number | null
  cover: { assetId: string; thumb: boolean } | null
  /** Of the last 30 days. null: the website has not reported anything yet. The website does not know which checkouts were paid. */
  visits: number | null
  checkouts: number | null
  updatedAt: number
  updatedBy: Stamp
  version: number
}
export type PageMedia = Record<string, Shown & { title: string; thumb: boolean }>
export type PageEvent = { id: number; kind: string; revision: number; by: Stamp; note: string; data: Record<string, unknown> | null; at: number }
export type PageFull = PageCard & {
  doc: PageDoc
  seenRevision: number
  note: { text: string; by: Stamp | null; at: number | null } | null
  reply: { text: string; by: Stamp | null; at: number | null } | null
  approved: { revision: number; by: Stamp; at: number } | null
  liveBy: Stamp | null
  createdBy: Stamp
  createdAt: number
  campaignId: string | null
  /** The version that the last reviewer decided on, to compare with. */
  before: { revision: number; doc: PageDoc } | null
  /** `approved`: somebody approved it, and nobody sent it back since. `again`: it was online before, so it can go there again. */
  revisions: { revision: number; by: Stamp; at: number; note: string; approved: boolean; live: boolean; again: boolean }[]
  events: PageEvent[]
  issues: PageIssue[]
  media: PageMedia
  previewUrl: string
  previewUntil: number
  /** Campaign links that lead to this page. */
  links: number
}
/** An approved post, or a page that is approved or online, with a button or link to this page. */
export type PageLead = { kind: 'post' | 'page'; id: string; title: string; online: boolean }
/** Everything that buttons and links can point to. */
export type PageChoices = {
  pages: { id: string; kind: PageKind; title: string; path: string; online: boolean; mine: boolean }[]
  links: { id: string; code: string; label: string; kind: string; url: string; active: boolean; campaign: string }[]
  campaigns: { id: string; code: string; name: string }[]
}
