import type { App } from '../../core/app.ts'
import type { BrandId } from '../../../shared/brands.ts'
import type { PageKind } from '../../../shared/pages.ts'
import { zeroLook } from './look/zero.ts'
import { jenangGemiLook } from './look/jenang-gemi.ts'

/**
 * The page inside the editor's preview. It has the look of the brand's own website, no access to the dashboard around it, and no way
 * to load or send anything except our pictures. The editor sends it the finished HTML of the blocks and hears which block was pressed.
 */
const EDITOR = String.raw`
[data-hint] { opacity: .38; }
.mk-page img[data-blank], [data-video] { display: block; width: 100%; aspect-ratio: 1; border-radius: 28px; box-shadow: none; background: repeating-linear-gradient(135deg, rgba(120,130,140,.13) 0 12px, rgba(120,130,140,.07) 12px 24px); }
.mk-page .mk-split img[data-blank] { aspect-ratio: 4 / 3; }
.mk-page .mk-image img[data-blank], .mk-page .mk-video img[data-blank], [data-video] { aspect-ratio: 16 / 9; }
[data-video]::before { content: ''; width: 64px; height: 64px; border-radius: 50%; background: #fff linear-gradient(#17252c, #17252c) center / 0 0; box-shadow: 0 10px 30px rgba(0,0,0,.18); }
[data-video] { display: grid; place-items: center; background: #17252c; position: relative; }
[data-video]::after { content: ''; position: absolute; left: calc(50% - 7px); top: calc(50% - 11px); border: solid transparent; border-width: 11px 0 11px 18px; border-left-color: #17252c; }
.mk-button[data-empty] { opacity: .5; }
.mk-page .mk-products { display: block; }
.mk-products > :is(h2, p) + [data-products] { margin-top: 2.4rem; }
[data-products] { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 24px; }
[data-product] { display: grid; gap: 10px; align-content: start; padding: 14px 14px 22px; border: 1px solid rgba(17,24,39,.1); border-radius: 28px; background: rgba(255,255,255,.86); }
[data-product] span { aspect-ratio: 1.4; border-radius: 18px; background: linear-gradient(180deg, #f1f5f2, #e6ede9); }
[data-product] div { display: grid; gap: 6px; padding: 8px 8px 0; }
[data-product] strong { font-size: 1.22rem; line-height: 1.25; }
[data-product] em { font-style: normal; font-size: .92rem; opacity: .62; }
@media (min-width: 760px) {
  [data-product]:only-child { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 40px; padding: 16px; }
  [data-product]:only-child div { padding: 0 24px 0 0; }
  [data-product]:only-child strong { font-size: 2rem; }
}
[data-block] { cursor: pointer; }
:where([data-block]) { border-radius: 14px; }
:where(.mk-hero, .mk-landing .mk-points) { border-radius: 0; }
[data-block]:hover { outline: 2px solid rgba(90,100,115,.28); outline-offset: 6px; }
[data-block][data-picked] { outline: 2px solid rgba(90,100,115,.75); outline-offset: 6px; }
[data-quiet] [data-block] { cursor: auto; }
[data-quiet] [data-block], [data-quiet] [data-block]:hover { outline: 0; }
.mk-hero[data-block], .mk-points[data-block] { outline-offset: -4px !important; }
[data-empty-page] { display: grid; place-items: center; min-height: 60vh; padding: 30px; color: #7b8590; text-align: center; font-size: 1.05rem; }
body { min-height: 100vh; display: flex; flex-direction: column; position: relative; }
body > main { flex: 1; width: 100%; }
body > .article-view { width: min(1120px, 100% - 2rem); }
::selection { background: rgba(17,24,39,.14); }
`

