import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
import { openSeed, type Seed } from '../../dev/seed/kit.ts'
import { seed as seedPages } from '../../dev/seed/pages.ts'
import { serve } from '../../server/core/http.ts'
import { Problem } from '../../server/core/errors.ts'
import { accept } from '../../server/core/tools.ts'
import { placesIn } from '../../server/modules/campaigns/leads.ts'
import * as pages from '../../server/modules/pages/service.ts'
import { shows } from '../../server/modules/pages/check.ts'
import { frameHtml } from '../../server/modules/pages/look.ts'
import { factsFor, mediaFor } from '../../server/modules/pages/content.ts'
import { report } from '../../server/modules/metrics/service.ts'
import { COUNTED, Tally } from '../../server/modules/site/collect.ts'
import {
  BLOCKS, PageProblem, articleHead, blockRule, comparePages, diffWords, emptyDoc, healthClaims, minutesOf, newBlock, newButton, pageIssues, readDoc, renderPage, sameWords, slugProblem, slugify, tooLong, withNames, youtubeId,
  type Block, type PageDoc, type PageFacts, type PageFull, type PageInput, type PageIssue, type PageKind, type RenderEnv,
} from '../../shared/pages.ts'
import { TEMPLATES, templateBlocks } from '../../shared/page-templates.ts'
import { cleanHref, neat, parseRich, richHtml, toHref, writeRich, type Inline } from '../../shared/rich.ts'
import { also } from '../../shared/also.ts'
import { fill } from '../../shared/text.ts'
import { DAY, HOUR, MINUTE, dayOf } from '../../shared/time.ts'
import { BRAND_IDS, type BrandId } from '../../shared/brands.ts'
import { pages as indonesian } from '../../client/i18n/pages.ts'
import { dropWords, forgetWords, keepWords, meeting, placeOf, unsaved, waiting, type Unsaved } from '../../client/features/pages/keep.ts'

const PICTURE = 'as_0123456789abcdef'
const x = (n: number) => 'x'.repeat(n)
const env = (kind: PageKind = 'landing', more: Partial<RenderEnv> = {}): RenderEnv => ({
  site: 'zero',
  kind,
  picture: (id) => (id === PICTURE ? { src: `https://m.test/${id}.jpg`, width: 1080, height: 1080 } : null),
  page: (id) => (id === 'pg_known' ? '/p/lain/' : null),
  link: (id) => (id === 'li_shopee' ? { code: 'k7m2qd', kind: 'marketplace', url: 'https://shopee.co.id/zero' } : id === 'li_page' ? { code: 'abc234', kind: 'page', url: 'https://zerofoods.id/' } : null),
  ...more,
})
const refuses = (run: () => unknown, status: number, code?: string) =>
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Problem, String(error))
    assert.equal(error.status, status, error.text)
    if (code) assert.equal(error.code, code)
    return true
  })

/* ---- Text ---- */

