// The browser loads the address of a picture, a video or a frame by itself, and nothing answers there while everything runs inside
// this page. So every address that belongs to the dashboard is read here first, and the element gets the finished file.
import { send } from './network.mjs'

const ours = (value) => typeof value === 'string' && /^\/(?!\/)/.test(value)
const ready = new Map()
export function read(path) {
  if (!ready.has(path)) {
    ready.set(
      path,
      send(path, {}, true).then(async (response) => {
        if (!response.ok) throw new Error(`${response.status} ${path}`)
        return URL.createObjectURL(await response.blob())
      }),
    )
    ready.get(path).catch(() => ready.delete(path))
  }
  return ready.get(path)
}
export const forgetPictures = () => ready.clear()

const put = Element.prototype.setAttribute
const wanted = Symbol('wanted')
const isMedia = (element) => element instanceof HTMLImageElement || element instanceof HTMLMediaElement || element instanceof HTMLSourceElement

Element.prototype.setAttribute = function (name, value) {
  if (name !== 'src' && name !== 'poster') return put.call(this, name, value)
  const mine = (this[wanted] ??= {})
  if (!ours(value) || !(isMedia(this) || this instanceof HTMLIFrameElement)) {
    delete mine[name]
    return put.call(this, name, value)
  }
  if (mine[name] === value) return
  mine[name] = value
  const use = (work) => (result) => mine[name] === value && work(result)
  if (this instanceof HTMLIFrameElement) void frame(value).then(use((html) => put.call(this, 'srcdoc', html)))
  else void read(value).then(use((url) => put.call(this, name, url)), use(() => this.dispatchEvent(new Event('error'))))
}
for (const [type, name] of [[HTMLImageElement, 'src'], [HTMLMediaElement, 'src'], [HTMLVideoElement, 'poster'], [HTMLIFrameElement, 'src']]) {
  const { get } = Object.getOwnPropertyDescriptor(type.prototype, name)
  Object.defineProperty(type.prototype, name, {
    configurable: true,
    get,
    set(value) {
      this.setAttribute(name, value)
    },
  })
}

/** The page preview is a closed frame, which may not even read a file of this page. It asks for the bytes and gets them. */
const HELPER = `<script>
(function () {
  var asked = {}
  var look = function () {
    document.querySelectorAll('img[src^="/"], source[src^="/"], video[src^="/"]').forEach(function (one) {
      var path = one.getAttribute('src')
      if (path.indexOf('//') === 0) return
      ;(asked[path] = asked[path] || []).push(one)
      one.removeAttribute('src')
      parent.postMessage({ type: 'in-page:file', path: path }, '*')
    })
  }
  addEventListener('message', function (event) {
    if (!event.data || event.data.type !== 'in-page:file') return
    ;(asked[event.data.path] || []).forEach(function (one) { one.src = event.data.url })
    delete asked[event.data.path]
  })
  new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
  look()
})()
</script>`
const frame = async (path) => {
  const response = await send(path, {}, true)
  return (await response.text()).replace(/<\/head>/i, () => HELPER + '</head>')
}
addEventListener('message', async (event) => {
  if (event.data?.type !== 'in-page:file' || !ours(event.data.path)) return
  const response = await send(event.data.path, {}, true).catch(() => null)
  if (!response?.ok) return
  const reader = new FileReader()
  reader.onload = () => event.source.postMessage({ type: 'in-page:file', path: event.data.path, url: reader.result }, '*')
  reader.readAsDataURL(await response.blob())
})
