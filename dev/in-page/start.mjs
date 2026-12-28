// The whole dashboard inside one page: its own server, its database, the invented data and the stand-ins for Buffer, Executive,
// YouTube and Facebook. It is the same code as in `npm run demo`; only Node's own parts are replaced (see node/).
import { gunzipSync } from 'fflate'
import { HOME, forgetCookies, send } from './network.mjs'
import { past, place } from './place.mjs'
import { forgetPictures, read } from './pictures.mjs'
import { addPanel, people, say, words } from './panel.mjs'
import { loadSqlite } from './node/sqlite.mjs'
import { mkdirSync, writeFileSync } from './node/fs.mjs'
import { createServer } from './node/http.mjs'
import { moveTime } from '../../tests/other-time.mjs'
import * as apps from '../fakes/apps.ts'
import * as buffer from '../fakes/buffer.ts'
import * as executive from '../fakes/executive.ts'
import * as facebook from '../fakes/facebook.ts'
import * as youtube from '../fakes/youtube.ts'
import { PARTS, seedAll } from '../seed/index.ts'
import { PASSWORD, PEOPLE, actorFor, openSeed } from '../seed/kit.ts'
import { serve } from '../../server/core/http.ts'
import { BRAND_IDS } from '../../shared/brands.ts'

const splash = document.getElementById('in-page')
const bar = splash.querySelector('i')
const breathe = () => new Promise((done) => setTimeout(done))
const step = async (share) => {
  bar.style.width = `${Math.round(share * 100)}%`
  await breathe()
}
const packed = (id) => {
  const holder = document.getElementById(id)
  const text = atob(holder.textContent)
  const out = Buffer.alloc(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  holder.remove()
  return out
}

async function start() {
  await step(0.05)
  await loadSqlite(gunzipSync(packed('in-page-sqlite')))
  await step(0.15)
  for (const folder of ['/app/dev/media', '/app/dev/thumbs']) mkdirSync(folder)
  for (const holder of [...document.querySelectorAll('script[data-file]')]) {
    holder.id = 'in-page-file'
    writeFileSync('/app/dev/' + holder.dataset.file, packed('in-page-file'))
  }

  const env = Object.assign(process.env, { APP_MODE: 'demo', APP_HOME: '/app/.demo', APP_ORIGIN: HOME, PORT: '4300', APP_WEB: '/app/dist/web' })
  const fakes = { apps, buffer, executive, facebook, youtube }
  for (const [i, [name, fake]] of Object.entries(fakes).entries()) {
    const { url } = await fake.start(4311 + i, { home: env.APP_HOME })
    env[`ENDPOINT_${name.toUpperCase()}`] = url
    for (const [key, value] of Object.entries(fake.env ?? {})) env[key] ??= value
  }
  await step(0.2)
  const kit = await openSeed(env)
  for (const [i, part] of PARTS.entries()) {
    await step(0.3 + (0.6 * i) / PARTS.length)
    await seedAll(kit, [part])
  }
  await step(0.95)
  kit.release()
  await new Promise((done) => createServer((req, res) => void serve(kit.app, req, res)).listen(4300, done))
  return kit
}

let me = ''
async function be(person) {
  forgetCookies()
  forgetPictures()
  me = person.id
  const response = await send('/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ZFM': '1' }, body: JSON.stringify({ login: person.login, password: PASSWORD }) }, true)
  if (!response.ok) throw new Error(await response.text())
}

/** Claude does what the note asks for, as far as a page can play that, through the same tool as the real one. */
async function claude(kit) {
  const person = PEOPLE.find((one) => one.id === me)
  const tools = kit.app.tools
  let changed = 0
  for (const brand of BRAND_IDS) {
    const actor = actorFor(brand, 'claude')
    if (!person.owner && !person.roles[brand]) continue
    const ctx = kit.app.ctx(actor, brand)
    const { posts } = await tools.find('posts_list').run(ctx, { status: 'sent_back' })
    for (const { post_id } of posts) {
      const post = await tools.find('posts_get').run(ctx, { post_id })
      const lines = String(post.caption ?? '').split('\n')
      const tags = lines.at(-1)?.startsWith('#') ? lines.pop() : ''
      const caption = [lines.join('\n').trim(), 'Mau tanya dulu? Tulis di komentar ya.', tags].filter(Boolean).join('\n\n')
      await tools.find('posts_revise').run(ctx, { post_id, version: post.version, caption, note: `Sudah diubah sesuai catatan: ${String(post.reviewer_note?.text ?? post.reviewer_note ?? '').slice(0, 160)}`, submit: true })
      changed++
    }
  }
  return changed
}