describe('formatted text', () => {
  test('knows paragraphs, headings, lists, bold, italic and links', () => {
    assert.equal(
      richHtml('Satu **dua** _tiga_\nempat\n\n## Judul\n\n- a\n- b\n\n1. x\n2. y\n\n[lab](/lab-tests/)', true),
      '<p>Satu <strong>dua</strong> <em>tiga</em><br>empat</p><h2>Judul</h2><ul><li>a</li><li>b</li></ul><ol><li>x</li><li>y</li></ol><p><a href="/lab-tests/">lab</a></p>',
    )
  })
  test('shows HTML as letters', () => {
    assert.equal(richHtml('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>')
    assert.equal(richHtml('**<b>x</b>**'), '<p><strong>&lt;b&gt;x&lt;/b&gt;</strong></p>')
  })
  test('a link that is not safe keeps its words only', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScript:alert(1)', 'data:text/html,x', 'http://plain.example', '//evil.example', 'https://a@b.example/', 'vbscript:x', '\\\\evil', 'https://x"onmouseover="y'])
      assert.equal(richHtml(`[klik](${bad})`), '<p>klik</p>', bad)
    assert.equal(cleanHref('https://zerofoods.id/a?b=1'), 'https://zerofoods.id/a?b=1')
  })
  test('text survives writing and reading again', () => {
    for (const text of [
      'Satu **dua _tiga_** empat',
      '## Judul\n\nTeks dengan [tautan](https://zerofoods.id/a_(b)) dan \\*bintang\\*',
      '- satu\n- dua\n\nakhir',
      '1. a\n2. b',
      'snake_case_word dan 2 * 3 * 4',
      '\\- bukan daftar',
      '1\\. bukan daftar',
      'baris satu\nbaris dua',
    ]) {
      const tree = parseRich(text)
      const again = writeRich(tree)
      assert.deepEqual(parseRich(again), tree, again)
      assert.equal(writeRich(parseRich(again)), again)
    }
  })
  test('what the browser makes of an edit is put in order', () => {
    const t = (v: string): Inline => ({ t: 'text', v })
    const b = (...c: Inline[]): Inline => ({ t: 'b', c })
    assert.deepEqual(neat([t('a'), b(t(' b '), b(t(''))), b(t('c')), t(''), t('d')]), [t('a '), b(t('b')), t(' '), b(t('c')), t('d')])
    assert.deepEqual(neat([b(t('a')), b(t('b'))]), [b(t('ab'))], 'one mark, not two')
    assert.deepEqual(neat([t('x'), { t: 'a', href: 'javascript:alert(1)', c: [t('y')] }, t('z')]), [t('xyz')])
    assert.deepEqual(neat([b({ t: 'i', c: [b(t('a'))] })]), [b({ t: 'i', c: [t('a')] })], 'bold in bold is bold')
    assert.equal(writeRich([{ t: 'p', c: [t('ke'), { t: 'i', c: [t('manis')] }, t('an')] }]), 'ke*manis*an', 'also in the middle of a word')
    const kinds: (() => Inline)[] = []
    let seed = 5
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const some = (depth: number): Inline[] => Array.from({ length: 1 + next(4) }, () => kinds[next(depth ? kinds.length : 1)]())
    let depth = 0
    const deeper = () => {
      depth++
      const c = some(depth < 3 ? 1 : 0)
      depth--
      return c
    }
    kinds.push(() => t(['a', ' ', 'b c', ' d', 'e ', '*', '_', '1.', '(', ']'][next(10)]), () => b(...deeper()), () => ({ t: 'i', c: deeper() }), () => ({ t: 'a', href: '/lab-tests/', c: deeper() }), () => ({ t: 'br' }))
    const words = (parts: Inline[]): string => parts.map((p) => (p.t === 'text' ? p.v : p.t === 'br' ? ' ' : words(p.c))).join('')
    const same = (v: string) => v.replace(/\s+/g, ' ').trim()
    for (let i = 0; i < 3000; i++) {
      const tree = neat(some(1))
      const text = writeRich([{ t: 'p', c: tree }])
      const back = parseRich(text)
      const again = writeRich(back)
      assert.equal(writeRich(parseRich(again)), again, 'reading and writing changes nothing')
      assert.equal(same(back.map((p) => ('c' in p ? words(p.c) : '')).join(' ')), same(words(tree)), text)
    }
  })
  test('hostile input never escapes from the tree', () => {
    const parts = ['<', '>', '"', "'", '&', '*', '**', '_', '[', ']', '(', ')', '\\', '`', '\n', '\n\n', '- ', '1. ', '## ', 'javascript:', 'https://a.b/', ' onclick=', '<script>', '</p>', 'ä', '\u202e', '\u0000']
    let seed = 11
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 4000; i++) {
      const text = Array.from({ length: 1 + next(9) }, () => parts[next(parts.length)]).join('')
      const html = richHtml(text, true)
      const rest = html.replace(/<\/?(p|h2|h3|ul|ol|li|strong|em)>|<br>|<a href="(https:\/\/|\/|#)[^"<>]*"( rel="noopener nofollow")?>|<\/a>/g, '')
      assert.ok(!/[<>"]/.test(rest), `${JSON.stringify(text)} → ${html}`)
    }
  })
})

/* ---- HTML ---- */

const ALLOWED = ['mk-hero', 'mk-text', 'mk-image', 'mk-split', 'mk-points', 'mk-steps', 'mk-quote', 'mk-faq', 'mk-products', 'mk-button', 'mk-note', 'mk-video', 'mk-gallery', 'mk-compare']
const TAGS = 'section div aside figure figcaption blockquote h1 h2 h3 p small strong em br a ul ol li img iframe details summary table thead tbody tr th td'.split(' ')
const ATTRIBUTES = 'class href src alt width height loading decoding rel title scope allowfullscreen referrerpolicy data-mk-products data-mk-buy data-mk-handoff'.split(' ')
/** What ZERO's landing.php refuses, word for word. */
const REFUSED = [/<(script|object|embed|base|meta)/i, /<[^>]*[\s/"']on[a-z]+\s*=/i, / srcdoc=/i, /(javascript|vbscript):/i]
function assertContract(html: string) {
  for (const [, name, attributes] of html.matchAll(/<([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>/g)) {
    assert.ok(TAGS.includes(name), `<${name}>`)
    for (const [, attribute, value] of attributes.matchAll(/\s([a-z-]+)(?:="([^"]*)")?/g)) {
      assert.ok(ATTRIBUTES.includes(attribute), attribute)
      if (attribute === 'class') assert.ok(ALLOWED.includes(value), value)
    }
  }
  const rest = html.replace(/<\/?[a-z0-9]+((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>/g, '')
  assert.ok(!/[<>]/.test(rest), rest)
  for (const rule of REFUSED) assert.ok(!rule.test(html), String(rule))
}

const NASTY = `"><script>alert(1)</script><img src=x onerror=alert(1)> ' onclick=alert(1) x="`
const full = (text: string): Block[] => [
  newBlock('hero', { eyebrow: text, title: text, text, image: { assetId: PICTURE, alt: text }, buttons: [newButton('product', 'syrup', text), newButton('link', 'li_shopee', text)] }),
  newBlock('text', { text }),
  newBlock('image', { image: { assetId: PICTURE, alt: text }, caption: text }),
  newBlock('split', { image: { assetId: PICTURE, alt: text }, title: text, text, side: 'right', buttons: [newButton('page', 'pg_known', text)] }),
  newBlock('points', { title: text, items: [{ title: text, text }] }),
  newBlock('steps', { title: text, items: [{ title: text, text }] }),
  newBlock('quote', { text, name: text, role: text, url: 'https://example.com/review' }),
  newBlock('faq', { title: text, items: [{ title: text, text }] }),
  newBlock('products', { title: text, text, keys: ['syrup', 'drops'] }),
  newBlock('button', { buttons: [newButton('marketplace', 'https://shopee.co.id/zero?a=1&b=2', text), { ...newButton('whatsapp', '0812 3456 7890', text), message: text }] }),
  newBlock('note', { text }),
  newBlock('video', { youtube: 'dQw4w9WgXcQ', title: text }),
  newBlock('gallery', { title: text, images: [{ assetId: PICTURE, alt: text }] }),
  newBlock('compare', { title: text, columns: [text, text], rows: [{ label: text, cells: [text, text] }] }),
]

describe('the HTML for the websites', () => {
  test('uses only what the contract names, whatever somebody types', () => {
    assert.equal(full('x').length, BLOCKS.length, 'every block is tested')
    for (const text of ['Teks biasa', NASTY, '{{title}} $1 \\0', '=SUM(A1) onload=x']) {
      for (const kind of ['landing', 'article'] as const) assertContract(renderPage({ blocks: full(text) }, env(kind)))
    }
  })
  test('escapes text and attributes', () => {
    const html = renderPage({ blocks: [newBlock('image', { image: { assetId: PICTURE, alt: '" onload=x' }, caption: '<b>&' })] }, env())
    assert.match(html, /alt="&quot; onload&#61;x"/)
    assert.match(html, /<figcaption>&lt;b&gt;&amp;<\/figcaption>/)
  })
  test('writes buttons exactly as the contract shows them', () => {
    const html = renderPage({ blocks: [newBlock('button', { buttons: [newButton('product', 'syrup', 'Tambah ke keranjang'), newButton('link', 'li_shopee', 'Beli di Shopee')] })] }, env())
    assert.equal(html, '<p><a class="mk-button" data-mk-buy="syrup" href="#produk">Tambah ke keranjang</a> <a class="mk-button" href="/go/k7m2qd" data-mk-handoff="shopee">Beli di Shopee</a></p>')
    const products = renderPage({ blocks: [newBlock('products', { keys: ['syrup', 'drops', 'bubur'] })] }, env())
    assert.equal(products, '<div class="mk-products" data-mk-products="syrup,drops"></div>', 'a product of the other shop is left out')
  })
  test('the heading of products stands where each shop expects it', () => {
    const block = (keys: string[]) => ({ blocks: [newBlock('products', { title: 'Pilih', text: 'Dua rasa', keys })] })
    assert.equal(renderPage(block(['syrup']), env()), '<div class="mk-products" data-mk-products="syrup"><h2>Pilih</h2><p>Dua rasa</p></div>')
    assert.equal(renderPage(block(['bubur']), env('landing', { site: 'jenang-gemi' })), '<section class="mk-text"><h2>Pilih</h2><p>Dua rasa</p></section><div class="mk-products" data-mk-products="bubur"></div>')
    assert.equal(renderPage(block([]), env()), '', 'a heading over nothing stays inside')
  })
  test('the first opening is the only main title, and an article has none', () => {
    const blocks = [newBlock('hero', { title: 'A' }), newBlock('hero', { title: 'B' })]
    assert.equal(renderPage({ blocks }, env()).match(/<h1>/g)?.length, 1)
    assert.ok(!renderPage({ blocks: full('x') }, env('article')).includes('<h1>'))
  })
  test('nothing unfinished goes out', () => {
    for (const rule of BLOCKS) {
      const html = renderPage({ blocks: [newBlock(rule.type)] }, env())
      assert.ok(!/data-|undefined|null/.test(html.replace(/data-mk-/g, '')), `${rule.type}: ${html}`)
    }
    assert.equal(renderPage({ blocks: [newBlock('quote', { text: 'Enak', name: '' })] }, env()), '', 'no quote without a name')
    assert.equal(renderPage({ blocks: [newBlock('button', { buttons: [newButton('page', 'pg_deleted', 'Baca')] })] }, env()), '')
  })
  test('the preview marks the same blocks and adds nothing else to them', () => {
    const blocks = full('Teks')
    const strip = (html: string) => html.replace(/ data-block="[a-z0-9]+"/g, '')
    const live = renderPage({ blocks: blocks.filter((b) => !['products', 'video'].includes(b.type)) }, env())
    const preview = renderPage({ blocks: blocks.filter((b) => !['products', 'video'].includes(b.type)) }, env('landing', { preview: true }))
    assert.equal(strip(preview), live)
    for (const block of blocks) assert.ok(renderPage({ blocks: [block] }, env('landing', { preview: true })).includes(`data-block="${block.id}"`), block.type)
  })
  test('whoever decides sees what goes online, and only the writer sees pale examples in empty parts', () => {
    const [done, open] = [{ title: 'Satu', text: 'Isi.' }, { title: '', text: '' }]
    const blocks = [
      ...BLOCKS.map((rule) => newBlock(rule.type)),
      newBlock('steps', { title: 'Cara', items: [done, done, open] }),
      newBlock('faq', { title: 'Tanya', items: [done, open] }),
      newBlock('quote', { text: 'Enak', name: '' }),
      newBlock('button', { buttons: [newButton('page', 'pg_deleted', 'Baca')] }),
      newBlock('compare', { title: 'Beda', columns: ['A', ''], rows: [{ label: 'Gula', cells: ['0 g', ''] }, { label: '', cells: ['', ''] }] }),
    ]
    const strip = (html: string) => html.replace(/ data-block="[a-z0-9]+"/g, '')
    for (const block of blocks) {
      const [live, read, written] = [{}, { preview: true }, { preview: true, examples: true }].map((more) => strip(renderPage({ blocks: [block] }, env('landing', more))))
      assert.equal(read, live, block.type)
      assert.notEqual(written, live, `${block.type} shows its writer what is still open`)
    }
    const nameless = { ...emptyDoc('article'), blocks: [newBlock('text', { text: 'Isi.' })] }
    assert.doesNotMatch(articleHead(nameless, env('article', { preview: true }), ''), /data-hint|<p><\/p>/)
    assert.match(articleHead(nameless, env('article', { preview: true, examples: true }), ''), /data-hint/)
  })
})

/* ---- What somebody sends ---- */

describe('reading a page', () => {
  const read = (input: object, kind: PageKind = 'landing', brand: BrandId = 'zero') => readDoc(input as any, emptyDoc(kind), kind, brand)
  test('refuses what is not a page', () => {
    assert.throws(() => read({ blocks: [{ type: 'html', text: '<b>' }] }), /must be one of/)
    assert.throws(() => read({ blocks: [{ type: 'text', html: 'x' }] }), /not something this accepts/)
    assert.throws(() => read({ blocks: [{ type: 'image', image: { assetId: '../../etc/passwd', alt: '' } }] }), /not a picture/)
    assert.throws(() => read({ blocks: 'x' }), /must be a list/)
    assert.throws(() => read({ blocks: [{ type: 'hero' }] }, 'article'), /cannot have this block/)
    assert.throws(() => read({ topic: 'cooking' }, 'article'), /must be one of/)
    assert.equal(read({ topic: 'Resep' }, 'article', 'jenang-gemi').topic, 'Resep')
  })
  test('gives every block its own id and keeps known ones', () => {
    const doc = read({ blocks: [{ id: 'abcd2345', type: 'text', text: 'a' }, { id: 'abcd2345', type: 'text', text: 'b' }, { type: 'text', text: 'c' }] })
    assert.equal(doc.blocks[0].id, 'abcd2345')
    assert.equal(new Set(doc.blocks.map((b) => b.id)).size, 3)
  })
  test('reads every form of a YouTube address', () => {
    for (const url of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'https://youtu.be/dQw4w9WgXcQ?si=x', 'youtu.be/dQw4w9WgXcQ?si=x', 'm.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ']) assert.equal(youtubeId(url), 'dQw4w9WgXcQ')
    assert.equal(youtubeId('https://evil.example/watch?v=dQw4w9WgXcQ'), '')
  })
  test('addresses', () => {
    assert.equal(slugify('Kopi & Susu: Tanpa Gula!'), 'kopi-dan-susu-tanpa-gula')
    assert.equal(slugProblem('kopi-tanpa-gula'), null)
    for (const bad of ['', 'ab', 'Kopi', 'kopi--gula', '-kopi', 'preview', 'keeping-fit', 'a/b', 'kopi_gula', 'x'.repeat(81)]) assert.ok(slugProblem(bad), bad)
  })
  test('templates start without filler text and fit their kind', () => {
    for (const template of TEMPLATES) {
      for (const brand of BRAND_IDS) {
        const blocks = templateBlocks(template.id, template.kind, brand)!
        assert.ok(blocks.length > 2)
        assert.doesNotThrow(() => readDoc({ blocks }, emptyDoc(template.kind), template.kind, brand))
      }
    }
    assert.equal(templateBlocks('article', 'landing', 'zero'), null)
  })
})

describe('checks', () => {
  const facts: PageFacts = { kind: 'landing', brand: 'zero', page: () => null, path: (p) => (p === '/lab-tests/' ? 'online' : p.startsWith('/p/draft') ? 'offline' : p.startsWith('/p/') ? 'missing' : 'other'), link: () => null, code: (c) => c === 'k7m2qd', picture: () => ({ width: 1080, height: 1080, bytes: 90_000 }) }
  const good: PageDoc = {
    ...emptyDoc('landing'), slug: 'kopi', title: 'Kopi', summary: 'Kopi tanpa gula.',
    blocks: [newBlock('hero', { title: 'Kopi', image: { assetId: PICTURE, alt: 'Kopi' }, buttons: [newButton('product', 'syrup', 'Beli')] })],
  }
  const says = (doc: PageDoc, level = 'block', more: Partial<PageFacts> = {}) => pageIssues(doc, { ...facts, ...more }).filter((i) => i.level === level).map((i) => i.message)
  test('a good page passes', () => assert.deepEqual(pageIssues(good, facts), []))
  test('what is no link stays as somebody wrote it, and stops the page', () => {
    const typed = (blocks: object[]) => readDoc({ blocks }, good, 'landing', 'zero')
    const doc = typed([...good.blocks, { type: 'video', youtube: ' vimeo.com/1 ', title: 'Cara membuat' }, { type: 'quote', text: 'Enak', name: 'Rina', url: 'lihat Instagram saya' }])
    assert.deepEqual(doc.blocks.slice(1).map((one: any) => one.youtube ?? one.url), ['vimeo.com/1', 'lihat Instagram saya'])
    assert.deepEqual(says(doc), ['This is not a link to a YouTube video.', 'This link does not look right. Start it with https://'])
    const html = renderPage(doc, env('landing'))
    assert.ok(!/vimeo|iframe|Instagram|sumber/.test(html), 'nothing of it can be seen or pressed')
    const right = typed([...good.blocks, { type: 'video', youtube: 'youtu.be/dQw4w9WgXcQ?si=x', title: 'Cara membuat' }, { type: 'quote', text: 'Enak', name: 'Rina', url: 'instagram.com/p/C9xYz12ab' }])
    assert.deepEqual(right.blocks.slice(1).map((one: any) => one.youtube ?? one.url), ['dQw4w9WgXcQ', 'https://instagram.com/p/C9xYz12ab'], 'without https:// it is a link as well')
    assert.deepEqual(says(right), [])
    assert.deepEqual(['/lab-tests/', '#produk', 'http://zerofoods.id/', 'HTTPS://ZeroFoods.id/a', 'mailto:a@b.id', 'javascript:alert(1)', 'satu dua', ''].map(toHref), ['/lab-tests/', '#produk', 'https://zerofoods.id/', 'https://zerofoods.id/a', '', '', '', ''])
    assert.deepEqual(['zerofoods.id', ' www.tiktok.com/@zero?lang=id ', 'toko.co.id:8080/a', '12', 'enak.', '.id', 'a..id', '10.0.0.1/a', 'instagram', '@zerofoods', 'a@b.id'].map(toHref), ['https://zerofoods.id/', 'https://www.tiktok.com/@zero?lang=id', 'https://toko.co.id:8080/a', '', '', '', '', '', '', '', ''])
  })
  test('names what is missing', () => {
    assert.ok(says({ ...good, title: '' }).some((m) => m.includes('title')))
    assert.ok(says({ ...good, summary: '' }).some((m) => m.includes('description')))
    assert.ok(says({ ...good, blocks: [] }).some((m) => m.includes('empty')))
    assert.ok(says({ ...good, blocks: [newBlock('hero', { title: 'Kopi' })] }).some((m) => m.includes('nothing to press')))
    assert.ok(says({ ...good, blocks: [...good.blocks, newBlock('image', { image: { assetId: PICTURE, alt: '' } })] }).some((m) => m.includes('Describe the picture')))
    assert.ok(says({ ...good, blocks: [...good.blocks, newBlock('points')] }).some((m) => m.includes('is empty')))
    assert.ok(says({ ...good, blocks: [...good.blocks, newBlock('quote', { text: 'Enak' })] }).some((m) => m.includes('real name')))
    assert.ok(says({ ...good }, 'block', { kind: 'article' }).some((m) => m.includes('topic')))
  })
  test('finds links that lead nowhere', () => {
    const link = (href: string) => says({ ...good, blocks: [...good.blocks, newBlock('text', { text: `Baca [ini](${href})` })] })
    assert.deepEqual(link('/lab-tests/'), [])
    assert.deepEqual(link('/go/k7m2qd'), [])
    assert.equal(link('/p/hilang/').length, 1)
    assert.equal(link('https://zerofoods.id/p/hilang/').length, 1)
    assert.equal(link('/go/zzzzzz').length, 1)
    assert.equal(link('javascript:alert(1)').length, 1)
    assert.equal(says({ ...good, blocks: [...good.blocks, newBlock('text', { text: '[draf](/p/draft/)' })] }, 'warn').length, 1)
  })
  // A landing page and an article in which every text is over its limit, or right at it.
  const long: PageDoc = {
    ...good, title: x(151), summary: x(401), seo: { ...good.seo, title: x(152), description: x(403) },
    blocks: [
      newBlock('hero', { eyebrow: x(61), title: x(122), text: x(677), image: { assetId: PICTURE, alt: x(301) }, buttons: [newButton('product', 'syrup', x(60)), { ...newButton('whatsapp', '0812 3456 7890', x(61)), message: x(502) }] }),
      newBlock('points', { title: x(120), items: [{ title: x(200), text: x(2000) }, { title: x(201), text: x(2001) }] }),
      newBlock('steps', { items: [{ title: x(201), text: '' }] }),
      newBlock('faq', { items: [{ title: x(201), text: x(2001) }] }),
      newBlock('button', { buttons: [newButton('marketplace', x(1001), 'Beli')] }),
      newBlock('gallery', { images: [{ assetId: PICTURE, alt: x(300) }, { assetId: PICTURE, alt: x(310) }] }),
      newBlock('compare', { columns: ['ZERO', x(81)], rows: [{ label: x(121), cells: ['', x(201)] }] }),
    ],
  }
  const article: PageDoc = { ...good, title: x(151), summary: x(401), topic: x(41), author: x(81), blocks: [newBlock('quote', { text: x(601), name: x(81), role: x(121), url: `https://${x(500)}.id` }), newBlock('image', { caption: x(301) })] }
  const english = (issues: PageIssue[]) => issues.map((one) => fill(one.message, withNames(one.vars, fill)))
  test('a text that is too long is named as on the screen, with how much is too much', () => {
    assert.deepEqual(english(tooLong(long, 'landing')), [
      'Name of the page: 1 character too many. 150 fit.',
      'Short description: 1 character too many. 400 fit.',
      'Title for Google: 2 characters too many. 150 fit.',
      'Description for Google: 3 characters too many. 400 fit.',
      'Opening, Small line above: 1 character too many. 60 fit.',
      'Opening, Big title: 2 characters too many. 120 fit.',
      'Opening, Text: 177 characters too many. 500 fit.',
      'Opening, Picture description: 1 character too many. 300 fit.',
      'Opening, Button 2, What it says: 1 character too many. 60 fit.',
      'Opening, Button 2, Message that is already written: 2 characters too many. 500 fit.',
      'Points, Point 2, Title: 1 character too many. 200 fit.',
      'Points, Point 2, Text: 1 character too many. 2000 fit.',
      'Steps, Step 1, Title: 1 character too many. 200 fit.',
      'Questions, Question 1, Question: 1 character too many. 200 fit.',
      'Questions, Question 1, Answer: 1 character too many. 2000 fit.',
      'Button, Button 1, Address of the product there: 1 character too many. 1000 fit.',
      'Gallery, Picture 2, Picture description: 10 characters too many. 300 fit.',
      'Comparison, Column 2: 1 character too many. 80 fit.',
      'Comparison, Row 1: 1 character too many. 120 fit.',
      'Comparison, Row 1, Column 2: 1 character too many. 200 fit.',
    ])
    assert.deepEqual(english(tooLong(article, 'article')), [
      'Title: 1 character too many. 150 fit.',
      'Summary: 1 character too many. 400 fit.',
      'Topic: 1 character too many. 40 fit.',
      'Author: 1 character too many. 80 fit.',
      'Quote, What they said: 1 character too many. 600 fit.',
      'Quote, Who said it: 1 character too many. 80 fit.',
      'Quote, Who that is: 1 character too many. 120 fit.',
      'Quote, Where they said it: 11 characters too many. 500 fit.',
      'Picture, Picture caption: 1 character too many. 300 fit.',
    ])
    assert.ok(tooLong(long, 'landing').every((one) => one.level === 'block' && one.long))
    assert.deepEqual(says(long).filter((one) => one.includes('too many')).length, 20, 'they are checks like the others, and stop the page')
    assert.deepEqual(tooLong({ ...good, blocks: [newBlock('hero', { text: '🧋'.repeat(500) })] }, 'landing'), [], 'an emoji counts as one character')
    const say = (text: string, vars?: Record<string, string | number>) => fill(indonesian[text] ?? assert.fail(`Not in Indonesian: ${text}`), vars)
    const words = [...tooLong(long, 'landing'), ...tooLong(article, 'article')].map((one) => say(one.message, withNames(one.vars, say)))
    assert.ok(words.includes('Pembuka, Teks: kelebihan 177 karakter. Maksimal 500.') && words.includes('Poin, Poin 2, Judul: kelebihan 1 karakter. Maksimal 200.'), words.join('\n'))
  })
  test('a draft takes such a text, and only refuses what nobody writes by hand', () => {
    const read = (text: string) => readDoc({ blocks: [{ type: 'hero', text }] } as unknown as PageInput, emptyDoc('landing'), 'landing', 'zero').blocks[0] as { text: string }
    assert.equal(read(x(20_000)).text.length, 20_000)
    assert.throws(() => read(x(20_001)), (error: unknown) => error instanceof PageProblem && fill(error.message, withNames(error.vars, fill)) === 'Opening, Text: 19501 characters too many. 500 fit.')
  })
  test('health words need care, and denials are fine', () => {
    assert.deepEqual(healthClaims('Produk ini menyembuhkan diabetes.'), ['menyembuhkan'])
    assert.equal(healthClaims('Berat badan pasti turun dalam 7 hari!').length, 1)
    assert.equal(healthClaims('Terbukti klinis dan 100% aman').length, 2)
    assert.equal(healthClaims('Bebas maag selamanya').length, 1)
    assert.deepEqual(healthClaims('Jenang Gemi bukan obat dan kami tidak mengklaim dapat menyembuhkan penyakit apa pun.'), [])
    assert.deepEqual(healthClaims('Apakah ini obat? Bukan.'), [])
    assert.equal(healthClaims('Bukan hanya enak, tetapi juga mengobati maag.').length, 1)
    assert.deepEqual(healthClaims('Kopi susu yang manis untuk pagi Anda.'), [])
  })
  test('counts reading time and compares versions', () => {
    assert.equal(minutesOf({ ...good, blocks: [newBlock('text', { text: 'kata '.repeat(620) })] }), 3)
    const a: PageDoc = { ...good, blocks: [newBlock('text', { text: 'Satu dua tiga' }), newBlock('note', { text: 'x' })] }
    const b: PageDoc = { ...a, title: 'Teh', blocks: [a.blocks[1], { ...a.blocks[0], text: 'Satu empat tiga' } as Block, newBlock('text', { text: 'Baru' })] }
    assert.deepEqual(comparePages(a, b).map((c) => c.kind).sort(), ['added', 'changed', 'changed', 'moved'])
    assert.deepEqual(comparePages(a, a), [])
    assert.deepEqual(diffWords('Satu dua tiga', 'Satu empat tiga'), [{ t: 'same', v: 'Satu ' }, { t: 'gone', v: 'dua' }, { t: 'new', v: 'empat' }, { t: 'same', v: ' tiga' }])
  })
})

/* ---- With a database, and over HTTP like the websites ---- */

let kit: Seed
let home: string
let server: Server
let base: string

async function call(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; headers: Record<string, any>; text: string; json: any }>((resolve, reject) => {
    const req = request(base + path, { method: init.method ?? 'GET', headers: init.headers }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (p) => parts.push(p))
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8')
        let json = null
        try { json = JSON.parse(text) } catch { /* not JSON */ }
        resolve({ status: res.statusCode!, headers: res.headers, text, json })
      })
    })
    req.on('error', reject)
    req.end(init.body)
  })
}

const picture = (brand: BrandId) => ({ assetId: kit.asset(brand, brand === 'zero' ? 'zero-coffee' : brand === 'zfit' ? 'zfit-acvs-1' : 'jg-bowls'), alt: 'Foto produk' })
const landing = (brand: BrandId, title: string, more: object = {}) => ({
  kind: 'landing' as const,
  title,
  summary: 'Ringkasan halaman ini.',
  blocks: [newBlock('hero', { title, image: picture(brand), buttons: [newButton('product', brand === 'jenang-gemi' ? 'bubur' : 'syrup', 'Beli')] }), newBlock('text', { text: 'Isi pertama halaman ini.' })],
  ...more,
})
const v = (p: PageFull) => ({ version: p.version })
const vr = (p: PageFull) => ({ version: p.version, revision: p.revision })
function online(brand: BrandId, title: string, more: object = {}) {
  let page = pages.createPage(kit.ctx(brand), landing(brand, title, more) as any)
  page = pages.submitPage(kit.ctx(brand), page.id, v(page))
  page = pages.approvePage(kit.ctx(brand, 'approver'), page.id, vr(page))
  return pages.publishPage(kit.ctx(brand, 'approver'), page.id, vr(page))
}
const retext = (page: PageFull, text: string) => ({ blocks: page.doc.blocks.map((b) => (b.type === 'text' ? { ...b, text } : b)) })
const feed = (page: PageFull, site = 'zero') => call(`/api/site/${site}/page?kind=${page.kind}&slug=${page.doc.slug}`)

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'zfm-pages-'))
  kit = await openSeed({ APP_MODE: 'test', APP_HOME: home, APP_ORIGIN: 'http://localhost:4499' })
  server = createServer((req, res) => void serve(kit.app, req, res))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => {
  server.close()
  kit.app.db.close?.()
  rmSync(home, { recursive: true, force: true })
})

