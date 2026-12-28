import type { BrandId } from './brands.ts'
import { newBlock, newButton, productsFor, type Block, type BlockType, type PageKind } from './pages.ts'

/**
 * Starting points. A template is an order of blocks with the few words that are always right. Everything else stays empty, so no
 * filler text can ever go online: the preview shows pale examples, and the checks name what is still missing.
 */
export type Template = { id: string; kind: PageKind; name: string; about: string; blocks: BlockType[] }
export const TEMPLATES: Template[] = [
  { id: 'launch', kind: 'landing', name: 'Product launch', about: 'What is new, why it is good, and where to buy it', blocks: ['hero', 'points', 'split', 'steps', 'products', 'faq', 'note'] },
  { id: 'promo', kind: 'landing', name: 'Promo', about: 'One offer, how it works, and until when', blocks: ['hero', 'products', 'steps', 'faq', 'note'] },
  { id: 'creator', kind: 'landing', name: 'Creator page', about: 'For the followers of one creator', blocks: ['hero', 'quote', 'products', 'gallery', 'button', 'note'] },
  { id: 'article', kind: 'article', name: 'Article', about: 'Text with a picture, questions and your products', blocks: ['text', 'image', 'text', 'faq', 'products', 'note'] },
]
export const EMPTY_TEMPLATE = 'empty'

const DISCLAIMER: Record<BrandId, string> = {
  zero: 'Informasi di halaman ini bukan saran medis. Jika Anda memiliki kondisi kesehatan tertentu, tanyakan kepada dokter atau ahli gizi Anda.',
  zfit: 'Informasi di halaman ini bukan saran medis. Jika Anda memiliki kondisi kesehatan tertentu, tanyakan kepada dokter atau ahli gizi Anda.',
  'jenang-gemi': 'Jenang Gemi bukan obat dan kami tidak mengklaim dapat menyembuhkan penyakit apa pun.',
}
// The first words of a new page are in the language of its readers, whatever language the team works in.
const QUESTIONS = 'Yang sering ditanyakan'

/** null when there is no such template for this kind of page. */
export function templateBlocks(id: string, kind: PageKind, brand: BrandId): Block[] | null {
  if (id === EMPTY_TEMPLATE) return []
  const template = TEMPLATES.find((t) => t.id === id && t.kind === kind)
  if (!template) return null
  const own = productsFor(brand).filter((p) => p.brand === brand).map((p) => p.key)
  return template.blocks
    // jenanggemi.com prints this sentence under every article by itself.
    .filter((type) => !(type === 'note' && kind === 'article' && brand === 'jenang-gemi'))
    .map((type): Block => {
      switch (type) {
        case 'hero':
          return newBlock('hero', { eyebrow: { launch: 'Baru', promo: 'Promo', creator: '' }[id] ?? '', buttons: [newButton('product', own[0], 'Lihat produk')] })
        case 'steps':
          return newBlock('steps', { title: id === 'promo' ? 'Cara ikut promo' : 'Cara menikmati' })
        case 'faq':
          return newBlock('faq', { title: QUESTIONS })
        case 'products':
          return newBlock('products', { title: id === 'article' ? 'Produk di artikel ini' : 'Pilih produk Anda', keys: id === 'launch' || id === 'article' ? own.slice(0, 1) : own })
        case 'button':
          return newBlock('button', { buttons: [newButton('marketplace', '', 'Beli di Shopee')] })
        case 'note':
          return newBlock('note', { text: DISCLAIMER[brand] })
        default:
          return newBlock(type)
      }
    })
}
