import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monthWeek } from '../../client/features/calendar/plan.ts'
import { addDays, dayLabel, dayOf, weekStart } from '../../shared/time.ts'
import { check, drop, root, settled, until } from './kit.mjs'

/**
 * The calendar in every size: each post names its account and has its whole status, the arrows arrive where they say, nothing in the
 * toolbar covers anything else, the rest of the page folds away, and files from the computer start a new post.
 */
export const name = 'the calendar in every size'
export const devices = ['computer', 'tablet', 'phone']

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** What is wrong with the posts on the page. */
function wrongPosts() {
  const out = []
  const box = (el) => el.getBoundingClientRect()
  const touch = matchMedia('(hover: none)').matches
  /** The letters that somebody can read. Where a name is cut, the dots take the place of the last ones. */
  const read = (el) => {
    if (el.scrollWidth <= el.clientWidth + 1) return el.textContent
    const edge = box(el).right - parseFloat(getComputedStyle(el).fontSize)
    const letter = document.createRange()
    let n = 0
    for (; n < el.textContent.length; n++) {
      letter.setStart(el.firstChild, n)
      letter.setEnd(el.firstChild, n + 1)
      if (box(letter).right > edge) break
    }
    return el.textContent.slice(0, n) + '…'
  }
  const names = new Map()
  for (const item of document.querySelectorAll('.pl-post')) {
    if (!item.offsetWidth) continue
    const what = item.querySelector('.pl-open').getAttribute('aria-label') ?? item.innerText
    const say = (text) => out.push(`${text}: ${what.slice(0, 60)}`)
    const [icon, ...parts] = item.querySelector('.pl-account')?.children ?? []
    const name = parts.map(read).join('')
    if (!icon || name.length < 7) say(`it does not say which account, only “${name}”`)
    const seen = `${icon?.innerHTML} ${name}`
    if (names.has(seen) && names.get(seen) !== parts.map((part) => part.textContent).join('')) say(`another account looks the same, “${name}”`)
    names.set(seen, parts.map((part) => part.textContent).join(''))
    const status = item.querySelector('.pl-state .clip')
    if (status && status.scrollWidth > status.clientWidth + 1) say('the status is cut')
    const button = item.querySelector('.pl-more')
    if (!touch || !button?.offsetWidth) continue
    const dots = box(button.querySelector('svg'))
    for (const text of item.querySelectorAll('.pl-when b, .pl-title, .pl-state, .pl-account > *, .pl-words > span, .tag, .pl-code, .pl-ask, .thumb-mark')) {
      const words = document.createRange()
      words.selectNodeContents(text)
      const { right, bottom } = box(text)
      const under = [...words.getClientRects()].some((line) => Math.min(line.right, right) > dots.left && line.left < dots.right && Math.min(line.bottom, bottom) > dots.top + 2 && line.top < dots.bottom - 2)
      if (under) say(`the button lies on “${text.textContent.slice(0, 20)}”`)
    }
  }
  return { n: document.querySelectorAll('.pl-post').length, out }
}

