import { join } from 'node:path'
import { PASSWORD, check, drop, fits, root, until } from './kit.mjs'

/**
 * Nothing that somebody writes on a page gets lost: when a text is too long, when somebody else decides or writes at the same time, when
 * the line drops, and whichever way they leave. Every scene begins with a page of its own.
 */
export const name = 'writing a page: too long, offline, two people at once'

const FILM = join(root, 'dev/media/zero-reel.mp4')

export const scenes = {
  /** One text over its limit keeps nothing else from being saved. It only cannot go out, and she reads why in words from her screen. */
  async 'too long'({ putri, page, phone, picture, as }) {
    const id = await page('Terlalu panjang')
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Opening')
    await putri.getByRole('textbox', { name: /^Text/ }).first().click()
    await putri.keyboard.insertText('a'.repeat(677))
    await putri.getByText('177 characters too many. 500 fit.', { exact: true }).first().waitFor()
    const count = await putri.getByText('677 / 500').first().evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el.closest('.pg-form')).getPropertyValue('--so-red')])
    const red = await putri.evaluate((value) => { const one = document.createElement('i'); one.style.color = value; document.body.append(one); const { color } = getComputedStyle(one); one.remove(); return color }, count[1])
    check(count[0] === red, 'the count is red', [count[0], red])
    await fits(putri, 'a text that is too long')
    await picture(putri, '1-too-long')
    await putri.write('Name and description')
    await putri.getByLabel('Short description').fill('Kopi susu tanpa gula untuk pagi yang sibuk.')
    await putri.has(id, 'the other words are saved', ({ doc }) => doc.summary.startsWith('Kopi susu') && doc.blocks[0].text.length === 677)
    await putri.done()
    await putri.getByRole('button', { name: /^Checks/ }).click()
    await putri.getByText('Opening, Text: 177 characters too many. 500 fit.').waitFor()
    await picture(putri, '2-check')
    await putri.getByRole('button', { name: 'Submit for review' }).click()
    await putri.getByText('Something is missing first.').waitFor()
    check((await putri.read(id)).status === 'draft', 'it does not go out like this')

    // She comes back to it later, and her Indonesian colleague reads the same in her own language.
    await putri.getByRole('button', { name: 'To all pages' }).click()
    await putri.waitForURL(/\/zero\/pages/)
    const adi = await as('putri', { lang: 'id' })
    await adi.goto(`/zero/editor/${id}`)
    await adi.getByRole('button', { name: /^Pemeriksaan/ }).click()
    await adi.getByText('Pembuka, Teks: kelebihan 177 karakter. Maksimal 500.').click()
    const text = adi.getByRole('textbox', { name: /^Teks/ }).first()
    check((await text.innerText()).length === 677, 'the long text is still there')
    await adi.getByText('Kelebihan 177 karakter. Maksimal 500.', { exact: true }).waitFor()
    await text.fill('Cukup dua kalimat.')
    await putri.has(id, 'the shorter text is saved', ({ doc, issues }) => doc.blocks[0].text === 'Cukup dua kalimat.' && !issues.some((one) => one.long))
  },

  /** An approver decides while she types. No word of hers waits for that, and nobody is blamed who changed no word. */
  async 'sent back'({ putri, dimas, page, picture }) {
    const id = await page('Dikembalikan', { submit: true })
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Name and description')
    const about = putri.getByLabel('Short description')
    await about.fill('Kalimat satu.')
    await putri.has(id, 'her first words', ({ doc }) => doc.summary === 'Kalimat satu.')
    putri.expect(/^409 PATCH/)
    await dimas.decide(id, 'send-back', { note: 'Tulis juga harganya.' })
    await about.press('End')
    await about.pressSequentially(' Kalimat dua. Kalimat tiga.', { delay: 20 })
    await putri.has(id, 'all her words', ({ doc }) => doc.summary === 'Kalimat satu. Kalimat dua. Kalimat tiga.')
    await putri.getByText('Dimas Arifin sent this page back.').or(putri.getByText(/sent this page back\./)).first().waitFor()
    check(!(await putri.getByRole('button', { name: 'Keep mine' }).count()), 'nobody asks whose version stays')
    await picture(putri, '3-sent-back')
    await putri.done()
    await putri.getByText('Tulis juga harganya.').filter({ visible: true }).first().waitFor()
    check((await putri.read(id)).status === 'sent_back', 'it is still sent back')
  },

  /** After an approval the first letter asks, whoever wrote it when. */
  async approved({ putri, dimas, page, picture }) {
    const id = await page('Disetujui', { submit: true })
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Name and description')
    const about = putri.getByLabel('Short description')
    await about.click()
    putri.expect(/^409 PATCH/)
    await dimas.decide(id, 'approve')
    await about.fill('Kalimat baru.')
    const ask = putri.getByText('Change an approved page?')
    await ask.waitFor()
    await fits(putri, 'the question about the approval')
    await picture(putri, '4-approved')
    check((await putri.read(id)).status === 'approved', 'the approval is still there')
    await putri.getByRole('button', { name: 'Leave it as it is' }).click()
    await ask.waitFor({ state: 'detached' })
    await putri.getByText('The page stays as it was approved.').waitFor()
    // One press brings her words and the question back.
    await putri.getByRole('button', { name: 'Undo', exact: true }).last().click()
    await ask.waitFor()
    await putri.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await putri.has(id, 'her new words, and the approval is gone', ({ doc, status }) => doc.summary === 'Kalimat baru.' && status === 'draft')
  },

  /** Her own choice of a campaign and a new preview link on a bad line. Nobody else was there. */
  async 'lost answers'({ putri, dimas, page, phone }) {
    const id = await page('Jaringan buruk')
    await putri.goto(`/zero/editor/${id}`)
    await putri.settings()
    putri.expect(/^409 PATCH/)
    const { campaigns } = (await putri.api('/api/b/zero/pages/choices')).body
    const google = putri.getByLabel('Description for Google')
    const write = async (words) => {
      await google.fill(words)
      await putri.has(id, words, ({ doc }) => doc.seo.description === words, 14_000)
      check(!(await putri.getByRole('button', { name: 'Keep mine' }).count()), 'nobody asks whose version stays')
    }
    await putri.lose(`**/api/b/zero/pages/${id}`, 'PATCH')
    await putri.getByLabel('Campaign').selectOption(campaigns[0].id)
    await putri.getByText('No connection. Check your internet and try again.').first().waitFor()
    await write('Satu sachet satu menit.')
    check((await putri.read(id)).campaignId === campaigns[0].id, 'the campaign is chosen')
    // The new link arrives, but its answer takes longer than she needs for the next words.
    await putri.lose(`**/api/b/zero/pages/${id}/preview`, 'POST', 3000)
    const link = (await putri.read(id)).previewUrl
    await putri.getByRole('button', { name: 'New link' }).click()
    await write('Satu sachet satu menit, cukup untuk segelas besar.')
    check((await putri.read(id)).previewUrl !== link, 'the preview has a new link')
    // It was submitted, and nobody told her. She writes more into the note and presses again.
    if (phone) await putri.keyboard.press('Escape')
    putri.expect(/^409 POST/)
    await putri.lose(`**/api/b/zero/pages/${id}/submit`, 'POST')
    const submit = async (note) => {
      await putri.waitForTimeout(500)
      await putri.getByRole('button', { name: 'Submit for review' }).click()
      const dialog = putri.getByRole('dialog', { name: 'Submit for review' })
      await dialog.getByRole('textbox').fill(note)
      await dialog.getByRole('button', { name: 'Submit', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
    }
    await submit('Tolong lihat harganya.')
    await submit('Tolong lihat harganya, dan fotonya.')
    await putri.getByText('Submitted for review.').waitFor()
    const now = await putri.has(id, 'the newer note', ({ reply }) => reply?.text.endsWith('dan fotonya.'))
    check(now.status === 'review' && now.events.filter(({ kind }) => kind === 'submitted').length === 1, 'and it was submitted once', now.events)
    // The same happens to the reviewer.
    dimas.expect(/^409 POST/)
    await dimas.goto(`/zero/editor/${id}`)
    await dimas.lose(`**/api/b/zero/pages/${id}/send-back`, 'POST')
    const back = async (note) => {
      await dimas.waitForTimeout(500)
      await dimas.getByRole('button', { name: 'Send back', exact: true }).last().click()
      const dialog = dimas.getByRole('dialog', { name: 'Send back' })
      await dialog.getByRole('textbox').fill(note)
      await dialog.getByRole('button', { name: 'Send back' }).click()
      return dialog
    }
    const dialog = await back('Harga belum ada.')
    await dimas.getByText('No connection. Check your internet and try again.').waitFor()
    if (await dialog.count()) await dialog.getByRole('button', { name: 'Close' }).click()
    await (await back('Harga belum ada, dan fotonya gelap.')).waitFor({ state: 'detached' })
    await dimas.getByText('Sent back.').waitFor()
    await putri.has(id, 'what should change, in his newer words', ({ status, note }) => status === 'sent_back' && note.text.endsWith('fotonya gelap.'))
  },

  /** In a lift. She goes on writing, leaves over the arrow and over the browser's Back, and finds every word again. */
  async offline({ putri, page, phone, picture }) {
    const id = await page('Di dalam lift')
    const line = (on) => putri.context().setOffline(!on)
    const open = async () => {
      await putri.getByText('Di dalam lift').first().click()
      await putri.waitForURL(new RegExp(id))
      await putri.write('Name and description')
    }
    const about = putri.getByLabel('Short description')
    await putri.goto('/zero/pages')
    await open()
    await about.fill('Kalimat pertama.')
    await putri.has(id, 'her first words', ({ doc }) => doc.summary === 'Kalimat pertama.')
    await line(false)
    await about.fill('Kalimat pertama. Kalimat kedua, ditulis di lift.')
    // The form that is open says it too. On a phone nothing else can be seen.
    await putri.locator(phone ? '.pg-sheet' : '.pg-side').getByText('There is no connection. They are saved as soon as it is back.').waitFor({ timeout: 12_000 })
    await fits(putri, 'the form without a connection')
    await picture(putri, '5-offline')
    await putri.done()
    // On a phone it lies where “Done” just was. Pressed within the same moment, it would be the second half of a double press.
    await putri.waitForTimeout(500)
    await putri.getByRole('button', { name: 'Submit for review' }).click()
    await putri.locator('.toasts').getByText('Your last words are not saved yet.').waitFor()
    check(!(await putri.getByRole('dialog', { name: 'Submit for review' }).count()), 'nothing goes to a reviewer without her last words')
    await putri.getByRole('button', { name: 'To all pages' }).click()
    await putri.waitForURL(/\/zero\/pages/)
    await putri.getByText('They wait on this device until you open “Di dalam lift” again.').waitFor()
    await putri.getByText('Not saved').first().waitFor()
    await picture(putri, '6-left')
    await line(true)
    await open()
    await putri.getByText('Your last words from this device are saved now.').waitFor()
    check((await about.inputValue()).endsWith('ditulis di lift.'), 'her words are back', await about.inputValue())
    await putri.has(id, 'and saved', ({ doc }) => doc.summary.endsWith('ditulis di lift.'))
    await line(false)
    await about.fill('Kalimat ketiga.')
    await putri.goBack()
    await putri.waitForURL(/\/zero\/pages/)
    await line(true)
    await open()
    await putri.has(id, 'the words before the browser went back', ({ doc }) => doc.summary === 'Kalimat ketiga.')
  },

  /** She came over a link from a chat, so nothing else of the dashboard was open before. Without a connection she still gets out of the page. */
  async 'over a link'({ putri, page, phone, picture }) {
    const id = await page('Dari obrolan')
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Name and description')
    await putri.waitForLoadState('networkidle')
    await putri.context().setOffline(true)
    await putri.getByLabel('Short description').fill('Kalimat dari kereta.')
    await putri.leave()
    await putri.getByRole('button', { name: 'New page' }).first().waitFor()
    await putri.getByText('No connection. Check your internet and try again.').waitFor()
    // Campaigns were never open on this device.
    putri.expect(/dynamically imported module/)
    await putri.getByRole('link', { name: 'Campaigns' }).filter({ visible: true }).first().click()
    await putri.getByText('This page opens by itself as soon as the connection is back.').waitFor()
    await fits(putri, 'a page that could not come')
    await picture(putri, '11-no-connection')
    await putri.goBack()
    await putri.getByRole('button', { name: 'New page' }).first().waitFor()
    await putri.context().setOffline(false)
    await putri.getByText('Dari obrolan').first().waitFor()
    await putri.getByText('Not saved').first().waitFor()
    await putri.context().setOffline(true)
    await putri.getByRole('link', { name: 'Campaigns' }).filter({ visible: true }).first().click()
    await putri.getByText('This page opens by itself as soon as the connection is back.').waitFor()
    await putri.context().setOffline(false)
    await putri.getByRole('button', { name: 'New campaign' }).first().waitFor()
    await putri.goto(`/zero/editor/${id}`)
    await putri.has(id, 'her words from the train', ({ doc }) => doc.summary === 'Kalimat dari kereta.')
  },

  /** On a bad line a save needs longer than she does. What is still on its way never lands on top of what she wrote since then. */
  async 'a late save'({ putri, page }) {
    const id = await page('Jaringan jelek')
    const address = `**/api/b/zero/pages/${id}`
    const open = async () => {
      await putri.getByText('Jaringan jelek').first().click()
      await putri.waitForURL(new RegExp(id))
      await putri.write('Name and description')
    }
    const about = putri.getByLabel('Short description')
    const quiet = async () => check(!(await putri.getByRole('button', { name: 'Keep mine' }).count()) && !(await putri.getByText(/saved a new version/).count()), 'nobody asks her about her own words')
    putri.expect(/^409 PATCH/)
    await putri.goto('/zero/pages')
    await open()
    await putri.context().setOffline(true)
    await about.fill('Harga promo 99 ribu.')
    await until('she sees that it is not saved', async () => /No connection|Not saved/.test(await putri.locator('.pg-saved').first().innerText()))
    const late = await putri.hold(address, 'PATCH', 5000)
    await putri.context().setOffline(false)
    await putri.leave()
    await open()
    await putri.has(id, 'her words, saved from the page that she opened again', ({ doc }) => doc.summary === 'Harga promo 99 ribu.', 4000)
    await about.fill('Ringkasan.')
    await putri.has(id, 'she took the sentence back', ({ doc }) => doc.summary === 'Ringkasan.')
    check((await late.answer) === 409, 'the first try arrives, and it is too late')
    await putri.waitForTimeout(900)
    const now = await putri.read(id)
    check(now.doc.summary === 'Ringkasan.' && (await about.inputValue()) === 'Ringkasan.', 'the sentence stays away', now.doc.summary)
    await quiet()

    // This time there are more words behind the one that is on its way, and it arrives after she is back.
    const slow = await putri.hold(address, 'PATCH', 6500)
    await about.fill('Satu.')
    await slow.sent
    await about.fill('Satu. Dua.')
    const next = await putri.hold(address, 'PATCH', 3000)
    await putri.leave()
    await open()
    check((await about.inputValue()) === 'Satu. Dua.', 'all her words are there', await about.inputValue())
    check((await slow.answer) === 200 && (await next.answer) === 409, 'the first half arrives now, and just before the rest')
    await putri.has(id, 'and the rest', ({ doc }) => doc.summary === 'Satu. Dua.')
    await until('the page says so', async () => (await putri.locator('.pg-saved').first().innerText()) === 'Saved')
    await quiet()
  },

  /** She is signed out in another tab. After signing in again she goes on where she was. */
  async 'signed out'({ putri, page }) {
    const id = await page('Keluar sendiri')
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Name and description')
    await putri.api('/api/sign-out', 'POST')
    putri.expect(/^401 /)
    await putri.getByLabel('Short description').fill('Ditulis setelah keluar.')
    await putri.locator('#login').waitFor()
    await putri.getByText('Your last words are not saved yet.').waitFor()
    await putri.locator('#login').fill('putri')
    await putri.locator('#password').fill(PASSWORD)
    await putri.locator('#password').press('Enter')
    await putri.has(id, 'the words from before', ({ doc }) => doc.summary === 'Ditulis setelah keluar.')
  },

  /** Undo takes back what she wrote, and never what somebody else wrote. The notice goes on naming who that was. */
  async 'somebody else'({ putri, sari, page, phone, picture }) {
    const id = await page('Berdua')
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Name and description')
    const about = putri.getByLabel('Short description')
    await about.fill('Kalimat Putri.')
    await putri.has(id, 'her words', ({ doc }) => doc.summary === 'Kalimat Putri.')
    await putri.waitForTimeout(1600)
    const old = await sari.read(id)
    const next = await sari.save(id, { blocks: old.doc.blocks.map((block) => (block.type === 'hero' ? { ...block, text: 'Pembuka dari Sari.' } : block)) })
    check(next.revision > old.revision, 'Sari has a version of her own')
    await putri.evaluate(() => window.dispatchEvent(new Event('focus')))
    const news = putri.getByText(/saved a new version/).first()
    await news.waitFor()
    const name = (await news.innerText()).replace(/ saved.*/s, '')
    await about.press('Control+z')
    await putri.waitForTimeout(1500)
    const now = await putri.read(id)
    check(now.doc.blocks.find((one) => one.type === 'hero').text === 'Pembuka dari Sari.' && now.doc.summary === 'Kalimat Putri.', 'Undo leaves the words of Sari alone', now.doc.summary)
    await about.fill('Kalimat Putri. Dan satu lagi.')
    await putri.has(id, 'her next words on top of it', ({ doc }) => doc.summary.endsWith('satu lagi.'))
    await putri.getByText('Saved', { exact: true }).first().waitFor()
    check((await news.innerText()).startsWith(name) && /Sari/.test(name), 'the notice still names Sari', await news.innerText())
    await picture(putri, '7-unread')
    // Her own words are not in what somebody else changed, also when Sari saved once more on top of them.
    await sari.save(id, { title: 'Berdua, judul Sari' })
    await putri.evaluate(() => window.dispatchEvent(new Event('focus')))
    await putri.getByRole('button', { name: 'See what changed' }).first().click()
    const changes = putri.getByRole('dialog', { name: 'What changed just now' })
    await changes.getByText('Pembuka dari Sari.').waitFor()
    await changes.getByText(', judul Sari').waitFor()
    check(!(await changes.getByText('satu lagi').count()), 'only the words of Sari are in there')
    await changes.getByRole('button', { name: 'I have seen it' }).click()
    await news.waitFor({ state: 'detached' })
  },

  /** Both wrote. Only she can say which words stay, also after she left and came back, and neither version is lost. */
  async clash({ putri, sari, page, phone, picture }) {
    const id = await page('Bersamaan')
    await putri.goto('/zero/pages')
    const open = async () => {
      await putri.getByText('Bersamaan').first().click()
      await putri.waitForURL(new RegExp(id))
      await putri.write('Name and description')
    }
    const about = putri.getByLabel('Short description')
    const ask = putri.getByText(/changed this page while you were writing\./)
    putri.expect(/^409 PATCH/)
    await open()
    await sari.save(id, { summary: 'Ringkasan Sari.' })
    await about.fill('Ringkasan Putri.')
    await ask.waitFor()
    check(/Sari/.test(await ask.innerText()), 'it says who it was', await ask.innerText())
    await fits(putri, 'the question whose version stays')
    await picture(putri, '8-clash')
    await putri.done()
    await putri.getByRole('button', { name: 'To all pages' }).click()
    await putri.waitForURL(/\/zero\/pages/)
    await open()
    await ask.waitFor()
    check((await about.inputValue()) === 'Ringkasan Putri.', 'her words are still there', await about.inputValue())
    check((await putri.read(id)).doc.summary === 'Ringkasan Sari.', 'nobody wrote over the other yet')
    await putri.getByRole('button', { name: 'Load the other version' }).first().click()
    await until('the words of Sari are on the screen', async () => (await about.inputValue()) === 'Ringkasan Sari.')
    // She goes out and in again before she thinks better of it.
    await putri.leave()
    await open()
    await putri.locator('.toasts').getByRole('button', { name: 'Undo' }).click()
    await ask.waitFor()
    check((await about.inputValue()) === 'Ringkasan Putri.', 'Undo brings her words into the page that is open now', await about.inputValue())
    await putri.getByRole('button', { name: 'Keep mine' }).first().click()
    const now = await putri.has(id, 'her version', ({ doc }) => doc.summary === 'Ringkasan Putri.')
    const kept = await putri.api(`/api/b/zero/pages/${id}/revisions/${now.revision - 1}`)
    check(kept.body.doc.summary === 'Ringkasan Sari.', 'the version of Sari is in the history', kept.body)
    check(!(await ask.count()) && !(await putri.getByText(/saved a new version/).count()), 'nothing is left to ask')
  },

  /** The page is deleted while she writes. Her words bring it back. */
  async deleted({ putri, sari, page, picture }) {
    const id = await page('Terhapus')
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Name and description')
    putri.expect(/^404 /)
    await sari.api(`/api/b/zero/pages/${id}?version=${(await sari.read(id)).version}`, 'DELETE')
    await putri.getByLabel('Short description').fill('Ditulis setelah dihapus.')
    await putri.getByText('This page is not here any more.').first().waitFor()
    await picture(putri, '9-deleted')
    // Sari thinks better of it as well, and is faster.
    await sari.api(`/api/b/zero/pages/${id}/restore`, 'POST')
    await putri.getByRole('button', { name: 'Bring back' }).first().click()
    await putri.has(id, 'the page is back with her words', ({ doc }) => doc?.summary === 'Ditulis setelah dihapus.')
    await until('nothing more is to be said', async () => !(await putri.getByRole('button', { name: 'Bring back' }).count()))

    // It is deleted once more while her words wait. The page is not in the list any more, and a line above it leads to them.
    await putri.context().setOffline(true)
    await putri.getByLabel('Short description').fill('Kalimat dari ponsel.')
    await putri.leave()
    await sari.api(`/api/b/zero/pages/${id}?version=${(await sari.read(id)).version}`, 'DELETE')
    await putri.context().setOffline(false)
    await putri.goto('/zero/pages')
    const line = putri.locator('.alert').getByText('They wait on this device until you open “Terhapus” again.')
    await line.waitFor()
    await fits(putri, 'words of a page that is gone')
    await picture(putri, '12-gone-with-words')
    await putri.locator('.alert').getByRole('link', { name: 'Open' }).or(putri.locator('.alert').getByRole('button', { name: 'Open' })).click()
    await putri.getByText('What you wrote here is not saved yet. It waits on this device.').waitFor()
    await putri.getByRole('button', { name: 'Throw away' }).click()
    await putri.waitForTimeout(500)
    await putri.getByRole('button', { name: 'Throw your words away?' }).click()
    await putri.waitForURL(/\/zero\/pages/)
    await putri.getByRole('button', { name: 'New page' }).first().waitFor()
    check(!(await line.count()), 'she decided against them')
  },

  /** A link and an address count as well, also when their form closes before anybody left the field, and without a connection. */
  async 'link and address'({ putri, page, phone, picture }) {
    const id = await page('Link dan alamat', { more: [{ type: 'quote', text: 'Enak sekali.', name: 'Rina' }, { type: 'video', youtube: '', title: 'Cara membuat' }] })
    const open = async () => {
      await putri.goto('/zero/pages')
      await putri.getByText('Link dan alamat').first().click()
      await putri.waitForURL(new RegExp(id))
    }
    await open()
    await putri.write('Video')
    await putri.getByLabel('YouTube link').fill('youtu.be/dQw4w9WgXcQ?si=k3')
    await putri.goBack()
    await putri.has(id, 'the video', ({ doc }) => doc.blocks.at(-1).youtube === 'dQw4w9WgXcQ')
    await open()
    // What is no link stays as she wrote it, and the checks name it.
    const source = putri.getByLabel('Where they said it')
    await putri.write('Quote')
    await source.fill('lihat Instagram Rina')
    await putri.done()
    await putri.has(id, 'her words in the field', ({ doc }) => doc.blocks.at(-2).url === 'lihat Instagram Rina')
    await putri.getByRole('button', { name: /^Checks/ }).click()
    await putri.getByText('This link does not look right. Start it with https://').first().waitFor()
    await picture(putri, '13-no-link')
    await putri.getByText('This link does not look right. Start it with https://').first().click()
    check((await source.inputValue()) === 'lihat Instagram Rina', 'and she finds it there again', await source.inputValue())
    await source.fill('instagram.com/p/C9xYz12ab')
    await putri.has(id, 'the link', ({ doc, issues }) => doc.blocks.at(-2).url === 'https://instagram.com/p/C9xYz12ab' && !issues.some(({ message }) => message.startsWith('This link')))
    await putri.done()
    await putri.settings()
    const address = putri.getByLabel('Address', { exact: true })
    await address.fill('alamat-baru')
    if (phone) await putri.keyboard.press('Escape')
    else await putri.getByRole('button', { name: 'Blocks', exact: true }).click()
    await putri.has(id, 'the address, though its form closed at once', ({ doc }) => doc.slug === 'alamat-baru')
    await putri.settings()
    await putri.context().setOffline(true)
    await address.fill('alamat-dari-lift')
    await putri.waitForTimeout(900)
    await putri.context().setOffline(false)
    await putri.has(id, 'the address from the lift', ({ doc }) => doc.slug === 'alamat-dari-lift')
  },

  /** She closes a tab too early. Then she writes in two tabs at once. */
  async tabs({ putri, page, phone }) {
    const id = await page('Dua tab')
    const context = putri.context()
    const open = async () => {
      const tab = await context.newPage()
      tab.on('dialog', (dialog) => (tab.asked = dialog.type(), dialog.accept()))
      await tab.goto(new URL(`/zero/editor/${id}`, putri.url()).href)
      if (phone) await tab.getByRole('button', { name: 'Blocks', exact: true }).click()
      await tab.locator('.pg-block-name').filter({ hasText: 'Name and description' }).first().click()
      tab.about = tab.getByLabel('Short description')
      return tab
    }
    const early = await open()
    await context.setOffline(true)
    await early.about.fill('Ditulis lalu tab ditutup.')
    await early.close({ runBeforeUnload: true })
    await until('the tab is closed', () => early.isClosed())
    check(early.asked === 'beforeunload', 'the browser asks before it closes a tab with unsaved words', early.asked)
    await context.setOffline(false)
    const [one, two] = [await open(), await open()]
    await putri.has(id, 'the words of the closed tab', ({ doc }) => doc.summary === 'Ditulis lalu tab ditutup.')
    await context.setOffline(true)
    await one.about.fill('Dari tab pertama.')
    await two.about.fill('Dari tab kedua.')
    await context.setOffline(false)
    const { doc } = await putri.has(id, 'the words of one tab', ({ doc }) => doc.summary.startsWith('Dari tab'))
    const other = doc.summary === 'Dari tab pertama.' ? two : one
    await other.getByText('You also changed this page somewhere else.').first().waitFor()
    await other.getByRole('button', { name: 'Keep mine' }).first().click()
    await putri.has(id, 'the words of the other tab, and the first ones in the history', (now) => now.doc.summary.startsWith('Dari tab') && now.doc.summary !== doc.summary && now.revision === 2)
    for (const tab of [one, two]) await tab.close()
  },

  /** A film among the pictures. It is named, and nothing lies on the button. */
  async film({ putri, page, phone, picture }) {
    const id = await page('Bukan gambar', { more: [{ type: 'gallery', images: [] }] })
    await putri.goto(`/zero/editor/${id}`)
    await putri.write('Gallery')
    await putri.locator('.pg-form').getByRole('button', { name: /^(Add|Choose) / }).first().click()
    const picker = putri.getByRole('dialog', { name: 'Choose pictures' })
    await picker.locator('.pg-grid > button').first().waitFor()
    if (phone) await picker.locator('input[type=file]').first().setInputFiles([FILM])
    else await drop(putri, picker.locator('.pg-grid'), [FILM])
    await picker.getByText('zero-reel.mp4').waitFor()
    await picker.getByText('Choose a picture here, not a video or a document.').waitFor()
    await picker.locator('.pg-grid > button').nth(1).click()
    const add = picker.getByRole('button', { name: 'Add', exact: true })
    const on = () => add.evaluate((el) => { const box = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) })
    check(await on(), 'the button is in sight, and nothing lies on it')
    await fits(putri, 'the pictures to choose from')
    await picture(putri, '10-film')
    await add.click()
    await picker.waitFor({ state: 'detached' })
    await putri.has(id, 'the picture in the page', ({ doc }) => doc.blocks.at(-1).images.length === 1)
  },
}

