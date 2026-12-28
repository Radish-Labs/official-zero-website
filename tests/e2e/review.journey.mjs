import { app, check, until } from './kit.mjs'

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

  // The calendar says how much waits, and the post is on its day.
  await page.goto('/zero/calendar')
  const { items } = (await page.api('/api/b/zero/posts?board=review&limit=100')).body
  await page.getByRole('heading', { name: `${items.length} posts to review` }).waitFor()
  const post = items.find((p) => p.title === 'Kopi susu untuk yang lembur')
  check(post, 'the demo has the post for this journey')
  /** Finds it on its day. A full day folds its last posts, so the day opens first when it has to. */
  const onItsDay = async () => {
    const day = `[data-day="${new Date((await read(post.id)).scheduledAt + 7 * HOUR).toISOString().slice(0, 10)}"]`
    const rest = page.locator(`${day} .pl-rest`)
    await page.locator(`${day} [data-post="${post.id}"]`).or(rest).first().waitFor()
    if (!(await page.locator(`${day} [data-post="${post.id}"]`).count())) await rest.click()
    const found = page.locator(`[data-post="${post.id}"]`).last()
    await found.scrollIntoViewIfNeeded()
    return found
  }
  const inCalendar = await onItsDay()
  await picture(page, '1-calendar')
  await inCalendar.locator('.pl-open').click()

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
  const changed = await onItsDay()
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
  const twice = await Promise.all([1, 2].map(() => page.api(`/api/b/zero/posts/${post.id}/schedule`, 'POST', { version: approved.version })))
  page.expect(/^4\d\d POST .*schedule/)
  check(twice.some((r) => r.status === 200), 'it can be scheduled', twice)
  await demo.tick()
  // Buffer takes its time with a video before it accepts the post.
  await until('Buffer has it', async () => { await demo.tick(); return (await read(post.id)).delivery === 'scheduled' }, { timeout: 30_000, every: 400 })
  await page.reload()
  await page.getByText('Buffer has it').first().waitFor({ state: 'attached' })
  await picture(page, '6-scheduled')

  // Its time comes. It is live when the network has it, and it went out exactly once.
  await demo.later((await read(post.id)).scheduledAt - Date.now() + HOUR)
  const live = await until('the post is live', async () => { await demo.tick(); const p = await read(post.id); return p.delivery === 'live' && p }, { timeout: 30_000, every: 400 })
  check(live.liveUrl, 'it has the address on the network', live)
  await page.goto('/zero/calendar')
  await onItsDay()
  await picture(page, '7-live')
  await claude.leave()
}