describe('writing', () => {
  test('ZERO and ZFIT share addresses, Jenang Gemi has its own', () => {
    const a = pages.createPage(kit.ctx('zero'), landing('zero', 'Alamat bersama') as any)
    assert.equal(a.path, '/p/alamat-bersama/')
    refuses(() => pages.createPage(kit.ctx('zfit'), landing('zfit', 'Alamat bersama', { slug: 'alamat-bersama' }) as any), 409, 'address-taken')
    assert.equal(pages.createPage(kit.ctx('zfit'), landing('zfit', 'Alamat bersama') as any).path, '/p/alamat-bersama-2/', 'an address from the title gets a number')
    assert.equal(pages.createPage(kit.ctx('jenang-gemi'), landing('jenang-gemi', 'Alamat bersama') as any).path, '/p/alamat-bersama/')
    const article = pages.createPage(kit.ctx('zfit'), { kind: 'article', title: 'Alamat bersama', topic: 'keeping-fit' } as any)
    assert.equal(article.path, '/articles/keeping-fit/alamat-bersama/', 'a landing page and an article may share a name')
    assert.equal(pages.checkAddress(kit.ctx('zfit'), { kind: 'landing', slug: 'alamat-bersama' }).next, 'alamat-bersama-3')
  })
  test('small saves of one person stay in one version', () => {
    let page = pages.createPage(kit.ctx('zero'), landing('zero', 'Banyak simpanan') as any)
    for (const text of ['a', 'ab', 'abc']) page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, text) })
    assert.equal(page.revision, 1)
    assert.equal(page.version, 4)
    const same = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'abc') })
    assert.equal(same.version, page.version, 'saving the same again writes nothing')
    page = pages.savePage(kit.ctx('zero', 'claude'), page.id, { ...v(page), ...retext(page, 'dari Claude') })
    assert.equal(page.revision, 2, 'somebody else starts a new version')
    page = pages.submitPage(kit.ctx('zero', 'claude'), page.id, v(page))
    page = pages.savePage(kit.ctx('zero', 'claude'), page.id, { ...v(page), ...retext(page, 'setelah dikirim') })
    assert.equal(page.revision, 3, 'so does a change after somebody was asked to look')
    assert.equal(page.status, 'review')
    page = kit.at(kit.now + 2 * HOUR, () => pages.savePage(kit.ctx('zero', 'claude'), page.id, { ...v(page), ...retext(page, 'dua jam kemudian') }))
    assert.equal(page.revision, 4, 'and so does a new sitting')
    assert.equal(pages.getRevision(kit.ctx('zero'), page.id, 1).doc.blocks[1].type, 'text')
  })
  test('one text that is too long keeps nothing else from being saved, and never goes online', () => {
    const ctx = kit.ctx('zero')
    const boss = kit.ctx('zero', 'approver')
    const opening = (page: PageFull, text: string) => ({ blocks: page.doc.blocks.map((b) => (b.type === 'hero' ? { ...b, text } : b)) })
    const stopped = (run: () => unknown) => assert.throws(run, (error: unknown) => error instanceof Problem && error.status === 422 && error.code === 'not-ready' && error.text === 'Opening, Text: 177 characters too many. 500 fit.')
    let page = online('zero', 'Satu teks terlalu panjang')
    page = pages.savePage(ctx, page.id, { ...v(page), ...opening(page, x(677)), summary: 'Ringkasan baru.' })
    assert.deepEqual([page.doc.summary, (page.doc.blocks[0] as { text: string }).text.length, page.status], ['Ringkasan baru.', 677, 'draft'])
    assert.deepEqual(page.issues.filter((one) => one.level === 'block').map(({ block, field, long }) => [block, field, long]), [[page.doc.blocks[0].id, 'text', true]])
    stopped(() => pages.submitPage(ctx, page.id, v(page)))
    stopped(() => pages.approvePage(boss, page.id, vr(page)))
    // It fits, somebody is asked to look, and then it gets too long again.
    page = pages.savePage(ctx, page.id, { ...v(page), ...opening(page, 'Cukup dua kalimat.') })
    page = pages.submitPage(ctx, page.id, v(page))
    page = pages.savePage(ctx, page.id, { ...v(page), ...opening(page, x(677)) })
    assert.equal(page.status, 'review')
    stopped(() => pages.approvePage(boss, page.id, vr(page)))
    refuses(() => pages.publishPage(boss, page.id, vr(page)), 409, 'not-approved')
    refuses(() => pages.savePage(ctx, page.id, { ...v(page), ...opening(page, x(20_001)) }), 400, 'invalid')
  })
  test('a page without a title is saved too, and lists go on calling it by its last name', () => {
    let page = pages.createPage(kit.ctx('zero'), landing('zero', 'Judul yang dihapus') as any)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), title: '', summary: 'Ringkasan baru.' })
    assert.deepEqual([page.doc.title, page.doc.summary, page.title], ['', 'Ringkasan baru.', 'Judul yang dihapus'])
    refuses(() => pages.submitPage(kit.ctx('zero'), page.id, v(page)), 422, 'not-ready')
  })
  test('who keeps one of two versions leaves the other one in the history', () => {
    let page = pages.createPage(kit.ctx('zero'), landing('zero', 'Dari dua perangkat') as any)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'dari ponsel') })
    assert.equal(page.revision, 1)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'dari laptop'), apart: true })
    assert.equal(page.revision, 2)
    const old = pages.getRevision(kit.ctx('zero'), page.id, 1).doc.blocks[1]
    assert.equal(old.type === 'text' && old.text, 'dari ponsel')
  })
  test('two people never overwrite each other', () => {
    const page = pages.createPage(kit.ctx('zero'), landing('zero', 'Dua orang') as any)
    pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'satu') })
    refuses(() => pages.savePage(kit.ctx('zero', 'manager'), page.id, { ...v(page), ...retext(page, 'dua') }), 409, 'stale')
  })
  test('a brand cannot see or use what belongs to another one', () => {
    const page = pages.createPage(kit.ctx('zero'), landing('zero', 'Rahasia ZERO') as any)
    refuses(() => pages.getPage(kit.ctx('jenang-gemi'), page.id), 404)
    refuses(() => pages.getPage(kit.ctx('zfit'), page.id), 404)
    refuses(() => pages.createPage(kit.ctx('zero'), landing('zero', 'Foto orang lain', { blocks: [newBlock('image', { image: { assetId: kit.asset('jenang-gemi', 'jg-bowls'), alt: 'x' } })] }) as any), 404)
    assert.ok(!pages.choices(kit.ctx('zfit')).pages.some((p) => p.id === page.id), 'a draft of ZERO is not offered to ZFIT')
    assert.ok(!pages.choices(kit.ctx('jenang-gemi')).pages.some((p) => p.title === 'Rahasia ZERO'))
  })
  test('the other brand on the website knows what is online, not what somebody is writing', () => {
    const secret = pages.createPage(kit.ctx('zfit'), { kind: 'landing', title: 'Belum ada yang tahu', template: 'launch' })
    const target = online('zero', 'Halaman untuk semua')
    let page = online('zfit', 'Kopi untuk pagi hari', { blocks: [...landing('zfit', 'Kopi untuk pagi hari').blocks, newBlock('text', { text: `Baca [ini](${target.path}).` })] })
    const place = (path: string) => placesIn(kit.ctx('zero'), `Lihat ${kit.app.config.sites.zfit}${path}`).map(({ name, dead }) => [name, dead])
    assert.deepEqual(place(secret.path), [], 'a page that was never online is not mentioned')
    const known = (brand: BrandId) => [pages.choices(kit.ctx(brand)).pages.find((p) => p.id === page.id)?.title, factsFor(kit.ctx(brand), 'landing').page(page.id)?.title]
    /** What ZERO reads about it: in the check of a post that leads there, and in the list of what leads to a page of its own. */
    const read = () => [...place(page.path), ...pages.leadsHere(kit.ctx('zero'), target.id).map((one) => one.title)]
    assert.deepEqual(read(), [['Kopi untuk pagi hari', ''], 'Kopi untuk pagi hari'])
    page = pages.savePage(kit.ctx('zfit'), page.id, { ...v(page), title: 'RAHASIA: kopi baru 1 Februari' })
    assert.deepEqual(known('zfit'), ['RAHASIA: kopi baru 1 Februari', 'RAHASIA: kopi baru 1 Februari'])
    assert.deepEqual(known('zero'), ['Kopi untuk pagi hari', 'Kopi untuk pagi hari'])
    page = pages.submitPage(kit.ctx('zfit'), page.id, v(page))
    page = pages.approvePage(kit.ctx('zfit', 'approver'), page.id, vr(page))
    assert.deepEqual(known('zero'), ['Kopi untuk pagi hari', 'Kopi untuk pagi hari'], 'approved is not online yet')
    assert.deepEqual(read(), [['Kopi untuk pagi hari', ''], 'Kopi untuk pagi hari'])
    page = pages.publishPage(kit.ctx('zfit', 'approver'), page.id, vr(page))
    assert.deepEqual(known('zero'), ['RAHASIA: kopi baru 1 Februari', 'RAHASIA: kopi baru 1 Februari'])
    page = pages.takeOffline(kit.ctx('zfit', 'approver'), page.id, v(page))
    assert.deepEqual(known('zero'), [undefined, undefined])
    assert.deepEqual(read(), [['kopi-untuk-pagi-hari', 'offline']])
  })
  test('only a finished page can be handed in', () => {
    const page = pages.createPage(kit.ctx('zero'), { kind: 'landing', title: 'Belum selesai', template: 'launch' })
    refuses(() => pages.submitPage(kit.ctx('zero'), page.id, v(page)), 422, 'not-ready')
    assert.ok(page.issues.some((i) => i.level === 'block'))
  })
  test('putting away frees the address, and undo brings the page back', () => {
    let page = pages.createPage(kit.ctx('zero'), landing('zero', 'Akan disimpan') as any)
    pages.archivePage(kit.ctx('zero'), page.id, v(page))
    refuses(() => pages.getPage(kit.ctx('zero'), page.id), 404)
    page = pages.restorePage(kit.ctx('zero'), page.id)
    assert.equal(page.status, 'draft')
    pages.archivePage(kit.ctx('zero'), page.id, v(page))
    pages.createPage(kit.ctx('zfit'), landing('zfit', 'Akan disimpan') as any)
    page = pages.restorePage(kit.ctx('zero'), page.id)
    assert.equal(page.path, '/p/akan-disimpan-2/', 'another page has the address now, so this one gets the next')
    assert.equal(page.doc.slug, 'akan-disimpan-2')
    assert.equal(pages.restorePage(kit.ctx('zero'), page.id).version, page.version, 'when somebody else was faster, it is simply here')
    refuses(() => pages.restorePage(kit.ctx('zfit'), page.id), 404)
  })
  test('a page without a title is still called by its last name', () => {
    let page = pages.createPage(kit.ctx('zero'), landing('zero', 'Kopi pagi') as any)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), title: '' })
    assert.deepEqual([page.doc.title, page.title], ['', 'Kopi pagi'])
    assert.equal(pages.choices(kit.ctx('zero')).pages.find((one) => one.id === page.id)?.title, 'Kopi pagi')
    const other = pages.createPage(kit.ctx('zero'), { ...landing('zero', 'Penunjuk jalan'), blocks: [{ type: 'hero', title: 'Ke kopi', buttons: [{ label: 'Lihat', kind: 'page', value: page.id }] }] } as any)
    assert.ok(other.issues.some((one) => one.vars?.title === 'Kopi pagi'), 'also in the check of a button that leads there')
  })
  test('the note for the reviewer can still be changed once the page waits for them', () => {
    let page = pages.createPage(kit.ctx('zero'), landing('zero', 'Catatan') as any)
    page = pages.submitPage(kit.ctx('zero'), page.id, { ...v(page), note: 'Tolong lihat harganya.' })
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), note: 'Tolong lihat harganya, dan fotonya.' })
    assert.deepEqual([page.status, page.revision, page.reply?.text], ['review', 1, 'Tolong lihat harganya, dan fotonya.'])
  })
})