/** What the scenes need: the people, and a page that could go out. */
export async function stage({ as, phone, picture }) {
  const [putri, sari, dimas] = [await as('putri'), await as('sari'), await as('dimas')]
  for (const one of [putri, sari, dimas]) {
    // Nothing of the demo ever opens a real website.
    await one.context().route(({ hostname }) => !['localhost', '127.0.0.1'].includes(hostname), (route) => route.abort())
    one.read = async (id) => (await one.api(`/api/b/zero/pages/${id}`)).body
    one.has = async (id, what, ask, timeout = 9000) => {
      let last
      // The other people look, so that it also works while her own line is down.
      return until(`the server has: ${what}`, async () => ask((last = await sari.read(id))) && last, { timeout })
    }
    one.save = async (id, change) => {
      const done = await one.api(`/api/b/zero/pages/${id}`, 'PATCH', { version: (await one.read(id)).version, ...change })
      check(done.status === 200, 'somebody else saves', done)
      return done.body
    }
    one.decide = async (id, what, more = {}) => {
      const { version, revision } = await one.read(id)
      const done = await one.api(`/api/b/zero/pages/${id}/${what}`, 'POST', { version, ...(what === 'approve' ? { revision } : {}), ...more })
      check(done.status === 200, `somebody presses ${what}`, done)
    }
    /** The dashboard does the work, and its answer gets lost on the way back, once. With `late` it only takes that long. */
    one.lose = async (address, method, late = 0) => {
      let gone = false
      await one.route(address, async (route) => {
        if (route.request().method() !== method || gone) return route.fallback()
        gone = true
        const response = await route.fetch()
        if (!late) return route.abort()
        await new Promise((done) => setTimeout(done, late))
        await route.fulfill({ response })
      })
    }
  }
  /** Opens a block, where a phone shows it in a sheet of its own. */
  putri.write = async (block) => {
    await putri.done()
    if (phone) await putri.getByRole('button', { name: 'Blocks', exact: true }).click()
    await putri.locator('.pg-block-name').filter({ hasText: block }).first().click()
  }
  putri.done = async () => {
    const done = putri.locator('.pg-sheet').getByRole('button', { name: 'Done', exact: true })
    if (phone && (await done.count())) (await done.click(), await done.waitFor({ state: 'detached' }))
  }
  putri.leave = async () => {
    await putri.done()
    await putri.getByRole('button', { name: 'To all pages' }).click()
    await putri.waitForURL(/\/zero\/pages/)
  }
  putri.settings = async () => {
    if (phone) await putri.getByRole('button', { name: /^More/ }).first().click()
    await putri.getByRole(phone ? 'menuitem' : 'button', { name: 'Address and Google' }).click()
  }
  /** The next request of this kind needs `ms` before it even gets there. `sent` is over when it left, and `answer` brings what it was told. */
  putri.hold = async (address, method, ms) => {
    const [sent, answer] = [Promise.withResolvers(), Promise.withResolvers()]
    let first = true
    await putri.route(address, async (route) => {
      if (route.request().method() !== method || !first) return route.fallback()
      first = false
      sent.resolve()
      await new Promise((done) => setTimeout(done, ms))
      const response = await route.fetch()
      await route.fulfill({ response })
      answer.resolve(response.status())
    })
    return { sent: sent.promise, answer: answer.promise }
  }
  /** A page of Putri that could go out. With `submit` it waits for a review already. */
  const page = async (title, { submit = false, more = [] } = {}) => {
    const blocks = [
      { type: 'hero', title, buttons: [{ label: 'Lihat produk', kind: 'product', value: 'syrup' }] },
      { type: 'text', text: 'Isi halaman ini.' },
      ...more,
    ]
    const made = await putri.api('/api/b/zero/pages', 'POST', { kind: 'landing', title, summary: 'Ringkasan.', blocks })
    check(made.status < 300, 'a page to write on', made)
    if (submit) check((await putri.api(`/api/b/zero/pages/${made.body.id}/submit`, 'POST', { version: made.body.version })).status === 200, 'it waits for a review')
    return made.body.id
  }
  return { putri, sari, dimas, page, phone, picture, as }
}

export async function run(kit) {
  const all = await stage(kit)
  for (const scene of Object.values(scenes)) await scene(all)
}
