import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, dayLabel, dayOf } from '../../shared/time.ts'
import { check, drop, fits, root, until } from './kit.mjs'

/**
 * What somebody wrote is never lost and never sent twice. An answer gets lost and a word is corrected before the next press, somebody else is
 * quicker, the same draft is open in two windows, and a file falls on a day while an older draft still waits.
 */
export const name = 'sending again: lost answers, kept drafts, two windows'

export async function run({ as, demo, phone, picture }) {
  const [putri, dimas] = [await as('putri'), await as('dimas')]
  const other = await putri.context().newPage()
  const SAVE = phone ? 'Save draft' : 'Save as draft'
  /** What one window shows. */
  const at = (page) => {
    const form = page.getByRole('dialog', { name: 'New post', exact: true })
    const button = (name) => form.getByRole('button', { name, exact: true })
    return { form, button, caption: form.getByLabel('Caption'), async open() {
      await page.goto('/zero/calendar')
      await page.getByRole('button', { name: 'New post' }).first().click()
      await form.waitFor()
    } }
  }
  const { form, button, caption, open } = at(putri)
  const found = async (words) => (await putri.api(`/api/b/zero/posts?limit=50&q=${encodeURIComponent(words)}`)).body.items.filter((one) => one.title.startsWith(words))
  const read = async (id) => (await putri.api(`/api/b/zero/posts/${id}`)).body
  /** The dashboard does the work, and its answer gets lost on the way back, once. */
  const lose = async (address, method) => {
    const lost = { yet: false }
    await putri.route(address, async (route) => {
      if (route.request().method() !== method || lost.yet) return route.fallback()
      lost.yet = true
      await route.fetch()
      await route.abort()
    })
    return () => until('the answer got lost', () => lost.yet)
  }
  /** Facebook, unless the form remembers it from the last time. */
  const face = async () => {
    const chip = form.locator('.chip', { hasText: 'Facebook' }).first()
    if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click()
  }
  const start = async (words) => {
    await open()
    await face()
    await caption.fill(words)
  }
  const POSTS = '**/api/b/zero/posts'
  const AFTER_ALL = 'The first version arrived after all'

  const parts = {
    async 'a corrected word and the other button'() {
      await start('Racikan pagi tnapa gula')
      const lost = await lose(POSTS, 'POST')
      await button(SAVE).click()
      await lost()
      const [first] = await until('the post is there, and nobody said so', async () => { const all = await found('Racikan pagi'); return all.length && all })
      await caption.fill('Racikan pagi tanpa gula')
      await button('Send for review').click()
      await form.waitFor({ state: 'detached' })
      const all = await found('Racikan pagi')
      check(all.length === 1 && all[0].board === 'review' && (await read(all[0].id)).caption === 'Racikan pagi tanpa gula', 'one post, with the words and the button of the last press', all.map((one) => [one.title, one.board]))
      putri.expect(/404 GET .*\/posts\//)
      await putri.goto(`/zero/review/${first.id}`)
      await putri.getByText('The next try took its place.').waitFor()
      await picture(putri, '1-gave-way')
      await fits(putri, 'the page of the first try')
      await putri.getByRole('button', { name: 'Open it' }).click()
      await putri.waitForURL(`**/zero/review/${all[0].id}`)
    },

    async 'somebody was quicker'() {
      await start('Racikan sore tnapa gula')
      const lost = await lose(POSTS, 'POST')
      await button('Send for review').click()
      await lost()
      const [first] = await until('the post is there, and nobody said so', async () => { const all = await found('Racikan sore'); return all.length && all })
      const { version, revision } = await read(first.id)
      const said = await dimas.api(`/api/b/zero/posts/${first.id}/approve`, 'POST', { version, revision })
      check(said.status === 200, 'Dimas approves it', said.body)
      await caption.fill('Racikan sore tanpa gula')
      putri.expect(/409 POST .*\/posts/)
      await button('Send for review').click()
      await form.getByText(AFTER_ALL).waitFor()
      check((await found('Racikan sore')).length === 1 && (await caption.inputValue()) === 'Racikan sore tanpa gula', 'nothing is made, and her words are still here')
      await picture(putri, '2-arrived')
      await fits(putri, 'the form with the first version')
      await button('Open it').click()
      await putri.waitForURL(`**/zero/review/${first.id}`)
      await form.waitFor({ state: 'detached' })
      // What she wrote waits for her, and pressing again is a post on purpose.
      await open()
      await button('Continue').click()
      check((await caption.inputValue()) === 'Racikan sore tanpa gula', 'her words came back')
      await button('Send for review').click()
      await form.waitFor({ state: 'detached' })
      check((await found('Racikan sore')).length === 2, 'now there are two')
    },

    async 'the same draft in two windows'() {
      const two = at(other)
      await start('Racikan siang tanpa gula')
      await until('it is kept', () => putri.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('zfm-unsent') && localStorage[key].includes('Racikan siang'))))
      await two.open()
      await two.button('Continue').click()
      await button(SAVE).click()
      await form.waitFor({ state: 'detached' })
      await two.caption.fill('Racikan siang tanpa gula, dingin')
      await two.button(SAVE).click()
      await two.form.getByText(AFTER_ALL).waitFor()
      const all = await found('Racikan siang')
      check(all.length === 1 && all[0].title === 'Racikan siang tanpa gula', 'what the first window sent stays, and there is no second one', all.map((one) => one.title))
      await two.button(SAVE).click()
      await two.form.waitFor({ state: 'detached' })
      check((await found('Racikan siang')).length === 2, 'on purpose there are two')
    },

    async 'her own words are no news'() {
      const { ids } = (await putri.api('/api/b/zero/posts', 'POST', { posts: [{ accountId: (await putri.api('/api/b/zero/accounts')).body.find((one) => one.platform === 'facebook').id, caption: 'Sirup malam' }] })).body
      const change = putri.getByRole('dialog', { name: 'Change post', exact: true })
      const text = change.getByLabel('Caption')
      const save = change.getByRole('button', { name: 'Save', exact: true })
      const news = change.getByText(/changed this post while you were writing|This post changed in the meantime/)
      const edit = async () => {
        await putri.goto(`/zero/review/${ids[0]}`)
        await putri.getByRole('button', { name: /^Edit/ }).first().click()
        await change.waitFor()
        // “Save” can lie where “Edit” was, and a second press there within half a second does not count.
        await putri.waitForTimeout(500)
      }
      putri.expect(/409 PATCH .*\/posts/)
      await edit()
      await text.fill('Sirup malam tnapa gula')
      let lost = await lose(`**/api/b/zero/posts/${ids[0]}`, 'PATCH')
      await save.click()
      await lost()
      await text.fill('Sirup malam tanpa gula')
      const seen = { news: false }
      const looking = setInterval(() => void news.count().then((n) => { seen.news ||= n > 0 }, () => {}), 60)
      await save.click()
      await change.waitFor({ state: 'detached' }).finally(() => clearInterval(looking))
      check(!seen.news && (await read(ids[0])).caption === 'Sirup malam tanpa gula', 'one press saves the corrected words, and nobody is blamed', seen)

      // She only waits. The form hears that everything arrived, and says so.
      await edit()
      await text.fill('Sirup malam tanpa gula, dingin')
      lost = await lose(`**/api/b/zero/posts/${ids[0]}`, 'PATCH')
      await save.click()
      await lost()
      await putri.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await putri.getByText('Saved', { exact: true }).waitFor()
      check((await news.count()) === 0, 'no news about her own words', await news.allInnerTexts())
      await picture(putri, '3-own-words')
      await change.getByRole('button', { name: 'Close' }).click()
      await change.waitFor({ state: 'detached' })
      await edit()
      check((await change.getByText('You changed this post earlier and did not save it.').count()) === 0, 'nothing is left over')
    },

    async 'only what arrived is said'() {
      const account = (await putri.api('/api/b/zero/accounts')).body.find((one) => one.platform === 'facebook').id
      const { ids: [id] } = (await putri.api('/api/b/zero/posts', 'POST', { posts: [{ accountId: account, caption: 'Bir pletok' }] })).body
      const change = putri.getByRole('dialog', { name: 'Change post', exact: true })
      const press = (name) => change.getByRole('button', { name, exact: true }).click()
      const text = change.getByLabel('Caption')
      const news = change.getByText(/changed this post while you were writing|This post changed in the meantime/)
      const edit = async () => {
        await putri.goto(`/zero/review/${id}`)
        await putri.getByRole('button', { name: /^Edit/ }).first().click()
        await change.waitFor()
        // “Save” can lie where “Edit” was, and a second press there within half a second does not count.
        await putri.waitForTimeout(500)
      }
      const hear = () => putri.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      const POST = `**/api/b/zero/posts/${id}`

      // The words arrive, but the press on “Send for review” after it does not.
      await edit()
      await text.fill('Bir pletok tanpa gula')
      let lost = await lose(POST, 'PATCH')
      await press('Save')
      await lost()
      const nothing = (route) => (route.request().method() === 'PATCH' ? route.abort() : route.fallback())
      await putri.route(POST, nothing)
      await press('Send for review')
      await putri.getByText('No connection. Check your internet and try again.').first().waitFor()
      await putri.unroute(POST, nothing)
      await hear()
      await putri.waitForTimeout(900)
      check((await putri.getByText('Sent for review', { exact: true }).count()) === 0 && (await read(id)).status === 'draft', 'nobody reads that it was sent, because it was not')
      await picture(putri, '4-not-sent')
      await press('Send for review')
      await change.waitFor({ state: 'detached' })
      check((await read(id)).status === 'review', 'and the next press sends it')

      // Her own first save is no news either after the page was loaded again.
      await edit()
      await text.fill('Bir pletok tnapa gula, hangat')
      lost = await lose(POST, 'PATCH')
      await press('Save changes')
      await lost()
      await text.fill('Bir pletok tanpa gula, hangat')
      await until('it is kept', () => putri.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('zfm-unsent') && localStorage[key].includes('tanpa gula, hangat'))))
      await edit()
      await press('Continue')
      check((await text.inputValue()) === 'Bir pletok tanpa gula, hangat' && (await news.count()) === 0, 'her words are back, and nobody changed anything', await news.allInnerTexts())
      await press('Save changes')
      await change.waitFor({ state: 'detached' })

      // Somebody approved it, so she can only suggest a time. Its reason stands with the suggestion.
      const { version, revision } = await read(id)
      check((await dimas.api(`/api/b/zero/posts/${id}/move`, 'POST', { version, scheduledAt: Date.now() + 3 * 86_400_000 })).status === 200, 'Dimas gives it a date')
      const now = await read(id)
      check((await dimas.api(`/api/b/zero/posts/${id}/approve`, 'POST', { version: now.version, revision })).status === 200, 'and approves it')
      await edit()
      await change.getByLabel('Time in Jakarta', { exact: true }).fill('14:45')
      await change.getByRole('textbox', { name: 'Why this time?' }).fill('Setelah rapat, lebih ramai')
      lost = await lose(`${POST}/propose`, 'POST')
      await press('Suggest this time')
      await lost()
      await hear()
      await putri.getByText('New time suggested', { exact: true }).waitFor()
      await change.getByRole('button', { name: 'Close' }).click()
      await change.waitFor({ state: 'detached' })
      check((await read(id)).events.filter((one) => one.kind === 'proposed').length === 1, 'it was suggested once')
    },

    async 'a note for a post that gives way'() {
      await start('Wedang jahe tnapa gula')
      const lost = await lose(POSTS, 'POST')
      await button('Send for review').click()
      await lost()
      const [first] = await until('the post is there, and nobody said so', async () => { const all = await found('Wedang jahe'); return all.length && all })
      const words = 'Fotonya terlalu gelap, tolong yang siang.'
      const send = dimas.locator('.rv-bar, main').getByRole('button', { name: 'Send back' }).first()
      const note = dimas.locator('.rv-note, [role=dialog]').getByRole('textbox')
      await dimas.goto(`/zero/review/${first.id}`)
      await send.click()
      await note.fill(words)
      await caption.fill('Wedang jahe tanpa gula')
      await button('Send for review').click()
      await form.waitFor({ state: 'detached' })
      dimas.expect(/404 GET .*\/posts\//)
      await dimas.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await dimas.getByText('What you wrote here goes along.').waitFor()
      await picture(dimas, '5-note')
      await fits(dimas, 'the page of a post that gave way')
      await dimas.waitForTimeout(500)
      await dimas.getByRole('button', { name: 'Open it' }).click()
      const [other] = await found('Wedang jahe')
      await dimas.waitForURL(`**/zero/review/${other.id}`)
      await dimas.getByText('Wedang jahe tanpa gula').locator('visible=true').first().waitFor()
      await dimas.waitForTimeout(500)
      await send.click()
      check((await note.inputValue()) === words, 'his note is there again', await note.inputValue())
    },

    async 'the same network twice'() {
      const accounts = (await putri.api('/api/b/zero/accounts')).body
      const [face, ...insta] = [accounts.find((one) => one.platform === 'facebook'), ...accounts.filter((one) => one.platform === 'instagram')]
      const { ids } = (await putri.api('/api/b/zero/posts', 'POST', { posts: [face, ...insta].map((one) => ({ accountId: one.id, caption: 'Tiga akun' })) })).body
      await putri.goto(`/zero/review/${ids[0]}`)
      await putri.getByRole('button', { name: /^Edit/ }).first().click()
      const chips = putri.locator('.cmp-siblings .chip')
      await chips.first().waitFor()
      const names = await chips.allInnerTexts()
      check(insta.every((one) => names.some((name) => name.includes(one.handle))) && new Set(names).size === names.length, 'the chips say which account it is', names)
      await chips.first().scrollIntoViewIfNeeded()
      await picture(putri, '4-chips')
      await fits(putri, 'the form with three accounts')

      // Each of them has its usual time, and it says whose time it is.
      await putri.goto(`/zero/calendar?new=${addDays(dayOf(Date.now()), 9)}`)
      await form.waitFor()
      for (const { handle } of insta) {
        const chip = form.locator('.cmp-main .chip', { hasText: handle }).first()
        if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click()
      }
      await button('Each at its usual time').click()
      const clocks = await form.locator('.cmp-clocks > span').allInnerTexts()
      check(insta.every(({ handle }) => clocks.filter((one) => one.includes(handle)).length === 1), 'the times say which account it is', clocks)
      await form.locator('.cmp-clocks').scrollIntoViewIfNeeded()
      await picture(putri, '5-times')
      await fits(putri, 'the times of three accounts')
    },

    async 'a file falls on a day while an older draft waits'() {
      // Only a computer has files that somebody can drop.
      if (phone) return
      const [first, second] = ['zero-coffee', 'zero-fruit'].map((name) => {
        const path = join(demo.home, `${name}-hari.jpg`)
        // The library knows every photo by its content, so these are other ones.
        writeFileSync(path, Buffer.concat([readFileSync(join(root, 'dev/media', `${name}.jpg`)), Buffer.from('day')]))
        return path
      })
      const [old, day] = [addDays(dayOf(Date.now()), 9), addDays(dayOf(Date.now()), 12)]
      const when = async () => (await form.getByLabel('When').first().innerText()).trim()
      const cell = (day) => putri.locator(`.pl-day[data-day="${day}"]`)
      const keptDraft = async () => {
        await putri.goto(`/zero/calendar?new=${old}`)
        await form.waitFor()
        await face()
        await caption.fill('Draf lama yang belum selesai')
        await button('Close').click()
        await putri.getByRole('button', { name: 'Keep and close' }).click()
        await form.waitFor({ state: 'detached' })
      }
      // The line is slow, so there is time to press while the file is on its way.
      await putri.route('**/uploads/**', async (route) => (await new Promise((done) => setTimeout(done, 700)), route.fallback()))
      await keptDraft()
      await cell(day).scrollIntoViewIfNeeded()
      await drop(putri, cell(day), [first])
      await form.getByText('You did not finish this one').waitFor()
      await picture(putri, '5-waits')
      await button('Continue').click()
      check((await caption.inputValue()) === 'Draf lama yang belum selesai' && (await when()) === dayLabel(old, 'en', dayOf(Date.now()), true), 'the draft is as it was', await when())
      await putri.getByText('“zero-coffee-hari” is in the library').waitFor()
      check((await form.locator('.cmp-tile').count()) === 0, 'the file did not go into it')
      await picture(putri, '6-in-the-library')
      check((await putri.api('/api/b/zero/assets?q=zero-coffee-hari')).body.items.length === 1, 'it is in the library')
      await button('Close').click()
      await putri.getByRole('button', { name: 'Keep and close' }).click()

      // She closes the form without an answer. The file is not lost.
      const third = join(demo.home, 'zero-tea-hari.jpg')
      writeFileSync(third, Buffer.concat([readFileSync(join(root, 'dev/media/zero-coffee.jpg')), Buffer.from('third')]))
      await drop(putri, cell(day), [third])
      await form.getByText('You did not finish this one').waitFor()
      await button('Close').click()
      await form.waitFor({ state: 'detached' })
      await putri.getByText('“zero-tea-hari” is in the library').waitFor()

      // The older draft goes, and the file goes into the new post on its day, although that message lies right over the day.
      const { x, y, width, height } = await cell(day).boundingBox()
      const over = await putri.addStyleTag({ content: `.toasts { top: ${y + height / 2 - 20}px !important; bottom: auto !important; left: ${x + width / 2}px !important; }` })
      check(await putri.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.toasts'), [x + width / 2, y + height / 2]), 'the message lies over the day')
      await drop(putri, cell(day), [second])
      await over.evaluate((style) => style.remove())
      await form.getByText('You did not finish this one').waitFor()
      await button('Delete').click()
      await until('the file is in the new post', async () => (await form.locator('.cmp-tile img').count()) === 1)
      check((await when()) === dayLabel(day, 'en', dayOf(Date.now()), true) && !(await caption.inputValue()), 'the new post has its day', await when())
      await putri.unroute('**/uploads/**')
    },
  }
  for (const [what, part] of Object.entries(parts)) await part().catch((error) => { throw new Error(`${what}: ${error.message}`) })
}