describe('approving', () => {
  test('agents and writers write, but never decide', () => {
    let page = pages.createPage(kit.ctx('zero', 'claude'), { ...landing('zero', 'Dari Claude'), submit: true } as any)
    assert.equal(page.status, 'review')
    for (const who of ['claude', 'creator'] as const) {
      refuses(() => pages.approvePage(kit.ctx('zero', who), page.id, vr(page)), 403)
      refuses(() => pages.sendBackPage(kit.ctx('zero', who), page.id, { ...v(page), note: 'tidak' }), 403)
      refuses(() => pages.takeOffline(kit.ctx('zero', who), page.id, v(page)), 403)
    }
    // Also not when the person behind the agent may approve.
    const strong = kit.ctx('zero', 'claude')
    if (strong.actor.type === 'agent') strong.actor.memberships = { zero: { role: 'manager', profit: true } }
    refuses(() => pages.approvePage(strong, page.id, vr(page)), 403, 'person-only')
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    refuses(() => pages.publishPage(strong, page.id, vr(page)), 403, 'person-only')
    refuses(() => pages.publishPage(kit.ctx('zero'), page.id, vr(page)), 403)
    const names = kit.app.tools.list.map((t) => t.name).filter((n) => n.startsWith('page'))
    assert.deepEqual(names.sort(), ['page_guide', 'pages_create', 'pages_delete_draft', 'pages_get', 'pages_list', 'pages_save', 'pages_submit'])
  })
  test('an app deletes only a draft of its own', async () => {
    const claude = kit.ctx('zero', 'claude')
    const run = (args: object) => kit.app.tools.find('pages_delete_draft')!.run(claude, args) as any
    const wrote = (title: string, more = {}) => pages.createPage(claude, { ...landing('zero', title), ...more } as any)
    const draft = wrote('Salah tulis')
    refuses(() => run({ page_id: draft.id, version: draft.version + 1 }), 409, 'stale')
    assert.equal(run({ page_id: draft.id, version: draft.version }).deleted, true)
    refuses(() => pages.getPage(claude, draft.id), 404)
    // What a reviewer sent back is still being written.
    let page = wrote('Tidak jadi', { submit: true })
    refuses(() => run({ page_id: page.id, version: page.version }), 409)
    page = pages.sendBackPage(kit.ctx('zero', 'approver'), page.id, { ...v(page), note: 'Tidak perlu.' })
    assert.equal(run({ page_id: page.id, version: page.version }).deleted, true)
    // Approved, online, or written by a person: only people take it away. A change of an approved version is no draft of the app either.
    page = wrote('Disetujui', { submit: true })
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    refuses(() => run({ page_id: page.id, version: page.version }), 403)
    page = pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page))
    refuses(() => run({ page_id: page.id, version: page.version }), 409, 'online')
    const hers = pages.createPage(kit.ctx('zero'), landing('zero', 'Tulisan Putri') as any)
    refuses(() => run({ page_id: hers.id, version: hers.version }), 403)
  })
  test('an approval belongs to one version and ends with a change', () => {
    let page = pages.createPage(kit.ctx('zero'), { ...landing('zero', 'Persetujuan'), submit: true } as any)
    refuses(() => pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page)), 409, 'not-approved')
    refuses(() => pages.approvePage(kit.ctx('zero', 'approver'), page.id, { ...v(page), revision: 9 }), 409, 'stale')
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    assert.equal(page.approved?.revision, 1)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'Sesudah disetujui.') })
    assert.equal(page.status, 'draft')
    assert.equal(page.approved, null)
    assert.equal(page.revision, 2)
    refuses(() => pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page)), 409, 'not-approved')
  })
  test('an approval that waits for its publishing is not lost by the way', () => {
    const said = () => kit.app.attention.flatMap((list) => list(kit.ctx('zero', 'approver'))).find((one) => one.key === 'pages-approval-lost')?.vars?.n ?? 0
    const before = Number(said())
    const claude = kit.ctx('zero', 'claude')
    let page = pages.createPage(claude, { ...landing('zero', 'Menunggu terbit'), submit: true } as any)
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    // An app has to ask its person first, and a writer cannot delete what an approver decided.
    refuses(() => pages.savePage(claude, page.id, { ...v(page), ...retext(page, 'Isi lain.') }), 409, 'approved')
    refuses(() => pages.archivePage(claude, page.id, v(page)), 403)
    refuses(() => pages.archivePage(kit.ctx('zero'), page.id, v(page)), 403)
    assert.equal(pages.getPage(claude, page.id).status, 'approved')
    assert.equal(said(), before)
    page = pages.savePage(claude, page.id, { ...v(page), ...retext(page, 'Isi lain.'), giveUpApproval: true })
    assert.equal(page.status, 'draft')
    assert.equal(said(), before + 1, 'whoever approved it hears that it changed')
    page = pages.submitPage(claude, page.id, v(page))
    assert.equal(said(), before, 'it is in review again, and the overview says that already')
    // The next version of a page that is online was never waited for.
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    page = pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page))
    page = pages.savePage(claude, page.id, { ...v(page), ...retext(page, 'Versi berikutnya.') })
    assert.equal(page.status, 'draft')
    assert.equal(said(), before)
  })
  test('Undo of a deletion brings the page back as it was', () => {
    const again = (who: 'creator' | 'approver') => {
      let page = pages.createPage(kit.ctx('zero'), { ...landing('zero', `Dihapus ${who}`), submit: true } as any)
      page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
      pages.archivePage(kit.ctx('zero', 'approver'), page.id, v(page))
      return pages.restorePage(kit.ctx('zero', who), page.id)
    }
    const page = again('approver')
    assert.deepEqual([page.status, page.approved?.revision, page.path], ['approved', 1, '/p/dihapus-approver/'])
    assert.equal(pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page)).online, true)
    assert.deepEqual([again('creator').status, again('creator').approved], ['review', null], 'only an approver brings an approval back')
  })
  test('a page comes back with a note, and its next version is marked as changed', () => {
    let page = pages.createPage(kit.ctx('zero'), { ...landing('zero', 'Dikembalikan'), submit: true } as any)
    for (const note of [' ', 'Teks:', 'Teks:\nGambar: ']) refuses(() => pages.sendBackPage(kit.ctx('zero', 'approver'), page.id, { ...v(page), note }), 400)
    page = pages.sendBackPage(kit.ctx('zero', 'approver'), page.id, { ...v(page), note: 'Judulnya terlalu panjang.' })
    assert.equal(page.status, 'sent_back')
    assert.equal(page.note?.text, 'Judulnya terlalu panjang.')
    assert.equal(page.changed, false)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), title: 'Pendek' })
    assert.equal(page.status, 'sent_back', 'the note stays while somebody works on it')
    page = pages.submitPage(kit.ctx('zero'), page.id, { ...v(page), note: 'Sudah dipendekkan.' })
    assert.equal(page.changed, true)
    assert.equal(page.reply?.text, 'Sudah dipendekkan.')
    assert.equal(page.before?.revision, 1)
    assert.equal(page.before?.doc.title, 'Dikembalikan')
  })
  test('a broken page is not approved', () => {
    let page = pages.createPage(kit.ctx('zero'), { ...landing('zero', 'Nanti rusak'), submit: true } as any)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), blocks: [...page.doc.blocks, newBlock('points')] })
    refuses(() => pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page)), 422, 'not-ready')
  })
  test('content that was changed behind our back is not published', () => {
    let page = pages.createPage(kit.ctx('zero'), { ...landing('zero', 'Diubah diam-diam'), submit: true } as any)
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    kit.app.db.run("UPDATE page_revisions SET content = replace(content, 'Isi pertama', 'Isi lain') WHERE page_id=?", page.id)
    refuses(() => pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page)), 409, 'stale')
  })
})

