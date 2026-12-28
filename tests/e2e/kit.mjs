import { spawn, execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { moveTime } from '../other-time.mjs'

/** What the journeys share: a dashboard of their own, people who are signed in, and an app that talks to the dashboard like Claude does. */

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const PASSWORD = 'demo-marketing'
const quiet = ['--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON']

/** Browsers and fetch never open these two, so a demo there would look as if it did not start. */
const REFUSED = [6000, 10_080]
/** The first of twenty neighbouring ports that are all free, after those of the last demo. A demo puts its stand-ins on the ports behind its own. */
async function freePorts(last) {
  for (let port = Math.max(5100 + (process.pid % 200) * 20, last + 20); port < 60_000; port += 20) {
    if (REFUSED.includes(port)) continue
    const taken = await Promise.all(Array.from({ length: 20 }, (_, i) => new Promise((done) => {
      const probe = createServer().once('error', () => done(true)).listen(port + i, () => probe.close(() => done(false)))
    })))
    if (!taken.includes(true)) return port
  }
  throw new Error('No free ports')
}
let next = Promise.resolve(0)
const takePort = () => (next = next.then(freePorts))

/** A dashboard with fresh demo data, only for one journey. */
export async function startDemo(web, tries = 3) {
  const port = await takePort()
  const home = mkdtempSync(join(tmpdir(), 'zfm-e2e-'))
  const url = `http://localhost:${port}`
  let log = ''
  const child = spawn(process.execPath, [...quiet, 'dev/demo.ts'], { cwd: root, env: { ...process.env, PORT: String(port), APP_HOME: join(home, 'data'), APP_WEB: web, TICK_TOKEN: 'journey-tick-token-0123456789', SETUP_CODE: 'journey setup code' }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (d) => (log += d))
  child.stderr.on('data', (d) => (log += d))
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 720) {
      child.kill()
      rmSync(home, { recursive: true, force: true })
      // Another program took one of the ports in the moment between looking and starting.
      if (tries > 1 && /EADDRINUSE|is taken/.test(log)) return startDemo(web, tries - 1)
      throw new Error('The demo did not start:\n' + log)
    }
    // It says so itself. The port alone could be answered by the demo of another run that started in the same moment.
    if (log.includes(url) && (await fetch(url + '/health').then((r) => r.ok, () => false))) break
    await new Promise((r) => setTimeout(r, 125))
  }
  return {
    url,
    home,
    port,
    log: () => log,
    /** Runs the background work now, as the host's cron job does every minute. */
    async tick() {
      const res = await fetch(url + '/api/tick', { method: 'POST', headers: { Authorization: 'Bearer journey-tick-token-0123456789' } })
      if (!res.ok) throw new Error('The background work did not run: ' + res.status)
    },
    /** Lets hours or days pass, for the dashboard and for the stand-in that plays Buffer. */
    async later(ms) {
      await fetch(`http://127.0.0.1:${port + 12}/_control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ advance: ms }) })
      await fetch(`${url}/_clock?ahead=${ms}`, { method: 'POST' })
    },
    async stop() {
      child.kill()
      await new Promise((done) => (child.exitCode !== null ? done() : child.once('exit', done)))
      rmSync(home, { recursive: true, force: true })
    },
  }
}

export const DEVICES = {
  computer: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' },
}

/**
 * Signs somebody in. `page.problems` collects everything the browser complained about; a journey that expects a refusal says so
 * with `page.expect(/403 .*approve/)`.
 */
export async function person(browser, demo, login, device, { theme = 'dark', lang = 'en', sharp = 1, url = demo.url } = {}) {
  const context = await browser.newContext({ ...DEVICES[device], baseURL: url, locale: 'en-GB', timezoneId: 'Asia/Jakarta', deviceScaleFactor: sharp })
  context.setDefaultTimeout(8000)
  if (Number(process.env.TIME_AHEAD)) await context.addInitScript(moveTime, Number(process.env.TIME_AHEAD))
  const page = await context.newPage()
  const expected = []
  page.problems = []
  page.expect = (pattern) => expected.push(pattern)
  const complain = (text) => !expected.some((p) => p.test(text)) && page.problems.push(text)
  page.on('pageerror', (e) => complain('page error: ' + String(e).slice(0, 400)))
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && complain('console: ' + m.text().slice(0, 400)))
  page.on('response', (r) => r.status() >= 400 && complain(`${r.status()} ${r.request().method()} ${r.url().replace(url, '')}`))
  await page.goto('/health')
  await page.evaluate(([theme, lang]) => {
    localStorage.setItem('zfm-theme', theme)
    localStorage.setItem('zfm-lang', lang)
  }, [theme, lang])
  page.api = (path, method = 'GET', body) => page.evaluate(async ([path, method, body]) => {
    const res = await fetch(path, { method, headers: { 'X-ZFM': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, body: await res.json().catch(() => null) }
  }, [path, method, body])
  const signedIn = await page.api('/api/sign-in', 'POST', { login, password: PASSWORD })
  if (signedIn.status !== 200) throw new Error(`${login} could not sign in: ${JSON.stringify(signedIn)}`)
  return page
}

/** An outside app such as Claude or ChatGPT, connected for one person. `call` returns what the tool answered. */
export async function app(demo, login, { brands, scopes, name } = {}) {
  const keys = join(demo.home, `keys-${login}-${Math.random().toString(36).slice(2, 7)}.json`)
  const run = (...args) => new Promise((done, failed) =>
    execFile(process.execPath, [...quiet, 'dev/mcp-client.mjs', ...args, '--url', demo.url], { cwd: root, env: { ...process.env, MCP_KEYS: keys }, maxBuffer: 1 << 26, timeout: 20_000 }, (error, stdout, stderr) =>
      error ? failed(new Error((stderr || stdout || String(error)).trim())) : done(stdout.trim())))
  await run('connect', '--as', login, ...(brands ? ['--brands', brands] : []), ...(scopes ? ['--scopes', scopes] : []), ...(name ? ['--name', name] : []))
  const parse = (text) => { try { return JSON.parse(text) } catch { return text } }
  return {
    // A picture or a longer text can follow behind the answer, which is the JSON in front.
    call: async (tool, input = {}) => { const out = await run('call', tool, JSON.stringify(input)); const end = out.indexOf('\n}'); return parse(end < 0 ? out : out.slice(0, end + 2)) },
    /** For calls that must be refused: gives back the reason, and fails when the call went through. */
    refused: async (tool, input = {}) => run('call', tool, JSON.stringify(input)).then((out) => { throw new Error(`${tool} should have been refused, but answered ${out.slice(0, 300)}`) }, (error) => error.message),
    /** The names of everything it may use. */
    tools: async () => (await run('tools')).split('\n').map((line) => line.split(' ')[0]),
    leave: () => run('leave'),
  }
}

export function check(condition, message, detail) {
  if (!condition) throw new Error(message + (detail === undefined ? '' : `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`))
}

/** Asks again until it is true, for work that happens in the background. */
export async function until(what, ask, { timeout = 8000, every = 150 } = {}) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    last = await ask()
    if (last) return last
    await new Promise((r) => setTimeout(r, every))
  }
  throw new Error(`Waited ${timeout / 1000} s, but not: ${what}`)
}

/** Fails with what does not fit: a page wider than the screen, a number or a title that is cut, a column under the edge of its table, a button off the screen or over the title, and on a phone whatever a thumb would miss. */
export const fits = async (page, what) => {
  await settled(page)
  const wrong = await page.evaluate(misfits)
  check(!wrong.length, `${what} fits`, wrong)
}

function misfits() {
  const out = []
  const say = (what, el, more = '') => out.push(`${what}: ${(el.innerText || el.getAttribute('aria-label') || el.className).trim().slice(0, 40)} ${more}`.trim())
  const seen = (el) => el.offsetWidth > 1 && getComputedStyle(el).visibility !== 'hidden'
  const wide = Math.max(document.documentElement.scrollWidth, innerWidth)
  if (wide > screen.width && wide > document.documentElement.clientWidth) out.push(`the page is ${wide} wide`)
  // A row that people move sideways, such as chips or a table, may be longer than the screen.
  const moves = (el) => { for (let up = el.parentElement; up; up = up.parentElement) if (['auto', 'scroll'].includes(getComputedStyle(up).overflowX)) return true }
  for (const el of document.querySelectorAll('button, a, input, select')) if (seen(el) && el.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && !moves(el)) say('off the screen', el)
  for (const el of document.querySelectorAll('.kpi strong, .an-tile strong')) if (el.scrollWidth > el.clientWidth + 1) say('cut', el, `${el.clientWidth} of ${el.scrollWidth}`)
  // The name of the page, or of what lies on top of it. One that can be long, such as the name of a campaign, stands on more than one line.
  for (const el of document.querySelectorAll('.so-title h1:not(:has(> .so-back)), .so-back > .clip, .rv-steps small, :is(.dialog, .sheet) > header h2')) if (seen(el) && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2)) say('cut title', el, `${el.clientWidth} x ${el.clientHeight} of ${el.scrollWidth} x ${el.scrollHeight}`)
  // On a phone the rows of a table are cards or move under the finger. On a computer everybody sees every column.
  if (document.documentElement.dataset.device === 'computer' && innerWidth >= 1180) for (const el of document.querySelectorAll('.table-wrap')) if (el.scrollWidth > el.clientWidth + 1) say('under the edge of the table', el.querySelector('thead') ?? el, `${el.clientWidth} of ${el.scrollWidth}`)
  // A day without its month or its year is another day.
  for (const el of document.querySelectorAll('.day-field .clip')) if (el.scrollWidth > el.clientWidth + 1) say('cut day', el, `${el.clientWidth} of ${el.scrollWidth}`)
  // A field in which nobody can read what stands there.
  for (const el of document.querySelectorAll('input:not([type=checkbox], [type=radio], [type=file]), select, textarea')) {
    const style = getComputedStyle(el)
    if (!el.getClientRects().length || style.position === 'absolute' || style.visibility === 'hidden') continue
    if (el.offsetWidth < 48) say('no room', el, el.id)
    // A long name may end in dots, but not after two letters.
    const chosen = el.matches('select') && el.selectedOptions[0]?.text
    if (!chosen) continue
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = style.font
    const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    if (room < Math.min(80, pen.measureText(chosen).width)) out.push(`no room for the choice: ${chosen} ${Math.round(room)}`)
  }
  const title = document.querySelector('.so-title')?.getBoundingClientRect()
  for (const el of document.querySelectorAll('.so-tools > *')) if (title && seen(el) && el.getBoundingClientRect().left < title.right - 2 && el.getBoundingClientRect().top < title.bottom - 2) say('over the title', el)
  // Whatever a small thing looks like, on a phone it answers over 38 px across its middle. Only a link in a sentence is as high as its line.
  if (document.documentElement.dataset.device === 'phone') {
    const was = [...document.querySelectorAll('*')].filter((el) => el.scrollTop || el.scrollLeft).map((el) => [el, el.scrollLeft, el.scrollTop])
    const moved = new Set()
    for (const el of document.querySelectorAll('button, a[href], input, select, textarea')) {
      if (!seen(el) || el.closest('[inert], [aria-hidden=true]')) continue
      for (let up = el.parentElement; up; up = up.parentElement) if (up.scrollHeight > up.clientHeight || up.scrollWidth > up.clientWidth) moved.add(up)
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const { left, top, width, height } = el.getBoundingClientRect()
      const answers = (x, y) => {
        const at = document.elementFromPoint(left + width / 2 + x, top + height / 2 + y)
        return !!at && (el.contains(at) || at.closest('label')?.control === el)
      }
      const reach = (x, y) => { let n = 0; while (n < 38 && answers(x * (n + 1), y * (n + 1))) n++; return n }
      const across = reach(-1, 0) + reach(1, 0)
      const high = reach(0, -1) + reach(0, 1)
      if (answers(0, 0) && Math.min(across, high) < 38) say('too small for a thumb', el, `${across} x ${high}`)
    }
    for (const el of moved) el.scrollTo({ left: 0, top: 0, behavior: 'instant' })
    for (const [el, left, top] of was) el.scrollTo({ left, top, behavior: 'instant' })
  }
  return out
}

async function playwright() {
  const { createRequire } = await import('node:module')
  try { return createRequire(join(root, 'package.json'))('playwright') } catch {}
  try { return createRequire('/')('playwright') } catch {}
  const { execFileSync } = await import('node:child_process')
  try { return createRequire(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim() + '/')('playwright') } catch {}
  throw new Error('These tests need a browser. Run: npm install --no-save playwright && npx playwright install chromium')
}

/** The addresses of this computer, for example for a phone in the same Wi-Fi. */
export const nearby = Object.values(networkInterfaces()).flat().filter((one) => one.family === 'IPv4' && !one.internal).map((one) => one.address)

/**
 * The browser of all journeys. It reaches this computer and nothing else, so no journey ever visits a real website, whatever link it opens:
 * for every other address it has to ask at a door that does not exist.
 */
export async function openBrowser() {
  const { chromium } = await playwright()
  return chromium.launch({ args: ['--proxy-server=127.0.0.1:9', `--proxy-bypass-list=${['localhost', '*.localhost', '127.0.0.1', ...nearby].join(';')}`] })
}

/** A quick swipe of a finger from the middle of something: down on the glass, `by` pixels up or down within a blink, and off again. */
export async function flick(page, target, by) {
  const box = await target.boundingBox()
  const finger = await page.context().newCDPSession(page)
  const at = (part) => [{ x: box.x + box.width / 2, y: box.y + box.height / 2 + by * part }]
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
  for (const part of [0.04, 0.12, 0.25, 0.45, 0.7, 1]) await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(part) })
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await finger.detach()
}

/** Files from the computer: held over the middle of something, where `look` can look around, and dropped there. */
export async function drop(page, target, paths, look) {
  // While the page puts something newer in its place, it is nowhere for a moment.
  const { x, y, width, height } = await until('there is a place to drop on', () => target.boundingBox())
  const hand = await page.context().newCDPSession(page)
  const at = (type) => hand.send('Input.dispatchDragEvent', { type, x: x + width / 2, y: y + height / 2, data: { items: [], files: paths, dragOperationsMask: 1 } })
  await at('dragEnter')
  await at('dragOver')
  // A real hand is never quite still, and the page takes a long silence for files that are gone.
  const moving = setInterval(() => void at('dragOver').catch(() => {}), 200)
  await Promise.resolve(look?.()).finally(() => clearInterval(moving))
  await at('drop')
  await hand.detach()
}

/** Waits until nothing fades or slides any more. What moves for ever, such as a waiting sign, does not count. */
export const settled = (page) =>
  page.evaluate(() => Promise.race([
    new Promise((done) => setTimeout(done, 1500)),
    Promise.all(document.getAnimations().filter((one) => one.effect?.getTiming().iterations !== Infinity).map((one) => one.finished.catch(() => {}))),
  ]).then(() => {}))

export const picture = async (page, folder, name) => {
  mkdirSync(folder, { recursive: true })
  await settled(page)
  await page.screenshot({ path: join(folder, name + '.png') })
}
