import { build } from 'esbuild'
import { check, root } from './kit.mjs'

export const name = 'Every preview can be drawn'
export const devices = ['computer']

/**
 * Draws every format of every network, empty and full, on a phone and on a computer. A preview that breaks only shows an empty
 * place in the composer, so nobody would report it: this journey finds it.
 */
const PAGE = `
  import { createRoot } from 'react-dom/client'
  import { flushSync } from 'react-dom'
  import { Component, createElement as h } from 'react'
  import { PostPreview } from './client/features/previews/preview.tsx'
  import { PLATFORMS } from './shared/platforms.ts'

  const LONG = 'Es kopi susu tanpa gula 🥤 '.repeat(40) + '\\n\\nCek zerofoods.id #tanpagula @zerofoods.demo'
  class Watch extends Component {
    state = { broken: false }
    static getDerivedStateFromError = () => ({ broken: true })
    componentDidCatch(error) { this.props.tell(String(error)) }
    render() { return this.state.broken ? null : this.props.children }
  }
  window.drawEverything = async (assets, theme) => {
    document.documentElement.dataset.adminTheme = theme
    const place = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'position:fixed;inset:0;overflow:auto;z-index:99' }))
    const wrong = []
    let drawn = 0
    for (const network of Object.values(PLATFORMS))
      for (const format of network.formats)
        for (const kind of format.kinds.length ? format.kinds : [''])
          for (const files of new Set([0, format.media[0], Math.min(4, format.media[1])]))
            for (const caption of ['', 'Kopi', LONG])
              for (const device of ['phone', 'computer']) {
                const same = assets.filter((one) => one.kind === kind)
                // No PDF is in the demo, so a photo that says it is one has to do.
                const from = same.length ? same : assets.filter((one) => one.kind === 'image').map((one) => ({ ...one, kind }))
                const media = Array.from({ length: kind ? files : 0 }, (_, i) => ({ ...from[i % from.length], assetId: from[i % from.length].id }))
                const what = [network.id, format.id, device, media.length + ' ' + kind, caption.length + ' letters'].join(', ')
                const box = place.appendChild(document.createElement('div'))
                box.style.width = device === 'phone' ? '390px' : '900px'
                const root = createRoot(box)
                const content = { format: format.id, title: caption && 'Judul', caption, firstComment: caption && '#kopi', link: caption && 'https://zerofoods.id/p/kopi', media }
                flushSync(() => root.render(h(Watch, { tell: (error) => wrong.push(what + ': ' + error) }, h(PostPreview, { brand: 'zero', platform: network.id, handle: 'zerofoods.demo', accountName: '', content, device, when: null }))))
                await new Promise((done) => setTimeout(done))
                const said = box.innerText
                if (!box.querySelector('.pv')?.offsetHeight) wrong.push(what + ': nothing shows')
                else if (/undefined|NaN|\\[object|\\bnull\\b/.test(said)) wrong.push(what + ': says ' + said.match(/.{0,20}(undefined|NaN|\\[object|null).{0,20}/)[0])
                drawn++
                root.unmount()
                box.remove()
              }
    return { drawn, wrong: [...new Set(wrong)] }
  }
`

export async function run({ as }) {
  const page = await as('owner')
  const { outputFiles } = await build({ absWorkingDir: root, stdin: { contents: PAGE, resolveDir: root, loader: 'jsx' }, bundle: true, write: false, outdir: '/', format: 'iife', jsx: 'automatic', target: 'chrome120', loader: { '.woff2': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"', __BUILD__: '"test"' }, logLevel: 'error' })
  await page.goto('/zero/library')
  const listed = await page.api('/api/b/zero/assets')
  const assets = listed.body.assets ?? listed.body.rows ?? listed.body.items ?? listed.body
  check(Array.isArray(assets) && assets.some((one) => one.kind === 'video'), 'The library of the demo has photos and videos', Object.keys(listed.body))
  await page.addStyleTag({ content: outputFiles.find((file) => file.path.endsWith('.css')).text })
  // Scripts written into the page are refused by the dashboard itself, which is right, so the browser's own tools bring it in.
  await page.evaluate(outputFiles.find((file) => file.path.endsWith('.js')).text)
  for (const theme of ['dark', 'light']) {
    const { drawn, wrong } = await page.evaluate(([assets, theme]) => window.drawEverything(assets, theme), [assets, theme])
    check(drawn > 200, 'All formats were tried', drawn)
    check(!wrong.length, `${wrong.length} previews break`, '\n      ' + wrong.slice(0, 12).join('\n      '))
  }
}