describe('the feed', () => {
  test('answers 404 before, 200 while and 410 after a page is online', async () => {
    let page = pages.createPage(kit.ctx('zero'), { ...landing('zero', 'Hidup dan mati'), submit: true } as any)
    let answer = await feed(page)
    assert.equal(answer.status, 404)
    assert.deepEqual(answer.json, { ok: false })
    assert.equal(answer.headers['cache-control'], 'no-store')
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    assert.equal((await feed(page)).status, 404, 'approved is not published')
    page = pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page))
    answer = await feed(page)
    assert.equal(answer.status, 200)
    assert.equal(answer.headers['cache-control'], 'public, max-age=60')
    const { page: seen } = answer.json
    assert.deepEqual([seen.kind, seen.slug, seen.brand, seen.lang, seen.title, seen.revision, seen.minutes], ['landing', 'hidup-dan-mati', 'zero', 'id', 'Hidup dan mati', 1, 0])
    assert.deepEqual(seen.products, ['syrup'])
    assert.equal(seen.seo.index, false)
    assert.equal(seen.seo.description, 'Ringkasan halaman ini.')
    assertContract(seen.html)
    assert.equal((await call(`/api/site/zero/page?kind=landing&slug=hidup-dan-mati`, { headers: { 'If-None-Match': answer.headers.etag } })).status, 304)
    assert.equal((await feed(page, 'jenang-gemi')).status, 404, 'not on the other website')
    page = pages.takeOffline(kit.ctx('zero', 'approver'), page.id, v(page))
    answer = await feed(page)
    assert.equal(answer.status, 410)
    assert.deepEqual(answer.json, { ok: false, gone: true })
    pages.archivePage(kit.ctx('zero'), page.id, v(page))
    assert.equal((await feed(page)).status, 410, 'also after it was put away')
  })
  test('shows the published version while somebody writes the next one, and rolls back', async () => {
    let page = online('zero', 'Dua versi')
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'Isi kedua halaman ini.') })
    assert.equal(page.liveRevision, 1)
    let seen = (await feed(page)).json.page
    assert.ok(seen.html.includes('Isi pertama') && !seen.html.includes('Isi kedua'))
    assert.equal(seen.revision, 1)
    page = pages.submitPage(kit.ctx('zero'), page.id, v(page))
    page = pages.approvePage(kit.ctx('zero', 'approver'), page.id, vr(page))
    assert.ok((await feed(page)).json.page.html.includes('Isi pertama'), 'approving alone changes nothing')
    page = kit.at(kit.now + DAY, () => pages.publishPage(kit.ctx('zero', 'approver'), page.id, vr(page)))
    seen = (await feed(page)).json.page
    assert.ok(seen.html.includes('Isi kedua'))
    assert.ok(seen.updated_at > seen.published_at)
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'Isi ketiga halaman ini.') })
    refuses(() => pages.rollBackPage(kit.ctx('zero', 'approver'), page.id, { ...v(page), revision: 3 }), 409, 'not-approved')
    refuses(() => pages.rollBackPage(kit.ctx('zero'), page.id, { ...v(page), revision: 1 }), 403)
    page = pages.rollBackPage(kit.ctx('zero', 'approver'), page.id, { ...v(page), revision: 1 })
    seen = (await feed(page)).json.page
    assert.ok(seen.html.includes('Isi pertama'))
    assert.equal(seen.revision, 1)
    assert.ok(JSON.stringify(page.doc).includes('Isi ketiga'), 'the draft is not touched')
    refuses(() => pages.savePage(kit.ctx('zero'), page.id, { ...v(page), slug: 'alamat-lain' }), 409, 'address-fixed')
  })
  test('only a version that was online, and that nobody sent back since, goes online again', async () => {
    const dimas = kit.ctx('zero', 'approver')
    const marked = (page: PageFull) => page.revisions.map((r) => [r.revision, r.live ? 'live' : '', r.approved ? 'approved' : '', r.again ? 'again' : ''].filter(Boolean).join(' '))
    let page = online('zero', 'Harga lama')
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'Harga salah.'), submit: true })
    page = pages.approvePage(dimas, page.id, vr(page))
    assert.deepEqual(marked(page), ['2 approved', '1 live approved'])
    refuses(() => pages.rollBackPage(dimas, page.id, { ...v(page), revision: 2 }), 409, 'not-approved')
    page = pages.sendBackPage(kit.ctx('zero', 'manager'), page.id, { ...v(page), note: 'Harga salah, jangan dipakai' })
    assert.deepEqual(marked(page), ['2', '1 live approved'], 'what came back is not approved any more')
    refuses(() => pages.publishPage(dimas, page.id, vr(page)), 409, 'not-approved')
    refuses(() => pages.rollBackPage(dimas, page.id, { ...v(page), revision: 2 }), 409, 'not-approved')
    assert.ok((await feed(page)).json.page.html.includes('Isi pertama'))
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'Harga benar.'), submit: true })
    page = pages.approvePage(dimas, page.id, vr(page))
    page = pages.publishPage(dimas, page.id, vr(page))
    assert.deepEqual(marked(page), ['3 live approved', '2', '1 approved again'])
    page = pages.rollBackPage(dimas, page.id, { ...v(page), revision: 1 })
    assert.deepEqual(marked(page), ['3 approved again', '2', '1 live approved'])
    // Off the website, the last version can still come back.
    page = pages.takeOffline(dimas, page.id, v(page))
    page = pages.rollBackPage(dimas, page.id, { ...v(page), revision: 3 })
    assert.ok((await feed(page)).json.page.html.includes('Harga benar'))
  })
  test('whoever takes a page away reads what still leads there, and the overview keeps saying it', () => {
    const dimas = kit.ctx('zero', 'approver')
    const said = () => kit.app.attention.flatMap((list) => list(dimas)).filter((one) => one.key.startsWith('lead.')).map((one) => [one.key, one.level, one.vars?.title])
    let to = online('zero', 'Halaman tujuan')
    const button = (value: string) => ({ blocks: [newBlock('hero', { title: 'Beranda promo', image: picture('zero'), buttons: [newButton('page', value, 'Lihat')] }), newBlock('text', { text: `Baca [ini](/p/halaman-tujuan/).` })] })
    const from = online('zero', 'Beranda promo', button(to.id))
    pages.createPage(kit.ctx('zero'), landing('zero', 'Hanya draf', button(to.id)) as any)
    assert.deepEqual(pages.leadsHere(kit.ctx('zero'), to.id), [{ kind: 'page', id: from.id, title: 'Beranda promo', online: true }], 'a draft does not lead anybody anywhere')
    assert.deepEqual(said(), [])
    to = pages.takeOffline(dimas, to.id, v(to))
    assert.deepEqual(said(), [[`lead.offline:${to.id}`, 'red', 'Beranda promo']])
    assert.deepEqual(pages.archivePage(kit.ctx('zero'), to.id, v(to)).leads.map((one) => one.id), [from.id])
    assert.deepEqual(said(), [[`lead.gone:${to.id}`, 'red', 'Beranda promo']])
    pages.takeOffline(dimas, from.id, v(from))
    // Approved to go online again, so it still counts until somebody deletes it.
    pages.archivePage(kit.ctx('zero'), from.id, v(pages.getPage(kit.ctx('zero'), from.id)))
    assert.deepEqual(said(), [])
  })
  test('lists what is online, newest first', async () => {
    const page = kit.at(kit.now + 2 * DAY, () => online('zfit', 'Paling baru'))
    const list = (await call('/api/site/zero/pages?kind=landing')).json
    assert.equal(list.ok, true)
    assert.equal(list.pages[0].slug, page.doc.slug)
    assert.equal(list.pages[0].brand, 'zfit')
    assert.ok(!list.pages.some((p: any) => p.slug === 'dikembalikan'))
    assert.deepEqual((await call('/api/site/jenang-gemi/pages?kind=article')).json, { ok: true, pages: [] })
    assert.equal((await call('/api/site/other/pages?kind=landing')).status, 404)
    assert.equal((await call('/api/site/zero/pages?kind=secret')).status, 404)
  })
  test('gives out pictures of published pages only', async () => {
    const page = online('jenang-gemi', 'Dengan foto')
    const src = new URL((await feed(page, 'jenang-gemi')).json.page.html.match(/src="([^"]+)"/)[1])
    assert.equal(src.origin, 'http://localhost:4499')
    const answer = await call(src.pathname)
    assert.equal(answer.status, 200)
    assert.equal(answer.headers['content-type'], 'image/jpeg')
    assert.equal(answer.headers['x-robots-tag'], 'all')
    assert.equal((await call(src.pathname.replace('jenang-gemi', 'zero'))).status, 404)
    assert.equal((await call(`/api/site/jenang-gemi/media/${kit.asset('jenang-gemi', 'jg-banner')}.jpg`)).status, 404)
    pages.takeOffline(kit.ctx('jenang-gemi', 'approver'), page.id, v(page))
    assert.equal((await call(src.pathname)).status, 404)
  })
  test('a preview needs its secret address, which changes and runs out', async () => {
    // A picture that no published page uses.
    let page = pages.createPage(kit.ctx('zero'), landing('zero', 'Pratinjau', { blocks: [newBlock('image', { image: { assetId: kit.asset('zero', 'zero-mini'), alt: 'Botol kecil' } }), newBlock('text', { text: 'Isi pertama halaman ini.' })] }) as any)
    const token = (p: PageFull) => new URL(p.previewUrl).searchParams.get('token')!
    const see = (t: string, site = 'zero') => call(`/api/site/${site}/preview?token=${t}`)
    const first = token(page)
    assert.match(first, /^[A-Za-z0-9._-]{8,300}$/, 'both websites accept this form')
    const answer = await see(first)
    assert.equal(answer.status, 200)
    assert.equal(answer.headers['cache-control'], 'private, no-store')
    assert.equal(answer.json.page.seo.index, false)
    assert.ok(answer.json.page.html.includes('Isi pertama'))
    const src = new URL(answer.json.page.html.match(/src="([^"]+)"/)[1].replace('&#61;', '='))
    assert.equal((await call(src.pathname + src.search)).status, 200)
    assert.equal((await call(src.pathname)).status, 404, 'the picture is not public yet')
    assert.equal((await see(first, 'jenang-gemi')).status, 404)
    // Always another letter, whatever the address happens to start or end with
    const other = (c: string) => (c === 'a' ? 'b' : 'a')
    assert.equal((await see(other(first[0]) + first.slice(1))).status, 404)
    assert.equal((await see(first.slice(0, -1) + other(first.at(-1)!))).status, 404)
    assert.equal((await see('')).status, 404)
    page = pages.renewPreview(kit.ctx('zero'), page.id)
    assert.notEqual(token(page), first)
    assert.equal((await see(first)).status, 404)
    const late = token(page).replace(/\..*/, '.' + Math.floor((kit.now - MINUTE) / 1000).toString(36))
    kit.app.db.run('UPDATE pages SET preview=? WHERE id=?', late, page.id)
    assert.equal((await see(late)).status, 404, 'too old')
  })
})