/** Chooses each account with each campaign, and says what covers something else or leaves the toolbar. */
async function wrongBar() {
  const out = new Set()
  const bar = document.querySelector('.pl-bar')
  const lists = [...bar.querySelectorAll('select')]
  const choose = (list, value) => {
    if (list.value === value) return
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(list, value)
    list.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const named = (el) => (el.querySelector('select, input') ?? el).ariaLabel ?? el.textContent
  // As long as nothing is chosen, both lists show all of their words. Afterwards a long name may be cut.
  const pen = document.createElement('canvas').getContext('2d')
  for (const list of lists) {
    const [{ text }] = list.selectedOptions
    const style = getComputedStyle(list)
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const need = pen.measureText(text).width + (parseFloat(style.letterSpacing) || 0) * text.length
    if (need > list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 0.5) out.add(`“${text}” is cut`)
  }
  const [accounts, campaigns] = lists.map((list) => [...list.options].map(({ value }) => value))
  for (const account of accounts) for (const campaign of campaigns) {
    choose(lists[0], account)
    choose(lists[1], campaign)
    await new Promise((done) => setTimeout(done))
    const parts = [...bar.querySelectorAll('.pl-steps > *, .pl-filters > *')].filter((el) => el.offsetWidth)
    const edge = bar.getBoundingClientRect()
    parts.forEach((part, i) => {
      const a = part.getBoundingClientRect()
      if (a.right > edge.right + 0.5 || a.left < edge.left - 0.5) out.add(`${named(part)} leaves the toolbar`)
      if (part.scrollWidth > part.clientWidth + 1 && !part.matches('.field')) out.add(`${named(part)} is cut`)
      for (const other of parts.slice(i + 1)) {
        const b = other.getBoundingClientRect()
        const [x, y] = [Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)]
        if (x > 0.5 && y > 0.5) out.add(`${named(part)} and ${named(other)} lie on each other, ${Math.round(x)} px, with ${lists.map((list) => list.selectedOptions[0].text).join(' and ')}`)
      }
    })
  }
  for (const list of lists) choose(list, '')
  return { n: accounts.length * campaigns.length, out: [...out] }
}