/** A page as the website draws it. A tab of its own could not ask this page for its pictures, so it opens over the dashboard. */
const isSite = (to) => String(to).startsWith('/api/pages/frame/')
function show(path) {
  const box = document.createElement('dialog')
  box.className = 'ip-site'
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = words().close
  close.onclick = () => box.close()
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.src = path
  box.append(frame, close)
  box.onclose = () => box.remove()
  document.body.append(box)
  box.showModal()
}
const openTab = window.open.bind(window)
window.open = (to, ...how) => (isSite(to) ? (show(to), null) : openTab(to, ...how))

const fresh = () => dispatchEvent(new Event('visibilitychange'))
async function save(url) {
  const name = decodeURIComponent((await send(url, {}, true)).headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? '') || url.split('/').at(-1).split('?')[0]
  const link = document.createElement('a')
  link.href = await read(url)
  link.download = name
  link.click()
}

try {
  const kit = await start()
  await step(1)
  const enter = async (person) => {
    await be(person)
    splash.remove()
    await import('../../client/main.tsx')
    addPanel(PEOPLE, () => me, {
      async be(next) {
        await be(next)
        dispatchEvent(new Event('zfm:signed-out'))
        past.pushState(null, '', '/')
        dispatchEvent(new PopStateEvent('popstate'))
        dispatchEvent(new Event('zfm:me'))
      },
      async claude() {
        const n = await claude(kit)
        say(n ? words().done(n) : words().none)
        fresh()
      },
      async later(ms) {
        // Everybody in here looks at the same clock: the dashboard, its server and the stand-ins.
        moveTime(ms)
        await kit.app.jobs.run()
        const lang = document.documentElement.lang === 'id' ? 'id-ID' : 'en-GB'
        say(words().later(new Intl.DateTimeFormat(lang, { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(kit.app.now())))
        fresh()
      },
      again: () => window.location.reload(),
    })
  }
  place.leave = (url) => {
    if (url.origin !== HOME) return say(words().outside)
    if (url.pathname.startsWith('/api/')) return void save(url.pathname + url.search)
    past.pushState(null, '', url.href)
    dispatchEvent(new PopStateEvent('popstate'))
  }
  addEventListener('in-page:reload', () => window.location.reload())
  addEventListener(
    'click',
    (event) => {
      const link = event.target.closest?.('a[href]')
      const to = link?.getAttribute('href') ?? ''
      if (isSite(to)) event.preventDefault(), show(to)
      else if (to.startsWith('/api/')) event.preventDefault(), void save(to)
      else if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(to)) event.preventDefault(), say(words().outside)
    },
    true,
  )
  // For a test, or for whoever wants to start somewhere: #dimas or #dimas/zero/calendar
  const [, login, to] = window.location.hash.match(/^#(\w+)(\/.*)?$/) ?? []
  const asked = PEOPLE.find((person) => person.login === login)
  if (to) past.replaceState(null, '', to)
  if (asked) await enter(asked)
  else {
    const w = words()
    splash.classList.add('is-ready')
    splash.querySelector('h1').textContent = w.choose
    splash.querySelector('p').textContent = w.chooseNote
    splash.append(people(PEOPLE, '', (person) => void enter(person)))
  }
} catch (error) {
  console.error(error)
  splash.querySelector('u').remove()
  splash.querySelector('p').textContent = `This place does not let the preview start (${error.message}). Save the file and open it in Chrome, Edge, Safari or Firefox.`
}