describe('short links and counting', () => {
  let page: PageFull
  const code = 'k7m2qd'
  before(() => {
    page = online('zero', 'Tujuan kampanye')
    const { db } = kit.app
    const by = '{}'
    db.run("INSERT INTO campaigns (id, brand_id, seq, code, name, status, created_by, created_at, updated_at) VALUES ('ca_0000000000000001', 'zero', 901, 'ZERO-0901', 'Uji', 'active', ?, 1, 1)", by)
    const link = (id: string, c: string, kind: string, url: string, pageId: string | null, status = 'active') =>
      db.run(
        "INSERT INTO links (id, brand_id, campaign_id, code, label, placement, dest_kind, dest_url, page_id, utm_source, utm_medium, utm_campaign, status, created_by, created_at, updated_at) VALUES (?, 'zero', 'ca_0000000000000001', ?, 'Bio', 'bio', ?, ?, ?, 'instagram', 'social', 'ZERO-0901', ?, ?, 1, 1)",
        id, c, kind, url, pageId, status, by,
      )
    link('li_0000000000000001', code, 'page', 'https://zerofoods.id/p/lama/', page.id)
    link('li_0000000000000002', 'shp234', 'marketplace', 'https://shopee.co.id/zero', null)
    link('li_0000000000000003', 'mat234', 'url', 'https://zerofoods.id/', null, 'off')
    link('li_0000000000000004', 'bad234', 'url', 'javascript:alert(1)', null)
  })
  const post = (events: unknown, headers: Record<string, string> = { Origin: 'https://zerofoods.id' }, site = 'zero') =>
    call(`/api/site/${site}/collect`, { method: 'POST', headers: { 'Content-Type': 'text/plain', ...headers }, body: typeof events === 'string' ? events : JSON.stringify({ events }) })
  const total = (where = '1=1') => kit.app.db.get(`SELECT coalesce(sum(n), 0) AS n FROM site_counts WHERE ${where}`)!.n as number
  const visit = (mark: string, more: object = {}) => ({ event: 'visit', link: code, page: 'landing/tujuan-kampanye', brand: 'zero', mark, ...more })

  test('a link leads to its page with the campaign in the address', async () => {
    const answer = await call(`/api/site/zero/link/${code}`)
    assert.equal(answer.headers['cache-control'], 'public, max-age=300')
    assert.equal(answer.json.kind, 'page')
    const url = new URL(answer.json.url)
    assert.equal(url.origin + url.pathname, 'https://zerofoods.id/p/tujuan-kampanye/')
    assert.equal(url.searchParams.get('mk'), code)
    assert.equal((await call('/api/site/zero/link/shp234')).json.url, 'https://shopee.co.id/zero', 'the real address, not /go/ again')
    assert.equal((await call('/api/site/zero/link/mat234')).status, 404, 'switched off')
    assert.equal((await call('/api/site/zero/link/bad234')).status, 404, 'never anything but https')
    assert.equal((await call('/api/site/zero/link/zzzzzz')).status, 404)
    assert.equal((await call(`/api/site/jenang-gemi/link/${code}`)).status, 404)
  })
  test('one visit counts once', async () => {
    const before = total()
    const answer = await post([visit('mark-000001')])
    assert.equal(answer.status, 204)
    assert.equal(answer.headers['access-control-allow-origin'], 'https://zerofoods.id')
    await post([visit('mark-000001')])
    await post([visit('mark-000002')])
    assert.equal(total(`page_id='${page.id}' AND link_code='${code}' AND event='visit'`), 2)
    assert.equal(total(), before + 2)
    await post([visit('mark-000001', { event: 'checkout' })])
    const card = pages.listPages(kit.ctx('zero')).pages.find((p) => p.id === page.id)!
    assert.deepEqual([card.visits, card.checkouts], [2, 1])
    // The website only knows that an order was made. Calling it an order made unpaid ones look like sales, also to an assistant.
    const [told] = ((await kit.app.tools.find('pages_list')!.run(kit.ctx('zero'), { search: card.title })) as any).pages
    assert.deepEqual([told.visits, told.checkouts, 'orders' in told, 'orders' in card], [2, 1, false, false])
    assert.equal(pages.listPages(kit.ctx('jenang-gemi')).counted, false, 'no report is not the same as zero')
  })
  test('nothing about a person is kept', () => {
    const rows = JSON.stringify([kit.app.db.all('SELECT * FROM site_marks'), kit.app.db.all('SELECT * FROM site_counts'), kit.app.db.all('SELECT * FROM limits')])
    assert.ok(!rows.includes('mark-0000') && !rows.includes('127.0.0.1'))
    assert.match(kit.app.db.get('SELECT id FROM site_marks LIMIT 1')!.id, /^[0-9a-f]{64}$/)
  })
  test('refuses what it does not know, always with the same answer', async () => {
    const before = total()
    for (const body of ['', 'nonsense', '[]', '{"events":{}}', JSON.stringify({ events: Array.from({ length: 11 }, (_, i) => visit(`many-0000${i}`)) }), 'x'.repeat(5000)]) assert.equal((await post(body)).status, 204)
    for (const wrong of [visit('mark-1', {}), visit('bad mark with spaces'), visit('mark-000010', { event: 'order' }), visit('mark-000011', { event: 5 }), visit('mark-000012', { page: {} }), null, 7]) assert.equal((await post([wrong])).status, 204)
    assert.equal((await post([visit('mark-000013')], { Origin: 'https://evil.example' })).headers['access-control-allow-origin'], undefined)
    await post([visit('mark-000014')], {})
    await post([visit('mark-000015')], { Origin: 'https://jenanggemi.com' })
    await post([visit('mark-000016')], undefined, 'other')
    assert.equal(total(), before)
  })
  test('unknown codes and pages count, but for nobody', async () => {
    await post([visit('mark-000020', { link: 'zzzzzz', page: 'landing/tidak-ada', brand: 'jenang-gemi' })])
    assert.equal(kit.app.db.get("SELECT n FROM site_counts WHERE link_code='' AND page_id='' AND event='visit' AND brand_id='zero'")?.n, 1)
    assert.equal(total("link_code='zzzzzz'"), 0)
  })
  test('one address cannot shape the numbers of a campaign, and what we keep has an end', async () => {
    const from = (ip: string, events: unknown[]) => post(events, { Origin: 'https://zerofoods.id', 'X-Forwarded-For': ip })
    const ten = (word: string, i: number, event = 'visit') => Array.from({ length: 10 }, (_, n) => visit(`${word}-${i}-${n}-x`, { event }))
    const marks = () => kit.app.db.get('SELECT count(*) AS n FROM site_marks')!.n as number
    const [visits, clicks, kept] = [total("event='visit'"), total("event='handoff'"), marks()]
    for (let i = 0; i < 210; i++) await from('203.0.113.9', ten('loop', i))
    assert.equal(total("event='visit'"), visits + 2000)
    // Everybody else still counts, and so do the clicks that the website's own server reports for all its visitors.
    await from('203.0.113.10', ten('others', 0))
    assert.equal(total("event='visit'"), visits + 2010)
    for (let i = 0; i < 80; i++) await from('203.0.113.9', ten('click', i, 'handoff'))
    assert.equal(total("event='handoff'"), clicks + 800)
    assert.equal(marks(), kept + 2810)
    // Whoever reads the numbers hears about it.
    const today = dayOf(kit.now)
    const said = report(kit.ctx('zero'), { from: today, to: today }).notes.find((n) => n.text.startsWith('Not counted'))
    assert.deepEqual([said?.level, said?.vars, said?.sources], ['amber', { n: 100 }, undefined])
    assert.equal(report(kit.ctx('jenang-gemi'), { from: today, to: today }).notes.some((n) => n.text.startsWith('Not counted')), false)
  })
  test('many addresses at once cannot pile up and cannot reset a limit', () => {
    const tally = new Tally()
    let taken = 0
    for (let i = 0; i < 100_000; i++) if (tally.take('today', ['zero', COUNTED.site], [`10.${i}`, 2])) taken++
    for (let i = 0; i < 250_000; i++) if (tally.take('today', ['zero', COUNTED.site], [`11.${i}`, 2])) taken++
    assert.equal(taken, COUNTED.site, 'the website is full')
    assert.equal(tally.take('today', ['zero', COUNTED.site], ['10.1', 2]), false)
    assert.equal(tally.take('today', ['jenang-gemi', COUNTED.site], ['10.1', 2]), true, 'the other website is not')
    assert.equal(tally.take('today', ['jenang-gemi', COUNTED.site], ['10.1', 2]), false, 'and this address has had its two')
    assert.equal(tally.take('tomorrow', ['zero', COUNTED.site], ['10.1', 2]), true, 'and tomorrow everything counts again')
  })
  test('marks are thrown away after two days', async () => {
    kit.app.db.run('INSERT INTO site_marks (id, at) VALUES (?, ?)', 'old', kit.now - 2 * DAY - 1)
    kit.app.jobs.add('site-marks', 'site-marks', kit.now)
    await kit.app.jobs.run()
    assert.equal(kit.app.db.get("SELECT count(*) AS n FROM site_marks WHERE id='old'")!.n, 0)
    assert.ok(kit.app.db.get('SELECT count(*) AS n FROM site_marks')!.n > 0)
  })
  test('a link to a page that went offline leads home and keeps its campaign', async () => {
    page = pages.takeOffline(kit.ctx('zero', 'approver'), page.id, v(pages.getPage(kit.ctx('zero'), page.id)))
    const url = new URL((await call(`/api/site/zero/link/${code}`)).json.url)
    assert.equal(url.pathname, '/')
    assert.equal(url.searchParams.get('mk'), code)
    refuses(() => pages.archivePage(kit.ctx('zero'), page.id, v(page)), 409, 'linked')
  })
})

