import { app, check, fits, until } from './kit.mjs'

/**
 * A live stream from the plan to the results. With YouTube the dashboard does it itself and only says “on air” after YouTube said
 * so. A live in the TikTok app cannot be started from outside, so there the team presses the buttons and types in the numbers.
 */
export const name = 'live stream on YouTube and in the TikTok app'

const MINUTE = 60_000
/** Day and time in Jakarta, as the form wants them. */
const jakarta = (ms) => { const iso = new Date(ms + 7 * 3_600_000).toISOString(); return { day: iso.slice(0, 10), clock: iso.slice(11, 16) } }

export async function run({ browser, demo, as, phone, picture }) {
  const dimas = await as('dimas')
  const read = async (id) => (await dimas.api(`/api/b/zero/live/${id}`)).body
  const idOf = (page) => page.url().split('/live/')[1].split('?')[0]
  /** How far the demo's clock is ahead, because of `later` below. */
  let ahead = 0
  const press = (page, label) => page.getByRole('button', { name: label, exact: true }).filter({ visible: true }).first().click()
  const plan = async (page, where, title) => {
    await page.goto('/zero/live')
    await press(page, 'Plan a live')
    const form = page.getByRole('dialog').last()
    await form.getByRole('button', { name: new RegExp('^' + where) }).click()
    await form.getByLabel('Title').fill(title)
    // In twenty minutes, so that everything of the last hour before a live is on the screen.
    const start = jakarta(Date.now() + ahead + 20 * MINUTE)
    await form.getByRole('button', { name: 'Day and time in Jakarta' }).click()
    await page.locator(`[data-day="${start.day}"]`).click()
    await form.getByLabel('Time in Jakarta', { exact: true }).fill(start.clock)
    await form.getByLabel('Host').fill('Putri')
    await form.getByRole('button', { name: 'Plan the live' }).click()
    await page.waitForURL(/\/live\/st_/)
    return idOf(page)
  }

  // 1. A creator plans it. Making it at YouTube is up to somebody who may approve, and never up to an app.
  const putri = await as('putri')
  const id = await plan(putri, 'YouTube', 'Live uji: tiga minuman tanpa gula')
  await putri.getByText('A reviewer or manager makes this live at YouTube. Finish the checklist until then.').waitFor()
  putri.expect(/^403 POST .*\/live\/.*\/(make|start)$/)
  const planned = await read(id)
  check((await putri.api(`/api/b/zero/live/${id}/make`, 'POST', { version: planned.version })).status === 403, 'a creator cannot make it at YouTube')
  const claude = await app(demo, 'dimas', { brands: 'zero' })
  const tools = await claude.tools()
  check(tools.includes('live_list') && !tools.some((tool) => /live.*(start|make|end|key)/.test(tool)), 'an app can prepare a live, but not start or end one or read its key', tools.filter((tool) => tool.startsWith('live')))

  // 2. The approver reads the question, and an app changes the words behind it. The new ones have to be seen before they become public.
  await dimas.goto(`/zero/live/${id}`)
  await press(dimas, 'Make it at YouTube')
  const making = dimas.getByRole('dialog', { name: 'Make the live at YouTube?' })
  await making.getByText('There is no description yet.').waitFor()
  await dimas.waitForTimeout(1600)
  await claude.call('live_change', { id, version: planned.version, description: 'Tiga minuman, satu sirup.' })
  await dimas.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await dimas.getByText('This live changed while you were looking at it.').waitFor()
  await making.waitFor({ state: 'detached' })
  check(!(await dimas.getByRole('button', { name: 'Make it at YouTube', exact: true }).filter({ visible: true }).count()), 'it cannot be made before somebody has looked at the change')
  await picture(dimas, '0-changed-meanwhile')
  await press(dimas, 'I have seen the changes')

  // Now there is an address and a key for OBS, and nothing is on air.
  await press(dimas, 'Make it at YouTube')
  await making.getByText('Tiga minuman, satu sirup.').waitFor()
  await picture(dimas, '1-make')
  await making.getByRole('button', { name: 'Make the live' }).click()
  await until('YouTube has it', async () => (await read(id)).state === 'created')
  await dimas.getByText('Start the stream in OBS. Nobody sees it until you go live.').waitFor()
  await press(dimas, 'Look for the picture')
  await dimas.getByText('No picture arrives').first().waitFor()
  check(!(await dimas.getByRole('button', { name: 'Go live', exact: true }).filter({ visible: true }).count()), 'without a picture there is no “Go live”')
  dimas.expect(/^409 POST .*\/start$/)
  const early = await dimas.api(`/api/b/zero/live/${id}/start`, 'POST', { title: planned.title, accountId: planned.accountId })
  check(early.status === 409 && (await read(id)).state === 'created', 'and the server says no, too', early)

  // 3. Somebody looks at the key, which is written down, and OBS sends a picture. First a bad one.
  await press(dimas, 'Show')
  const shown = (await dimas.api(`/api/b/zero/live/${id}/key`, 'POST')).body
  await dimas.locator('main').getByText(shown.key).waitFor()
  check(!JSON.stringify(await read(id)).includes(shown.key), 'and it is not part of what the page loads by itself')
  const obs = await (await browser.newContext()).newPage()
  const stream = async (picture) => {
    await obs.goto(`http://127.0.0.1:${demo.port + 15}/obs`)
    await obs.getByLabel('Server').fill(shown.server)
    await obs.getByLabel('Stream key').fill(shown.key)
    await obs.getByLabel('Picture').selectOption(picture)
    await obs.getByRole('button', { name: 'Start streaming' }).click()
    await obs.getByText('Streaming. Go back to the dashboard.').waitFor()
  }
  await stream('low')
  await press(dimas, 'Look for the picture')
  await dimas.getByText('The platform reports a problem').waitFor()
  await picture(dimas, '1-weak-picture')
  await stream('good')
  await demo.tick()
  await until('the picture is good', async () => (await read(id)).health?.level === 'good', { timeout: 40_000, every: 1000 })
  await dimas.reload()
  await dimas.getByText('Picture and sound are good').waitFor()
  await picture(dimas, '2-ready')
  await fits(dimas, 'a live before it starts')

  // 4. Going live needs a second, deliberate yes. The page says “on air” when YouTube has confirmed it.
  await press(dimas, 'Go live')
  const question = dimas.getByRole('dialog', { name: 'Go live now?' })
  const yes = question.getByRole('button', { name: 'Go live on YouTube' })
  check(await yes.isDisabled(), 'the last button waits until somebody has read the question')
  await question.getByRole('checkbox').check()
  await picture(dimas, '3-question')
  await yes.click()
  await until('YouTube says that it is on air', async () => { await demo.tick(); return (await read(id)).state === 'live' }, { timeout: 30_000, every: 1000 })
  await (phone ? dimas.locator('.lv-strip', { hasText: 'Live now' }) : dimas.getByText('You are live on YouTube.')).waitFor()
  await until('people are watching', async () => { await demo.tick(); return (await read(id)).viewers > 0 }, { timeout: 60_000, every: 1000 })
  await dimas.reload()
  await dimas.getByRole('button', { name: 'End the live' }).filter({ visible: true }).waitFor()
  await picture(dimas, '4-on-air')

  // 5. It ends for everybody, and the numbers are those of YouTube.
  await press(dimas, 'End the live')
  await dimas.getByRole('dialog', { name: 'End the live?' }).getByRole('button', { name: 'End the live' }).click()
  await until('YouTube says that it is over', async () => { await demo.tick(); return (await read(id)).state === 'ended' }, { timeout: 30_000, every: 1000 })
  await demo.later((ahead = 30 * MINUTE))
  const done = await until('the results of YouTube are here', async () => { await demo.tick(); const live = await read(id); return live.results.live_peak && live.results.views && live }, { timeout: 30_000, every: 500 })
  check(done.results.views.source !== 'person', 'the views come from YouTube', done.results.views)
  await dimas.reload()
  await dimas.getByText('The live is over, and the results are in.').waitFor()
  await picture(dimas, '5-results')
  await fits(dimas, 'a live with its results')
  await obs.context().close()

  // 6. TikTok has no way in from outside. The dashboard says so instead of pretending, and the team keeps the clock.
  const app2 = await plan(putri, 'TikTok', 'Live uji di aplikasi TikTok')
  await putri.getByText('Go live in the TikTok app. Then press the button, so that the clock runs along.').waitFor()
  await press(putri, 'We have started')
  await putri.getByText('says your team').waitFor()
  await press(putri, 'We are done')
  await press(putri, 'Write down the results')
  const form = putri.getByRole('dialog', { name: 'Results' })
  await form.getByLabel('Live viewers').fill('1.240')
  await form.getByRole('button', { name: 'Save' }).click()
  const typed = await until('the results are saved', async () => { const live = await read(app2); return live.results.live_viewers && live })
  check(typed.results.live_viewers.value === 1240 && typed.results.live_viewers.source === 'person', 'they are marked as typed in', typed.results)
  await picture(putri, '6-by-hand')

  // 7. Two people work on one plan. Whoever saves an open form does not put the old words over the new ones of somebody else.
  const forgotten = await plan(putri, 'TikTok', 'Live uji yang lupa diakhiri')
  await press(putri, 'Change')
  const change = putri.getByRole('dialog').last()
  await change.getByLabel('Host').fill('Rina')
  await dimas.api(`/api/b/zero/live/${forgotten}`, 'PATCH', { version: (await read(forgotten)).version, title: 'Judul baru dari Dimas' })
  putri.expect(/^409 PATCH .*\/live\//)
  await change.getByRole('button', { name: 'Save' }).click()
  await putri.getByText('Somebody changed this live in the meantime. Look at it again first.').waitFor()
  await putri.getByText('Judul baru dari Dimas').first().waitFor({ state: 'attached' })
  await change.getByRole('button', { name: 'Save' }).click()
  await until('the host is saved', async () => (await read(forgotten)).host === 'Rina')
  check((await read(forgotten)).title === 'Judul baru dari Dimas', 'and the title of the other person stays')

  // 8. Nobody presses “We are done”. Hours later the dashboard asks instead of saying that the live still runs.
  const waiting = (await dimas.api('/api/b/zero/live', 'POST', { accountId: planned.accountId, title: 'Live uji yang terlambat', startsAt: Date.now() + ahead + 20 * MINUTE, minutes: 30 })).body
  await dimas.api(`/api/b/zero/live/${waiting.id}/make`, 'POST', { version: waiting.version })
  await press(putri, 'We have started')
  await putri.getByText('says your team').waitFor()
  await demo.later((ahead += 5 * 60 * MINUTE))
  await putri.clock.install({ time: Date.now() + ahead })
  await putri.reload()
  await putri.getByText('The planned time is over. Is the live still running in TikTok?').waitFor()
  await press(putri, 'We are done')
  await picture(putri, '7-when-did-it-end')
  await putri.getByRole('dialog', { name: 'When did the live end?' }).getByRole('button', { name: 'It ended at this time' }).click()
  const late = await until('the live is over', async () => { const live = await read(forgotten); return live.state === 'ended' && live })
  check(late.results.live_minutes.value === 60 * MINUTE, 'with the length that was planned, not with five hours', late.results)

  // 9. The one at YouTube is hours late, too, and can still begin. Whoever looks for its picture always gets an answer.
  await putri.goto(`/zero/live/${waiting.id}`)
  await putri.getByText('The time has passed. Did the live take place?').waitFor()
  await press(putri, 'Look for the picture')
  await putri.getByText('YouTube does not receive a picture yet. Start the stream in OBS first.').waitFor()
}