const SCRIPT = String.raw`
const page = document.getElementById('page'), head = document.getElementById('head')
let picked = ''
const tell = (message) => parent.postMessage(message, '*')
const mark = (scroll) => {
  let first = null
  for (const part of document.querySelectorAll('[data-block]')) {
    const on = part.dataset.block === picked
    part.toggleAttribute('data-picked', on)
    if (on && !first) first = part
  }
  if (!first || !scroll) return
  const box = first.getBoundingClientRect()
  if (box.top < 60 || box.top > innerHeight * .7) scrollTo({ top: Math.max(0, scrollY + box.top - Math.min(120, innerHeight * .16)), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}
// Only the blocks that really changed are replaced, so pictures do not blink while somebody types.
const fill = (place, html) => {
  const next = document.createElement('template')
  next.innerHTML = html
  const now = [...place.children], want = [...next.content.children]
  want.forEach((part, i) => {
    const old = now[i]
    if (!old) place.append(part)
    else {
      const open = old.matches('[data-picked]')
      old.removeAttribute('data-picked')
      const opened = [...old.querySelectorAll('details')].map((d) => d.open)
      old.querySelectorAll('details').forEach((d) => (d.open = false))
      const same = old.outerHTML === part.outerHTML
      const target = same ? old : part
      if (!same) old.replaceWith(part)
      target.querySelectorAll('details').forEach((d, n) => (d.open = !!opened[n]))
      if (open) target.setAttribute('data-picked', '')
    }
  })
  now.slice(want.length).forEach((part) => part.remove())
}
addEventListener('message', (event) => {
  const message = event.data
  if (event.source !== parent || !message || typeof message !== 'object') return
  if (message.type === 'page') {
    if (head && typeof message.head === 'string') fill(head, message.head)
    fill(page, message.html || '<div data-empty-page>' + message.empty + '</div>')
    document.documentElement.toggleAttribute('data-quiet', !!message.quiet)
    mark(false)
  }
  if (message.type === 'pick') { picked = message.id || ''; mark(!!message.scroll) }
  if (message.type === 'font') {
    for (const name of ['Manrope', 'Inter']) new FontFace(name, message.bytes, { weight: '100 900' }).load().then((font) => document.fonts.add(font), () => {})
  }
})
document.addEventListener('click', (event) => {
  const link = event.target.closest('a')
  if (link) event.preventDefault()
  const part = event.target.closest('[data-block]')
  if (part) tell({ type: 'pick', id: part.dataset.block })
})
document.addEventListener('submit', (event) => event.preventDefault())
// The dashboard around it hears nothing of a file that falls here, and the browser would open it.
for (const kind of ['dragover', 'drop']) addEventListener(kind, (event) => (event.preventDefault(), (event.dataTransfer.dropEffect = 'none')))
addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && /^[zys]$/i.test(event.key)) { event.preventDefault(); tell({ type: 'key', key: event.key.toLowerCase(), shift: event.shiftKey }) } })
tell({ type: 'ready' })
`

const SURROUNDINGS: Record<BrandId, { nav: string; foot: string }> = {
  zero: { nav: '<b>ZERO</b><span>Lab Tests</span><span>Catalog</span><span>ZFit</span><span>About</span>', foot: 'ZERO Foods Indonesia' },
  zfit: { nav: '<b>ZERO</b><span>Lab Tests</span><span>Catalog</span><span>ZFit</span><span>About</span>', foot: 'ZERO Foods Indonesia' },
  'jenang-gemi': { nav: '<b>Jenang Gemi</b><span>Beli Sekarang</span>', foot: 'Jenang Gemi' },
}

export function framePolicy(app: Pick<App, 'config'>, nonce: string) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    `img-src 'self' data: ${app.config.origin}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    'sandbox allow-scripts',
  ].join('; ')
}

export function frameHtml(brand: BrandId, kind: PageKind, lang: string, nonce: string, body: string, head: string, quiet = false) {
  const { nav, foot } = SURROUNDINGS[brand]
  const look = brand === 'jenang-gemi' ? jenangGemiLook : zeroLook
  // The same elements around the blocks as on the two websites, because their styles depend on them.
  const blocks = (element: string) => `<${element} class="mk-page" id="page" data-mk-brand="${brand}">${body}</${element}>`
  const site =
    kind === 'landing'
      ? brand === 'jenang-gemi'
        ? `<main class="mk-landing">${blocks('div')}</main>`
        : blocks('main')
      : brand === 'jenang-gemi'
        ? `<main class="mk-article"><div class="container mk-article-container"><div id="head">${head}</div>${blocks('div')}</div></main>`
        : `<main class="article-view"><div id="head">${head}</div><div class="article-body">${blocks('div')}</div></main>`
  return `<!doctype html><html lang="${lang}"${quiet ? ' data-quiet' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Preview</title><style nonce="${nonce}">${look}${EDITOR}</style></head><body><nav class="site-nav" aria-hidden="true">${nav}</nav>${site}<footer class="site-foot" aria-hidden="true">${foot}</footer><script nonce="${nonce}">${SCRIPT}</script></body></html>`
}