describe('looking at the website after publishing', () => {
  test('says what visitors really see', async () => {
    let answer: { status: number; body: string } = { status: 200, body: '' }
    const site = createServer((_, res) => res.writeHead(answer.status, { 'Content-Type': 'text/html' }).end(answer.body))
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done))
    const real = kit.app.config.sites.zero
    kit.app.config.sites.zero = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
    try {
      let page = online('zero', 'Dicek sendiri')
      const read = () => (page = pages.getPage(kit.ctx('zero'), page.id)).check
      const later = async (ms: number) => {
        // Only this job: move it to now, because the clock of the test stands still.
        kit.app.db.run('DELETE FROM jobs WHERE key <> ?', `page-check:${page.id}`)
        const due = kit.app.db.get('SELECT run_at FROM jobs WHERE key=?', `page-check:${page.id}`)
        if (due) assert.ok(due.run_at <= kit.now + ms, 'the next look is not too far away')
        kit.app.db.run('UPDATE jobs SET run_at=?', kit.now)
        await kit.app.jobs.run()
      }
      const html = (await feed(page)).json.page.html
      assert.equal(read(), '', 'nobody has looked yet')
      answer = { status: 200, body: '<h1>Lama</h1>' }
      await later(2 * MINUTE)
      assert.equal(read(), '', 'the website may still show its old copy')
      await later(5 * MINUTE)
      assert.equal(read(), 'old')
      answer = { status: 200, body: `<html><body><nav>x</nav><main>${html}</main></body></html>` }
      await later(15 * MINUTE)
      assert.equal(read(), 'ok')
      page = pages.takeOffline(kit.ctx('zero', 'approver'), page.id, v(page))
      answer = { status: 410, body: 'gone' }
      await later(2 * MINUTE)
      assert.equal(read(), 'gone')
    } finally {
      kit.app.config.sites.zero = real
      site.close()
    }
  })
  test('never calls a real website from the demo or a test', async () => {
    const page = online('zero', 'Tidak dipanggil')
    const fetched: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (url: string) => (fetched.push(String(url)), new Response(''))) as typeof fetch
    try {
      kit.app.db.run('UPDATE jobs SET run_at=?', kit.now)
      await kit.app.jobs.run()
    } finally {
      globalThis.fetch = original
    }
    assert.deepEqual(fetched, [])
    assert.equal(pages.getPage(kit.ctx('zero'), page.id).check, '')
  })
  test('reads a page however the website wraps it', () => {
    const doc: PageDoc = { ...emptyDoc('landing'), title: 'T', blocks: [newBlock('text', { text: 'Kopi & susu **manis** sekali\n\n- satu hal lagi' })] }
    assert.ok(shows('<p>Kopi &amp; susu <strong>manis</strong> sekali</p><ul><li>satu  hal\nlagi</li></ul>', doc))
    assert.ok(!shows('<p>Kopi &amp; susu</p>', doc))
  })
})

describe('the editor and the demo', () => {
  test('the preview frame lets nothing in or out', async () => {
    const page = pages.createPage(kit.ctx('zero'), landing('zero', 'Bingkai') as any)
    const found = kit.app.router.match('GET', `/api/pages/frame/${page.id}`)
    assert.ok(found && found !== 'method')
    const open = (brand: BrandId, id = page.id) => found.route.handler({ app: kit.app, actor: kit.ctx(brand).actor, params: { id }, query: new URLSearchParams() } as any) as any
    const reply = open('zero')
    const policy = reply.headers['Content-Security-Policy']
    assert.match(policy, /default-src 'none'/)
    assert.match(policy, /sandbox allow-scripts$/)
    assert.ok(!policy.includes('allow-same-origin') && !policy.includes('unsafe-inline'))
    refuses(() => open('jenang-gemi'), 404)
    const media = Object.values(mediaFor(kit.ctx('zero'), [page.doc.blocks[0].type === 'hero' ? page.doc.blocks[0].image!.assetId : '']))[0]
    assert.equal((await call(media.src)).status, 200)
    assert.equal((await call(media.src.replace(/k=.*/, 'k=wrong'))).status, 404)
    assert.equal((await call(`/api/pages/frame/${page.id}`)).status, 401)
    assert.ok(frameHtml('zfit', 'article', 'id', 'n', '', '').includes('data-mk-brand="zfit"'))
  })
  test('a page opens in a tab of its own as visitors see it, or as its newest draft, and never with examples', () => {
    const steps = newBlock('steps', { title: 'Cara', items: [{ title: 'Tuang', text: '' }, { title: '', text: '' }] })
    let page = online('zero', 'Di tab sendiri', { blocks: [...landing('zero', 'Di tab sendiri').blocks, steps] })
    page = pages.savePage(kit.ctx('zero'), page.id, { ...v(page), ...retext(page, 'Isi kedua halaman ini.') })
    const found = kit.app.router.match('GET', `/api/pages/frame/${page.id}`)
    assert.ok(found && found !== 'method')
    const open = (query: string) => (found.route.handler({ app: kit.app, actor: kit.ctx('zero').actor, params: { id: page.id }, query: new URLSearchParams(query) } as any) as any).body as string
    const [shown, draft, inside] = [open('look=online'), open('look=newest'), open('')]
    assert.ok(shown.includes('Isi pertama halaman ini.') && draft.includes('Isi kedua halaman ini.'))
    assert.deepEqual([shown, draft, inside].map((html) => /<html[^>]* data-quiet>/.test(html)), [true, true, false], 'there is nothing to press outside of the editor')
    for (const html of [shown, draft, inside]) assert.doesNotMatch(html.replace(/<(style|script)[^]*?<\/\1>/g, ''), /data-hint/, 'the editor adds the examples itself')
  })
  test('the demo has every state for the brands', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'zfm-pages-demo-'))
    const demo = await openSeed({ APP_MODE: 'test', APP_HOME: folder })
    try {
      await seedPages(demo)
      const all = BRAND_IDS.flatMap((brand) => pages.listPages(demo.ctx(brand, 'manager')).pages.map((p) => ({ brand, ...p })))
      for (const brand of BRAND_IDS) {
        const own = all.filter((p) => p.brand === brand)
        assert.ok(own.filter((p) => p.kind === 'landing').length >= 2 && own.filter((p) => p.kind === 'article').length >= 2, brand)
        assert.ok(own.some((p) => p.online), brand)
      }
      for (const board of ['live', 'review', 'sent_back', 'approved', 'draft']) assert.ok(all.some((p) => p.board === board), board)
      assert.ok(all.some((p) => p.changed) && all.some((p) => p.online && p.liveRevision !== p.revision))
      for (const p of all) {
        const page = pages.getPage(demo.ctx(p.brand, 'manager'), p.id)
        if (page.board !== 'draft') assert.deepEqual(page.issues.filter((i) => i.level === 'block'), [], page.title)
        if (page.online) assert.deepEqual(page.issues.filter((i) => i.message.includes('medical')), [], page.title)
        assert.ok(page.doc.blocks.every((b) => blockRule(b.type)))
      }
    } finally {
      demo.app.db.close?.()
      rmSync(folder, { recursive: true, force: true })
    }
  })
  test('Claude gets told which text is too long, and everything is saved all the same', async () => {
    const tool = (name: string, args: object = {}) => {
      const { input, run } = kit.app.tools.find(name)!
      return run(kit.ctx('zero', 'claude'), accept(input, args)) as any
    }
    const fixes = (checks: { must_fix?: string }[]) => checks.flatMap((one) => one.must_fix ?? [])
    const hero = { type: 'hero', title: 'Terlalu panjang', text: x(677), image: picture('zero'), buttons: [{ label: 'Beli', kind: 'product', value: 'syrup' }] }
    const made = await tool('pages_create', { kind: 'landing', title: 'Terlalu panjang', summary: 'Ringkas.', blocks: [hero] })
    assert.deepEqual(fixes(made.checks), ['Opening, Text: 177 characters too many. 500 fit.'])
    // More than anybody writes is not saved. It is called by the names from the screen too, and not blocks[0].text.
    assert.throws(() => tool('pages_save', { page_id: made.id, version: made.version, blocks: [{ id: made.page.blocks[0].id, text: x(20_516) }] }), (error: unknown) => error instanceof Problem && error.status === 400 && fill(error.text, error.vars) === 'Opening, Text: 20016 characters too many. 500 fit.')
    const saved = await tool('pages_save', { page_id: made.id, version: made.version, summary: x(401) })
    assert.deepEqual([saved.page.summary.length, fixes(saved.checks)], [401, ['Short description: 1 character too many. 400 fit.', 'Opening, Text: 177 characters too many. 500 fit.']])
    refuses(() => tool('pages_submit', { page_id: made.id, version: saved.version }), 422, 'not-ready')
    const short = await tool('pages_save', { page_id: made.id, version: saved.version, summary: 'Ringkas.', blocks: [{ id: saved.page.blocks[0].id, text: 'Cukup.' }] })
    assert.deepEqual(fixes(short.checks), [])
    assert.equal((await tool('pages_submit', { page_id: made.id, version: short.version })).status, 'review')
  })
  test('Claude can write a page from the guide and hand it in', async () => {
    const tool = (name: string, args: object = {}) => kit.app.tools.find(name)!.run(kit.ctx('jenang-gemi', 'claude'), args) as any
    const guide = await tool('page_guide')
    assert.ok(guide.blocks.length === BLOCKS.length && guide.products.some((p: any) => p.key === 'bubur'))
    const made = await tool('pages_create', { kind: 'landing', title: 'Dari panduan', summary: 'Ringkas.', blocks: [{ type: 'hero', title: 'Dari panduan', image: picture('jenang-gemi'), buttons: [{ label: 'Pesan', kind: 'product', value: 'jamu' }] }] })
    assert.equal(made.status, 'draft')
    assert.deepEqual(made.checks, [])
    const saved = await tool('pages_save', { page_id: made.id, version: made.version, summary: 'Lebih ringkas.' })
    assert.equal(saved.page.summary, 'Lebih ringkas.')
    const done = await tool('pages_submit', { page_id: made.id, version: saved.version, note: 'Siap.' })
    assert.equal(done.status, 'review')
    assert.equal((await tool('pages_list', { status: 'review' })).pages[0].id, made.id)
  })
})

