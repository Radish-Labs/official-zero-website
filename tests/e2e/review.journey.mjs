import { app, check, fits, flick, settled, until } from './kit.mjs'

/**
 * The way of a post: the calendar, the review, back with a note, a revision by Claude, the review again, approved, scheduled at
 * Buffer, live. Between the steps it checks what must never happen: an app that approves, an approval for an older version, and a
 * post that goes out twice.
 */
export const name = 'calendar, review, send back, revision by Claude, approve, delivery'

const HOUR = 3600_000
const NOTE = 'Sebutkan botol 250 ml di baris pertama.'
const CAPTION = 'Botol 250 ml, cukup untuk seminggu lembur ☕\n\nBikin ini dulu, lima menit saja.\n\n#Lembur #KopiSusu'

export async function run({ demo, as, phone, picture }) {
  const page = await as('dimas')
  const read = async (id) => (await page.api(`/api/b/zero/posts/${id}`)).body

  /** Two presses in a row at one place, as somebody does who is in a hurry. What lies there may change in between. */
  const twice = async (button) => {
    // This only waits until it stands still and nothing lies over it.
    await button.click({ trial: true })
    const { x, y, width, height } = await button.boundingBox()
    const press = () => (phone ? page.touchscreen : page.mouse)[phone ? 'tap' : 'click'](x + width / 2, y + height / 2)
    await press()
    await page.waitForTimeout(90)
    await press()
  }

  /** The post on its day in the calendar. What does not fit on a full day is behind “+1 more”, here as for everybody. */
  const inCalendar = async (id) => {
    const day = `[data-day="${new Date((await read(id)).scheduledAt + 7 * 3600_000).toISOString().slice(0, 10)}"]`
    const shown = page.locator(`${day} [data-post="${id}"]`).first(), rest = page.locator(`${day} .pl-rest`)
    // The lives arrive a moment after the posts and take a place on their day, so the last post of it can still go behind the button.
    await page.locator(phone ? '.pl-agenda' : '.pl-board:not(.is-loading)').first().waitFor()
    await until('the calendar shows this day', async () => (await shown.count()) || (await rest.count()))
    if (!(await shown.count())) await rest.click()
    const found = (await shown.count()) ? shown : page.locator(`[role=dialog] [data-post="${id}"]`)
    await found.scrollIntoViewIfNeeded()
    return found
  }

  // The writer starts with what came back to her, not with posts that somebody else decides about.
  const putri = await as('putri')
  await putri.goto('/zero/calendar')
  await putri.getByRole('heading', { name: '2 posts were sent back' }).waitFor()
  // The number on her calendar is what waits for her: the two that came back, and one that a network refused.
  await putri.locator(phone ? '.so-dock b' : '.so-count').getByText('3', { exact: true }).waitFor()
  await putri.getByRole('button', { name: 'See what to change' }).first().click()
  await putri.waitForURL(/\/zero\/review\/po_/)
  const hers = await read(putri.url().split('/review/')[1].split('?')[0])
  check(hers.status === 'sent_back', 'the first one is on the screen', putri.url())
  // She reads the note at once, also on a phone, where everything about a post is below the edge of the screen. The first thing to
  // press is Edit, and nobody hands in the same post again by accident.
  const bar = putri.locator('.rv-acts')
  await (phone ? bar : putri.locator('.rv-side')).getByText(hers.note.text).first().waitFor()
  await bar.locator('.btn.is-main').filter({ hasText: 'Edit' }).waitFor()
  await picture(putri, '0-sent-back')
  await bar.getByRole('button', { name: 'Send for review' }).click()
  await bar.getByText('Nothing has changed since it came back. Send it anyway?').waitFor()
  check((await read(hers.id)).status === 'sent_back', 'this only asks')
  // The question takes no answer in its first moment, because that would be the second half of a double press.
  await putri.waitForTimeout(500)
  await bar.getByRole('button', { name: 'Yes, send it' }).click()
  await until('it waits for a review again', async () => (await read(hers.id)).status === 'review')
  // Whoever decides sees that it is the same post, before reading it again.
  await page.goto(`/zero/review/${hers.id}`)
  await page.locator(phone ? '.rv-pull-head' : '.rv-side').getByText('Not changed', { exact: true }).waitFor()

  // The calendar says how much waits, and the post is on its day.
  await page.goto('/zero/calendar')
  const { items } = (await page.api('/api/b/zero/posts?board=review&limit=100')).body
  await page.getByRole('heading', { name: `${items.length} posts to review` }).waitFor()

  // The big button goes through exactly these. The page says for which brand, and how many are left.
  await page.getByRole('button', { name: 'Start reviewing' }).first().click()
  const about = page.locator(phone ? '.rv-steps' : '.rv-title')
  await about.getByText(`ZERO · ${items.length} left to review`).waitFor()
  await page.locator('.rv-steps').getByText(`1 of ${items.length}`, { exact: true }).waitFor()
  await page.locator('.rv-acts').getByRole('button', { name: /^Approve/ }).waitFor()
  // On a tablet that stands upright, the last button is on the screen too.
  if (!phone) await page.setViewportSize({ width: 768, height: 1024 })
  await fits(page, 'the review')
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Close' }).first().click()
  await page.waitForURL(/\/zero\/calendar/)
  // Searching, counting and reviewing go by one rule. This word stands late in one caption, so no card in the calendar shows it.
  await page.goto('/zero/calendar?q=produknya')
  await page.getByText('“produknya”: 1 post').waitFor()
  const kopi = (await page.api('/api/b/zero/posts?q=kopi&limit=200')).body.items.length
  await page.goto('/zero/calendar?q=kopi')
  await page.getByText(`“kopi”: ${kopi} posts`).waitFor()
  const chips = await page.locator(phone ? '.pl-chips .chip:not([aria-haspopup]) b' : '.pl-states b').allInnerTexts()
  check(chips.reduce((sum, n) => sum + Number(n), 0) === kopi, 'the numbers of all statuses together are what the search found', { chips, kopi })
  const facebook = items.filter((p) => p.platform === 'facebook')
  await page.goto(`/zero/calendar?account=${facebook[0].accountId}`)
  await page.getByRole('heading', { name: facebook.length === 1 ? '1 post to review' : `${facebook.length} posts to review` }).waitFor()
  await page.getByRole('button', { name: 'Start reviewing' }).first().click()
  await about.getByText(`ZERO · ${facebook.length} left to review · Facebook`).waitFor()
  await page.goto('/zero/calendar')

  const post = items.find((p) => p.title === 'Kopi susu untuk yang lembur')
  check(post, 'the demo has the post for this journey')
  const waits = await inCalendar(post.id)
  await picture(page, '1-calendar')
  if (!phone) {
    // Whoever works with the keyboard comes back to the post that was open, not to the top of the page.
    await waits.locator('.pl-open').focus()
    await page.keyboard.press('Enter')
    await page.waitForURL(new RegExp(`/zero/review/${post.id}`))
    await page.locator('.rv-acts').getByRole('button', { name: /^Approve/ }).waitFor()
    await page.keyboard.press('Escape')
    await page.waitForURL(/\/zero\/calendar/)
    const day = new Date(post.scheduledAt + 7 * 3600_000).toISOString().slice(0, 10)
    await until('the post has the focus again, or the button of its day', () => page.evaluate(([id, day]) => {
      const on = document.activeElement
      return on.closest('[data-post]')?.dataset.post === id || (on.matches('.pl-rest') && on.closest('[data-day]').dataset.day === day)
    }, [post.id, day]))
  }
  await (await inCalendar(post.id)).locator('.pl-open').click()

  // Review: what people will see, where and when it goes, and the decision.
  await page.waitForURL(new RegExp(`/zero/review/${post.id}`))
  const decide = (label) => page.locator('.rv-acts').getByRole('button', { name: new RegExp(`^${label}`) })
  await decide('Approve').waitFor()
  check((await page.locator('video').count()) > 0, 'the video is in the preview')
  if (!phone) {
    await page.locator('.rv-side').getByText('Masih ada satu revisi lagi?').waitFor()
    await page.locator('.rv-side').getByText('ZERO-0002').waitFor()
  }
  await picture(page, '2-review')
  if (phone) {
    // A flick pulls up the sheet with the details. The very next tap counts: the browser must not take it for the end of a glide.
    const head = page.locator('.rv-pull-head')
    await flick(page, head, -170)
    await until('the details are up', () => page.locator('.rv-pull.is-open').count())
    await settled(page)
    await head.tap()
    await until('one tap closes them again', async () => !(await page.locator('.rv-pull.is-open').count()), { timeout: 2000 })
  }

  // “Cancel” lies where “Approve” was. Whoever presses it twice has decided nothing.
  await decide('Send back').click()
  const cancel = page.locator('.rv-note, [role=dialog]').getByRole('button', { name: 'Cancel' })
  await cancel.waitFor()
  await settled(page)
  await page.waitForTimeout(500)
  await twice(cancel)
  await page.waitForTimeout(700)
  check((await read(post.id)).status === 'review' && page.url().includes(post.id), 'Cancel pressed twice approves nothing', await read(post.id))

  // Send back needs a note.
  await decide('Send back').click()
  const send = page.locator('.rv-note, [role=dialog]').getByRole('button', { name: 'Send back' })
  check(await send.isDisabled(), 'nothing goes back without a note')
  await page.getByRole('textbox', { name: 'What should change?' }).fill(NOTE)
  await picture(page, '3-send-back')
  await send.click()
  await until('the post was sent back', async () => (await read(post.id)).status === 'sent_back')
  await until('the next post is on the screen', () => !page.url().includes(post.id))

  // Claude finds it, reads the note and changes the text. It has no way to decide.
  const claude = await app(demo, 'putri', { brands: ['zero'] })
  const tools = await claude.tools()
  check(tools.includes('posts_revise') && !tools.some((t) => /approve|publish|send_back|hold/.test(t)), 'no tool approves or publishes', tools)
  const waiting = await claude.call('posts_list', { status: 'sent_back' })
  check(waiting.posts.some((p) => p.post_id === post.id), 'Claude finds what was sent back')
  const now = await claude.call('posts_get', { post_id: post.id })
  check(now.reviewer_note?.text === NOTE, 'Claude reads the note', now.reviewer_note)
  const old = await read(post.id)
  const revised = await claude.call('posts_revise', { post_id: post.id, version: now.version, caption: CAPTION, note: 'Botol 250 ml sekarang di baris pertama.' })
  const submitted = revised.status === 'review' ? revised : await claude.call('posts_submit', { post_id: post.id, version: revised.version })
  check(submitted.status === 'review', 'it waits for a person again', submitted)

  // The calendar marks it. Somebody who still looks at the old version cannot approve the new one by accident.
  page.expect(/^409 POST .*approve/)
  const stale = await page.api(`/api/b/zero/posts/${post.id}/approve`, 'POST', { version: old.version, revision: old.revision })
  check(stale.status === 409, 'an approval of the older version is refused', stale)
  await page.goto('/zero/calendar')
  const changed = await inCalendar(post.id)
  await changed.getByText('Changed').waitFor()
  await picture(page, '4-changed')
  await changed.locator('.pl-open').click()

  // The reviewer sees the note, the answer and what is different, and approves.
  await page.waitForURL(new RegExp(post.id))
  await decide('Approve').waitFor()
  if (phone) await page.locator('.rv-grip, .rv-sheet').first().click({ trial: false }).catch(() => {})
  await page.getByText('Botol 250 ml sekarang di baris pertama.').first().waitFor({ state: 'attached' })
  await picture(page, '5-what-changed')
  // The time is a part of what is approved. When it moves while somebody reads, they see it first.
  await page.waitForTimeout(1600)
  const later = new Date((await read(post.id)).scheduledAt + 8 * HOUR).toISOString().slice(0, 16)
  await claude.call('posts_revise', { post_id: post.id, version: (await read(post.id)).version, scheduled_for: later, note: 'Satu jam lebih lambat.' })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await decide('I have seen the changes').waitFor()
  check(!(await decide('Approve').count()), 'nobody approves a time that they have not seen')
  await picture(page, '5b-another-time')
  await decide('I have seen the changes').click()
  await decide('Approve').click()
  const approved = await until('the post is approved', async () => { const p = await read(post.id); return p.status === 'approved' && p })
  check(approved.delivery === 'none', 'approved is not published', approved.delivery)
  check(approved.approved.by.name === 'Dimas', 'a person approved it', approved.approved)

  // A person schedules it. Buffer confirms it once, also when the button is pressed twice.
  await page.goto(`/zero/review/${post.id}?from=calendar`)
  const both = await Promise.all([1, 2].map(() => page.api(`/api/b/zero/posts/${post.id}/schedule`, 'POST', { version: approved.version })))
  page.expect(/^4\d\d POST .*schedule/)
  check(both.some((r) => r.status === 200), 'it can be scheduled', both)
  await demo.tick()
  // Buffer takes its time with a video before it accepts the post.
  await until('Buffer has it', async () => { await demo.tick(); return (await read(post.id)).delivery === 'scheduled' }, { timeout: 30_000, every: 400 })
  await page.reload()
  await page.getByText('Buffer has it').first().waitFor({ state: 'attached' })
  await picture(page, '6-scheduled')

  // The same launch goes to three accounts. Whoever decides about one and opens the next finds the new state there at once.
  if (!phone) {
    const launch = (await page.api('/api/b/zero/posts?board=review&limit=100')).body.items.filter((p) => p.title === 'Peluncuran ZERO Mini')
    const [one, other] = ['instagram', 'tiktok'].map((network) => launch.find((p) => p.platform === network))
    const also = (name) => page.locator('.rv-also button').filter({ has: page.getByLabel(name) })
    await page.goto(`/zero/review/${one.id}?board=review&from=calendar`)
    await also('TikTok').click()
    await page.waitForURL(new RegExp(`/zero/review/${other.id}`))
    await also('Instagram').getByText('To review').waitFor()
    // It stands where “TikTok” just was. Pressed within the same moment, it would be the second half of a double press.
    await page.waitForTimeout(500)
    await also('Instagram').click()
    await page.waitForURL(new RegExp(`/zero/review/${one.id}`))
    await decide('Approve').click()
    await page.waitForURL(new RegExp(`/zero/review/${other.id}`))
    await also('Instagram').getByText('Approved').waitFor({ timeout: 2500 })
  }

  // A post on hold waits for something. Approve pressed twice asks whether that is solved, and does not answer it as well.
  const held = (await page.api('/api/b/zero/posts?board=hold')).body.items[0]
  await page.goto(`/zero/review/${held.id}`)
  await decide('Approve').waitFor()
  await settled(page)
  await twice(decide('Approve'))
  await page.getByRole('alertdialog').getByText('Is that solved?').waitFor()
  await page.waitForTimeout(600)
  check((await read(held.id)).status === 'hold', 'it still is on hold')

  // The others are decided too. Approved is not published, so the end of the review and the calendar say what is still to do.
  const others = (await page.api('/api/b/zero/posts?board=review&limit=100')).body.items
  const last = others.find((p) => p.platform === 'instagram' && p.scheduledAt > Date.now() + 86_400_000)
  for (const p of others.filter((p) => p !== last)) {
    const { status } = await page.api(`/api/b/zero/posts/${p.id}/approve`, 'POST', { version: p.version, revision: p.revision })
    check(status === 200, 'the others are approved', p.title)
  }
  await page.goto(`/zero/review/${last.id}?board=review&from=calendar`)
  await decide('Approve').click()
  await page.getByText('Everything is reviewed').waitFor()
  await page.getByText('Approved posts go out only when somebody schedules them.').waitFor()
  await picture(page, '7-finished')
  // The question names what it is about to schedule.
  const question = page.getByRole('dialog', { name: /^Schedule \d+ posts?\?$/ })
  await page.getByRole('button', { name: 'Schedule 1 post' }).click()
  await question.locator('li').filter({ hasText: last.title }).waitFor()
  await question.getByRole('button', { name: 'Schedule', exact: true }).click()
  await until('the last one is at Buffer', async () => { await demo.tick(); return (await read(last.id)).delivery === 'scheduled' }, { timeout: 30_000, every: 400 })
  await page.getByRole('button', { name: 'Back to the calendar' }).click()
  // The next post is named, and whether it only waits for its hour or for somebody to schedule it. Which one it is depends on the hour.
  const coming = (await page.api('/api/b/zero/posts?limit=200')).body.items.filter((p) => ['approved', 'scheduled'].includes(p.board) && p.scheduledAt > Date.now()).sort((a, b) => a.scheduledAt - b.scheduledAt || a.id.localeCompare(b.id))
  await page.locator('.pl-head p').filter({ hasText: coming[0].title }).getByText(coming[0].board === 'approved' ? /^“.+” is approved for .+, but nobody scheduled it yet\.$/ : /^Next is “.+”, .+\.$/).waitFor()
  // One thing has one number: on the button, in the line above the calendar or at the list, and in the question that names them all.
  const amount = async (place) => Number((await place.innerText()).match(/\d+/)[0])
  const button = { name: /^Schedule \d+ posts$/ }
  const numbers = [await amount(page.locator('.pl-head').getByRole('button', button))]
  if (phone) {
    const line = page.getByRole('button', { name: /\d ready to schedule/ })
    numbers.push(Number((await line.innerText()).match(/(\d+) ready to schedule/)[1]))
    await line.click()
  }
  const ready = page.locator('.pl-wait').filter({ has: page.getByRole('heading', { name: /^Ready to schedule/ }) })
  await ready.waitFor()
  await picture(page, '8-not-scheduled')
  numbers.push(await amount(ready.getByRole('heading')), await amount(ready.getByRole('button', button)))
  // The second half of a double press does not close the question again.
  await twice(ready.getByRole('button', button))
  await question.waitFor()
  await settled(page)
  await picture(page, '8b-what-will-be-scheduled')
  numbers.push(await question.locator('li').count())
  check(numbers[0] > 1 && numbers.every((n) => n === numbers[0]), 'the same number everywhere', numbers)
  await question.getByRole('button', { name: 'Schedule', exact: true }).click()
  const open = async () => (await page.api('/api/b/zero/posts?board=approved&limit=100')).body.items.filter((p) => p.scheduledAt > Date.now() + 60_000 && p.delivery === 'none')
  await until('every approved post with a time is in line', async () => { await demo.tick(); return !(await open()).length }, { timeout: 30_000, every: 400 })

  // Its time comes. It is live when the network has it, and it went out exactly once.
  await demo.later(Math.max(0, approved.scheduledAt - Date.now()) + HOUR)
  const live = await until('the post is live', async () => { await demo.tick(); const p = await read(post.id); return p.delivery === 'live' && p }, { timeout: 30_000, every: 400 })
  check(live.liveUrl, 'it has the address on the network', live)
  await page.goto('/zero/calendar')
  await inCalendar(post.id)
  await picture(page, '9-live')
  await claude.leave()
}
