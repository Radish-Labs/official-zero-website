import { check, until } from './kit.mjs'

/**
 * The plan at a glance: real pictures inside the days, also on a phone, nothing that jumps while a slow line loads, a status that
 * looks the same in every part, and posts that move to another day. What the page says about a move is true, also when the line is
 * slow or gone.
 */
export const name = 'the plan, pictures in the days, posts that move'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const dayOf = (moment) => new Date(moment + 7 * 3600_000).toISOString().slice(0, 10)

export async function run({ as, phone, picture }) {
  const page = await as('dimas')
  // How much the page moves by itself, as the browser measures it. Below 0.1 is calm.
  await page.context().addInitScript(() => {
    window.moved = 0
    new PerformanceObserver((list) => list.getEntries().forEach((entry) => (window.moved += entry.hadRecentInput ? 0 : entry.value))).observe({ type: 'layout-shift', buffered: true })
  })
  const slow = async (part, ms) => page.route(`**/api/b/zero/${part}?*`, async (route) => {
    const response = await route.fetch()
    await wait(ms)
    await route.fulfill({ response }).catch(() => {})
  })
  await slow('board', 500)
  await slow('streams', 1000)
  await page.goto('/zero/calendar')
  await page.locator('[data-day] [data-post]').first().waitFor()
  await wait(1500)
  const moved = await page.evaluate(() => window.moved)
  check(moved < 0.05, 'nothing jumps while the calendar loads', moved)
  await page.unroute('**/api/b/zero/board?*')
  await page.unroute('**/api/b/zero/streams?*')

  // One status, one mark: on the Overview, for a page and in the calendar.
  const marks = async (path, items) => {
    await page.goto(path)
    await page.locator(items).first().waitFor()
    return page.locator(items).evaluateAll((all, path) => all.map((one) => {
      const { backgroundColor, boxShadow } = getComputedStyle(one.querySelector('.dot'))
      const ring = boxShadow.split(/,(?![^(]*\))/).find((part) => part.includes('inset'))
      return { path, word: one.ariaLabel?.split(', ').pop() ?? one.innerText.split('\n')[0].trim(), mark: ring ? `ring ${ring.match(/rgba?\([^)]*\)/)[0]}` : backgroundColor }
    }), path)
  }
  const looks = Map.groupBy([...(await marks('/zero', '.ov-item')), ...(await marks('/zero/pages', '.pg-state > .state')), ...(await marks('/zero/calendar', '[data-day] .pl-state'))], ({ word }) => word)
  for (const [word, all] of looks) check(new Set(all.map(({ mark }) => mark)).size === 1, `“${word}” looks the same everywhere`, all)
  check(['To review', 'Sent back', 'Approved', 'Draft'].every((word) => new Set(looks.get(word)?.map(({ path }) => path)).size === 3), 'each of them was seen in all three parts', [...looks.keys()])

  const posts = (await page.api('/api/b/zero/posts?limit=200')).body.items
  if (phone) {
    // The week, and the whole month one tap away, from Monday to Sunday. Every day with a post shows its picture, its time and its status.
    const cells = (part) => page.locator(`${part} [data-day]`).evaluateAll((all) => all.map((cell) => ({
      day: cell.dataset.day, picture: !!cell.querySelector('.thumb'), loaded: (cell.querySelector('img')?.naturalWidth ?? 0) > 0, time: cell.querySelector('small')?.innerText ?? '', marks: cell.querySelectorAll('.pl-marks .dot').length, label: cell.getAttribute('aria-label'),
    })))
    await picture(page, '1-week')
    await page.locator('.pl-month').click()
    await until('the pictures of the month are there', async () => (await cells('.pl-strip-month')).filter((cell) => cell.loaded).length > 5)
    const month = await cells('.pl-strip-month')
    check(month.length % 7 === 0 && new Date(month[0].day).getUTCDay() === 1, 'whole weeks, from Monday to Sunday', month.map((cell) => cell.day))
    const planned = new Map(posts.filter((p) => p.scheduledAt ?? p.liveAt).map((p) => [dayOf(p.liveAt ?? p.scheduledAt), p]))
    for (const cell of month.filter((one) => planned.has(one.day))) check(cell.picture && /^\d\d:\d\d$/.test(cell.time) && cell.marks > 0, 'a day with a post shows it', cell)
    const { body } = await page.api(`/api/b/zero/streams?from=${month[0].day}&to=${month.at(-1).day}`)
    const lives = (Array.isArray(body) ? body : body.streams ?? body.items).map((one) => dayOf(one.startsAt))
    check(lives.length > 0 && lives.every((day) => /live stream/.test(month.find((cell) => cell.day === day)?.label)), 'a day with a live says so', lives)
    await picture(page, '2-month')
    await page.locator('.pl-month').click()
  }

  // When nobody can say what a filter finds, the page says so. It does not show the numbers of all posts instead.
  let down = true
  await page.route('**/api/b/zero/posts?*', (route) => (down ? route.abort() : route.continue()))
  await page.goto('/zero/calendar?account=youtube')
  const again = page.locator('.pl-found').getByRole('button', { name: 'Try again' })
  const numbers = async () => (await page.locator('.pl-states b, .pl-chips .chip:not([aria-haspopup]) b').allInnerTexts()).filter((text) => /\d/.test(text)).map(Number)
  await again.waitFor()
  check((await numbers()).length === 0 && !/\d/.test(await page.locator('.pl-found').innerText()), 'no number without an answer', await numbers())
  await picture(page, '2-no-answer')
  down = false
  await again.click()
  const { counts } = (await page.api('/api/b/zero/posts?limit=1&account=youtube')).body
  const own = Object.entries(counts).filter(([key, n]) => n > 0 && !['changed', 'missed'].includes(key)).map(([, n]) => n).sort()
  await until('the numbers of the filter are there', async () => (await numbers()).filter((n) => n > 0).sort().join() === own.join())
  await page.unroute('**/api/b/zero/posts?*')
  await page.goto('/zero/calendar')

  // Without a connection a move is turned back, and only that is said.
  const says = () => page.locator('.toasts .toast').evaluateAll((all) => all.map((one) => one.innerText.replace(/\s+/g, ' ')))
  const post = posts.find((p) => p.title === 'Isi kulkas tim ZERO')
  const shown = page.locator(`[data-day="${dayOf(post.scheduledAt)}"] [data-post="${post.id}"]`)
  if (phone) await page.locator('.pl-strip').getByRole('button', { name: 'Next week' }).click()
  await until('the post is in sight', async () => (await shown.count()) || (phone && (await page.locator('.pl-strip').getByRole('button', { name: 'Next week' }).click(), false)))
  await shown.scrollIntoViewIfNeeded()
  await page.context().setOffline(true)
  if (phone) {
    await shown.locator('.pl-more').click()
    await page.getByRole('menuitem', { name: 'Take off the date' }).click()
  } else {
    await shown.locator('.pl-open').focus()
    await page.keyboard.press('Shift+ArrowRight')
  }
  await until('the page says why', async () => (await says()).some((text) => /No connection/.test(text)))
  check((await says()).length === 1, 'the page does not also say that it was moved', await says())
  await shown.waitFor()
  await page.context().setOffline(false)

  if (!phone) {
    // The next weeks are still on their way when the move is saved, and their answer is older than the move.
    await slow('board', 1200)
    const next = page.locator(`[data-day="${dayOf(post.scheduledAt + 7 * 86_400_000)}"] [data-post="${post.id}"]`)
    await shown.locator('.pl-open').focus()
    await page.keyboard.press('Shift+ArrowDown')
    await next.waitFor()
    for (let i = 0; i < 12; i++) {
      check((await next.count()) === 1, 'the post stays where it was put')
      await wait(250)
    }
    const said = (await says()).filter((text) => !/No connection/.test(text))
    check(said.length === 1 && /^Moved to /.test(said[0]), 'one message, and it is true', said)
    check(dayOf((await page.api(`/api/b/zero/posts/${post.id}`)).body.scheduledAt) === dayOf(post.scheduledAt + 7 * 86_400_000), 'the server has it too')
    await picture(page, '3-moved')
  }
}