describe('words that are not saved yet', () => {
  const doc = (summary: string, more: Partial<PageDoc> = {}): PageDoc => ({ ...emptyDoc('landing'), title: 'Kopi', summary, blocks: [newBlock('text', { id: 'isi', text: 'Isi.' })], ...more })
  const words = (id: string, at: number, summary: string): Unsaved => ({ id, at, base: doc(''), doc: doc(summary) })
  const meet = (base: PageDoc, mine: PageDoc, next: PageDoc, ...sent: PageDoc[]) => meeting({ base, doc: mine, sent }, next, 'landing', 'zero')

  test('only words that were changed there and here need a person', () => {
    const [base, mine, theirs] = [doc('Satu.'), doc('Satu. Dua.'), doc('Satu. Tiga.')]
    assert.equal(meet(base, mine, doc('Satu.')), 'mine', 'a decision or a new link changes no word')
    assert.equal(meet(base, mine, doc('Satu. Dua.')), 'saved', 'the answer got lost, the words did not')
    assert.equal(meet(base, base, theirs), 'theirs')
    assert.equal(meet(base, mine, theirs), 'both')
    assert.equal(meet(base, doc('Satu. Dua. Empat.'), mine, mine), 'mine', 'what was on its way arrived, and more was written since')
    assert.equal(meet(base, base, theirs, mine), 'both', 'taken back here, but nobody knows yet what arrived')
    assert.equal(meet(base, doc('Satu. Dua. Empat. Lima.'), mine, mine, doc('Satu. Dua. Empat.')), 'mine', 'the first of two that were on their way arrived')
  })
  test('the server puts texts in order, and that is no change', () => {
    const typed = doc('Satu  baris ', { blocks: [newBlock('text', { id: 'lain', text: 'Isi. \n\n\n\nLagi ' })] })
    assert.ok(sameWords(typed, doc('Satu baris', { blocks: [newBlock('text', { text: 'Isi.\n\nLagi' })] }), 'landing', 'zero'))
    assert.ok(!sameWords(doc('Satu'), doc('satu'), 'landing', 'zero'))
    assert.ok(sameWords(doc(x(30_000)), doc(x(30_000)), 'landing', 'zero') && !sameWords(doc(x(30_000)), doc(x(30_001)), 'landing', 'zero'), 'also when one of them is longer than anybody writes')
  })

  test('their own words are no news to a reader', () => {
    const block = (id: string, text: string) => newBlock('text', { id, text })
    const texts = (one: PageDoc) => one.blocks.map((b: any) => `${b.id}:${b.text}`)
    const base = doc('Ringkasan.', { blocks: [block('a', 'A'), block('b', 'B'), block('c', 'C')] })
    // Sari changed the title and block b. Then Putri wrote a summary, changed c, took a out and put d behind b.
    const sari = { ...base, title: 'Dari Sari', blocks: [block('a', 'A'), block('b', 'B dari Sari'), block('c', 'C')] }
    const putri = { ...sari, summary: 'Dari Putri.', blocks: [block('b', 'B dari Sari'), block('d', 'D'), block('c', 'C dari Putri')] }
    const known = also(base, sari, putri)
    assert.deepEqual([known.title, known.summary, texts(known)], ['Kopi', 'Dari Putri.', ['b:B', 'd:D', 'c:C dari Putri']])
    assert.deepEqual(comparePages(known, putri).map(({ field, after }) => [field, after]), [['Title', 'Dari Sari'], ['Text', 'B dari Sari']], 'only what Sari changed is left')
    const moved = { ...sari, blocks: [sari.blocks[2], sari.blocks[0], sari.blocks[1]] }
    assert.deepEqual(texts(also(base, sari, moved)), ['c:C', 'a:A', 'b:B'], 'another order')
    assert.deepEqual(texts(also({ ...base, blocks: [...base.blocks, block('e', 'E')] }, sari, moved)), ['c:C', 'a:A', 'b:B', 'e:E'], 'what only the third one has stays where it is')
    assert.equal(also(base, sari, sari), base)
    assert.deepEqual(also({ id: 'lv_1', title: 'Satu', cover: null as string | null }, { id: 'lv_1', title: 'Dua', cover: null }, { id: 'lv_1', title: 'Dua', cover: 'as_1' }), { id: 'lv_1', title: 'Satu', cover: 'as_1' }, 'a live stream has no parts')
  })

  const place = placeOf('us_putri', 'zero', 'pg_1')
  const remember = () => {
    keepWords(place, words('satu', Date.now() - 1000, 'Dari tab pertama.'))
    keepWords(place, words('dua', Date.now(), 'Dari tab kedua.'))
    keepWords(place, words('satu', Date.now() - 500, 'Dari tab pertama, lagi.'))
    assert.deepEqual(unsaved(place).map((one) => one.doc.summary), ['Dari tab kedua.', 'Dari tab pertama, lagi.'], 'two tabs do not write over each other')
    for (const other of [placeOf('us_sari', 'zero', 'pg_1'), placeOf('us_putri', 'zfit', 'pg_1'), placeOf('us_putri', 'zero', 'pg_2')]) assert.deepEqual(unsaved(other), [])
    dropWords(place, 'dua')
    assert.deepEqual(unsaved(place).map((one) => one.id), ['satu'])
  }
  const browser = (storage: object, run: () => void) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
    try {
      run()
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage
      if (before) Object.defineProperty(globalThis, 'localStorage', before)
    }
  }
  test('they stay on the device, per person, brand and page', () => {
    // A browser shows what it keeps as fields of the same thing that has the functions.
    const kept: Record<string, string> = Object.create({
      getItem(this: Record<string, string>, key: string) { return this[key] ?? null },
      setItem(this: Record<string, string>, key: string, value: string) { this[key] = value },
      removeItem(this: Record<string, string>, key: string) { delete this[key] },
    })
    browser(kept, () => {
      remember()
      assert.deepEqual(waiting('us_putri', 'zero'), [{ page: 'pg_1', title: 'Kopi' }], 'whoever deletes the page meanwhile, the words are not forgotten')
      assert.deepEqual([...waiting('us_putri', 'zfit'), ...waiting('us_sari', 'zero')], [])
      kept[place] = JSON.stringify([words('lama', Date.now() - 61 * DAY, 'Lama sekali.'), { id: 'rusak' }, { ...words('asing', Date.now(), ''), doc: { seo: {}, blocks: [{ type: 'unknown' }] } }, { ...words('aneh', Date.now(), ''), sent: doc('') }])
      assert.deepEqual(unsaved(place), [], 'nothing that is old or broken comes back')
      kept[place] = 'not JSON'
      assert.deepEqual([...unsaved(place), ...waiting('us_putri', 'zero')], [])
      keepWords(place, words('satu', Date.now(), 'Baru.'))
      dropWords(place, 'satu')
      assert.deepEqual(Object.keys(kept), [], 'nothing is left behind')
      remember()
      forgetWords(place)
      assert.deepEqual([waiting('us_putri', 'zero'), Object.keys(kept)], [[], []])
    })
  })
  test('a browser that keeps nothing loses them only with the tab', () => {
    const no = () => { throw new Error('QuotaExceededError') }
    browser({ getItem: no, setItem: no, removeItem: no }, () => {
      remember()
      assert.equal(waiting('us_putri', 'zero').length, 1)
      dropWords(place, 'satu')
      assert.deepEqual(unsaved(place), [])
    })
  })
})

describe('Indonesian', () => {
  const plain = (node: ts.Node): string[] => {
    if (ts.isStringLiteralLike(node)) return [node.text]
    if (ts.isConditionalExpression(node)) return [...plain(node.whenTrue), ...plain(node.whenFalse)]
    return []
  }
  const walk = (file: string, visit: (node: ts.Node) => void) => {
    const go = (node: ts.Node): void => (visit(node), ts.forEachChild(node, go))
    go(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true))
  }
  const missing = (texts: Iterable<string>) => [...new Set(texts)].filter((text) => /\p{L}/u.test(text) && !(text in indonesian))
  test('every text of the screens has a translation', () => {
    const texts: string[] = []
    const folder = 'client/features/pages'
    for (const name of readdirSync(folder).filter((f) => /(?<!\.d)\.tsx?$/.test(f)))
      walk(join(folder, name), (node) => {
        if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return
        if (node.expression.text === 't') texts.push(...plain(node.arguments[0]!))
        if (node.expression.text === 'tn') texts.push(...plain(node.arguments[1]!), ...plain(node.arguments[2]!))
      })
    assert.ok(texts.length > 300, String(texts.length))
    assert.deepEqual(missing(texts), [])
  })
  test('so does everything that is written in a table, a check or a refusal', () => {
    const texts = [
      ...BLOCKS.flatMap((b) => [b.name, b.about, ...b.fields.flatMap((f) => [f.label, f.hint ?? ''])]),
      ...TEMPLATES.flatMap((t) => [t.name, t.about]),
      slugProblem(''), slugProblem('ab'), slugProblem('A B'), slugProblem('api'),
      // Why a file cannot be a picture of a page.
      ...readFileSync('client/features/pages/pictures.tsx', 'utf8').split('function noPicture')[1].split('\n}')[0].match(/(?<=')[A-Z][^']+(?=')/g)!,
    ]
    walk('shared/pages.ts', (node) => {
      if (ts.isCallExpression(node) && ['add', 'no'].includes(node.expression.getText())) texts.push(...node.arguments.flatMap(plain).filter((x) => x.includes(' ')))
    })
    for (const file of ['service.ts', 'content.ts'])
      walk(join('server/modules/pages', file), (node) => {
        if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && /^(bad|notFound|forbidden|conflict|Problem|gone)$/.test(node.expression.getText())) texts.push(...(node.arguments ?? []).flatMap(plain).filter((x) => /^[A-Z].* /.test(x)))
      })
    assert.ok(texts.length > 150, String(texts.length))
    assert.deepEqual(missing(texts.filter((x) => !!x) as string[]), [])
  })
  test('names in curly brackets are the same on both sides', () => {
    const marks = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join()
    for (const [english, text] of Object.entries(indonesian)) assert.equal(marks(text), marks(english), english)
  })
})