export async function run({ as, demo, device, phone, picture }) {
  const page = await as('dimas')
  const today = dayOf(Date.now())
  const board = '**/api/b/zero/board?*'

  // Each post says where it goes. ZERO has two accounts on Instagram, and nobody has to guess which one it is.
  const sizes = { computer: [[820, 1000], [1024, 900], [1180, 900], [1280, 900], [1440, 900], [1920, 1080]], tablet: [[1180, 820], [820, 1180]], phone: [[390, 844], [360, 740]] }[device]
  for (const lang of ['en', 'id']) {
    const reader = lang === 'en' ? page : await as('sari', { lang, theme: 'light' })
    for (const view of phone ? ['list'] : ['month', 'week']) {
      await reader.goto(`/zero/calendar${view === 'week' ? '?view=week' : ''}`)
      await reader.locator('[data-day] .pl-post').first().waitFor()
      for (const [width, height] of sizes) {
        await reader.setViewportSize({ width, height })
        await settled(reader)
        const { n, out } = await reader.evaluate(wrongPosts)
        check(n > 5 && !out.length, `every post is clear in the ${view} at ${width}, ${lang}`, out)
        // Above the weeks, a mouse cannot scroll to a status that is cut off.
        const hidden = await reader.evaluate(() => {
          const strip = document.querySelector('.pl-band .pl-chips')
          const edge = strip?.getBoundingClientRect().right + 1
          return [...(strip?.querySelectorAll('.chip') ?? [])].filter((chip) => chip.getBoundingClientRect().right > edge).map((chip) => chip.textContent)
        })
        check(!hidden.length, `every status can be seen at ${width}, ${lang}`, hidden)
        await picture(reader, `posts-${view}-${width}-${lang}`)
      }
    }
  }
  if (device === 'computer') await page.setViewportSize({ width: 1440, height: 900 })

  // The arrows and Today arrive where they say, however fast the server answers and however fast somebody presses.
  const place = () => page.evaluate(() => {
    const top = (document.querySelector('.pl-names') ?? document.querySelector('.pl-strip')).getBoundingClientRect().bottom
    return [...document.querySelectorAll('.pl-weeks [data-mark], .pl-agenda [data-mark]')].find((el) => Math.abs(el.getBoundingClientRect().top - top) <= 1.5)?.dataset.mark
  })
  const arrives = async (day, what) => {
    await until(`${what}: ${day} is on top`, async () => (await place()) === day, { timeout: 4000 })
    await wait(350)
    check((await place()) === day, `${what}, and it stays there`, await place())
  }
  const [back, next] = (phone ? ['Previous week', 'Next week'] : ['Previous month', 'Next month']).map((label) => page.getByRole('button', { name: label }))
  const press = async (button, times) => {
    for (let i = 0; i < times; i++) await button.click()
  }
  /** Where the arrows lead: a phone goes week by week, everything else to the week in which the month begins. */
  const after = (day, by, times) => {
    for (let i = 0; i < times; i++) day = phone ? addDays(weekStart(day), 7 * by) : monthWeek(day, by)
    return day
  }
  const start = phone ? today : weekStart(today)
  for (const ms of [0, 60, 250]) {
    await page.route(board, async (route) => { await wait(ms); await route.continue().catch(() => {}) })
    await page.goto('/zero/calendar')
    await page.locator('[data-day] .pl-post').first().waitFor()
    await press(back, 1)
    await arrives(after(start, -1, 1), `one press back, ${ms} ms`)
    await press(back, 3)
    await arrives(after(start, -1, 4), `three quick ones more, ${ms} ms`)
    await page.getByRole('button', { name: 'Today', exact: true }).first().click()
    await arrives(start, `today, ${ms} ms`)
    await press(next, 3)
    await arrives(after(start, 1, 3), `three quick ones ahead, ${ms} ms`)
    await page.unroute(board)
  }
  // Whoever begins in the week view and changes to the month sees the same place and the same name above it.
  if (!phone) {
    const heading = () => page.locator('.pl-month h2').innerText()
    const says = await heading()
    await page.goto('/zero/calendar?view=week')
    await page.locator('.pl-bar').getByText('Month', { exact: true }).click()
    await press(next, 3)
    await arrives(after(start, 1, 3), 'from the week view to the month, and three ahead')
    check((await heading()) === says, 'the name of the month follows', { says, now: await heading() })
  }

  // Another size gives the days another height. The same week stays on top.
  const size = page.viewportSize()
  for (const now of [phone ? { width: 844, height: 390 } : { width: 820, height: 1180 }, size]) {
    await page.setViewportSize(now)
    await arrives(after(start, 1, 3), `turned to ${now.width} x ${now.height}`)
  }
  if (phone) return check((await page.locator('.pl-fold').count()) === 0, 'a phone shows one thing under the other, so nothing folds')

  await page.getByTitle('Go to a date').click()
  await page.getByRole('dialog', { name: 'Go to a date' }).getByRole('button', { name: 'Next month' }).click()
  const far = page.getByRole('dialog', { name: 'Go to a date' }).locator('.cal-grid [data-day]').last()
  const day = await far.getAttribute('data-day')
  await far.click()
  await arrives(weekStart(day), 'a day from the picker')

  // Only the calendar: what waits and the two buttons stay above the weeks, and the browser remembers it.
  await page.goto('/zero/calendar')
  const waits = page.getByRole('complementary', { name: 'What waits' })
  const states = page.getByRole('group', { name: 'Show only' })
  await states.waitFor()
  const weeks = page.locator('.pl-board')
  const before = await weeks.boundingBox()
  await page.getByRole('button', { name: 'Show only the calendar' }).focus()
  await page.keyboard.press('Enter')
  for (const again of [false, true]) {
    if (again) await page.reload()
    await page.getByRole('button', { name: 'Show everything' }).waitFor()
    const room = await weeks.boundingBox()
    check((await states.count()) === 0 && room.width * room.height > before.width * before.height, 'only the calendar is there, and it has more room', room)
    for (const part of [waits.getByRole('heading', { name: /posts? to review/ }), waits.getByRole('button', { name: 'Start reviewing' }), waits.getByRole('button', { name: 'New post' })]) {
      const { y, height } = await part.boundingBox()
      check(y + height <= room.y, 'what waits stays above the weeks', { y, height, room })
    }
  }
  await picture(page, 'only')
  await page.getByRole('button', { name: 'Show everything' }).click()
  await states.waitFor()
  check(await page.evaluate(() => document.activeElement.classList.contains('pl-fold')), 'whoever turned it with a key can turn it again')

  // Nothing in the toolbar covers anything else, whatever is chosen. The answers do not matter here, so they come at once.
  if (device === 'computer')
    for (const lang of ['en', 'id']) {
      const reader = await as('sari', { lang })
      await reader.route('**/api/b/zero/posts?*', (route) => route.fulfill({ json: { items: [], counts: { review: 0, sent_back: 0, hold: 0, approved: 0, draft: 0, scheduled: 0, live: 0, failed: 0 }, ids: [] } }))
      // A name of two months from two years is the longest one.
      await reader.goto(`/zero/calendar?day=${Number(today.slice(0, 4)) - (today.slice(5) < '12-21' ? 1 : 0)}-12-28`)
      await reader.locator('.pl-filters select').nth(1).waitFor()
      for (const width of [820, 960, 1120, 1240, 1420, 1440, 1536, 1920]) {
        await reader.setViewportSize({ width, height: 900 })
        const { n, out } = await reader.evaluate(wrongBar)
        check(n > 20 && !out.length, `the toolbar at ${width}, ${lang}`, out)
      }
    }
  if (device !== 'computer') return

  // Files from the computer: on a day they start a post on that day, beside the days one without a date, and no page is ever left.
  const [first, second, third] = ['zero-coffee', 'zero-group', 'zero-fruit'].map((name, i) => {
    const path = join(demo.home, `foto-${i + 1}.jpg`)
    writeFileSync(path, Buffer.concat([readFileSync(join(root, 'dev/media', name + '.jpg')), Buffer.from('new')]))
    return path
  })
  const form = page.getByRole('dialog', { name: 'New post' })
  const holds = async (n, day) => {
    await until(`${n} of the files are in one new post`, async () => (await form.locator('.cmp-tile img').count()) === n)
    const says = await form.getByLabel('When').first().innerText()
    check(says.trim() === day, 'on the day where they were dropped', says)
  }
  const close = async () => {
    await form.getByRole('button', { name: 'Close' }).click()
    await page.getByRole('button', { name: 'Throw away' }).click()
    await form.waitFor({ state: 'detached' })
  }
  await page.goto('/zero/calendar')
  const soon = addDays(weekStart(today), 8)
  const cell = page.locator(`.pl-day[data-day="${soon}"]`)
  await cell.waitFor()
  await drop(page, cell, [first, second], async () => {
    await page.getByText(/^Drop to start a new post on /).waitFor()
    check((await page.locator('.pl-day.is-over').getAttribute('data-day')) === soon && (await page.locator('.is-no').count()) === 0, 'the day shows that it takes the files, and nothing looks like a mistake')
    await picture(page, 'files-over')
  })
  await holds(2, dayLabel(soon, 'en', today, true))
  await picture(page, 'files-form')
  await close()
  await drop(page, page.locator('.pl-month h2'), [first], async () => {
    await page.getByText('Drop to start a new post', { exact: true }).waitFor()
    check((await page.locator('.pl-day.is-over').count()) === 0, 'beside the days no day takes it')
  })
  await holds(1, 'No date yet')
  await close()
  await page.goto('/zero/campaigns')
  await page.getByRole('heading', { name: 'Campaigns', exact: true }).waitFor()
  await drop(page, page.locator('main'), [first])
  await wait(400)
  check(new URL(page.url()).pathname === '/zero/campaigns' && page.context().pages().length === 1 && (await form.count()) === 0, 'a page that takes no files stays where it is', page.context().pages().map((one) => one.url()))

  await page.goto('/zero/library')
  const tiles = page.locator('.lib-tile')
  await tiles.first().waitFor()
  const had = await tiles.count()
  await drop(page, page.locator('main'), [third], () => page.getByText('Drop to upload').waitFor())
  await until('the library takes a file from anywhere on its page', async () => (await tiles.count()) > had)

  // A post still moves to another day by dragging.
  await page.goto('/zero/calendar')
  const post = (await page.api('/api/b/zero/posts?limit=200')).body.items.find((one) => one.title === 'Mini atau botol besar?')
  const goal = page.locator(`.pl-day[data-day="${addDays(dayOf(post.scheduledAt), 3)}"]`)
  await page.locator(`.pl-weeks [data-post="${post.id}"]`).hover()
  await page.mouse.down()
  const { x, y, width, height } = await goal.boundingBox()
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 8 })
  check(/is-over/.test(await goal.getAttribute('class')), 'the day under the post takes it')
  await page.mouse.up()
  await goal.locator(`[data-post="${post.id}"]`).waitFor()
}
