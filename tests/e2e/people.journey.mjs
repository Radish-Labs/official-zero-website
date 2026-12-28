import { DEVICES, app, check, until } from './kit.mjs'

/**
 * A new colleague: the manager makes a link, the colleague chooses a password through it and works at once. Later the role changes,
 * the password is forgotten, and in the end the person leaves the team. The owner, whom no manager can help, forgets the password too.
 */
export const name = 'a new colleague, from the invitation to the last day'

export async function run({ demo, as, device, phone, browser, picture }) {
  const sari = await as('sari')
  const settings = async (page, tab) => {
    await page.goto('/zero')
    // On a phone the settings are behind the card with the own name, as in Store Ops.
    if (phone) await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('button', { name: phone ? 'Your account' : 'Settings' }).first().click()
    await page.getByRole('dialog').getByRole('tab', { name: tab }).click()
  }
  const team = () => settings(sari, 'Team')
  const box = () => sari.getByRole('dialog').last()
  await team()
  await box().getByRole('button', { name: 'Add', exact: true }).click()
  await box().getByLabel('Name', { exact: true }).fill('Bayu')
  await box().getByLabel('Email or username').fill('bayu@example.com')
  await box().getByLabel('May do').selectOption('creator')
  await box().getByRole('button', { name: 'Make a link' }).click()
  await box().getByText('Bayu is added').waitFor()
  const link = await box().getByLabel('Link', { exact: true }).inputValue()
  check(link.startsWith(demo.url + '/join/'), 'the link leads to this dashboard', link)
  const ends = (days) => new RegExp(`until \\w+, ${new Date(Date.now() + days * 86_400_000 + 7 * 3600_000).getUTCDate()} `)
  check(ends(7).test(await box().innerText()), 'it says until when the link works', await box().innerText())
  await picture(sari, '1-link')
  await box().getByRole('button', { name: 'Done' }).click()
  await box().getByText('Has a link that was not opened yet').waitFor()

  // A username that somebody has already: the form says who that is, so nobody comes in under the name of somebody else.
  await box().getByRole('button', { name: 'Add', exact: true }).click()
  await box().getByLabel('Name', { exact: true }).fill('Agus Salim')
  await box().getByLabel('Email or username').fill('agus')
  sari.expect(/409 POST .*\/team$/)
  await box().getByRole('button', { name: 'Make a link' }).click()
  await box().getByText('This username belongs to Agus.').waitFor()
  await picture(sari, '1-taken')
  const inside = async () => (await sari.api('/api/b/zero/team')).body.map((one) => one.name)
  check(!(await inside()).includes('Agus'), 'nobody was added yet')
  await box().getByRole('button', { name: 'Add Agus' }).click()
  await sari.getByText('Agus can now open ZERO').waitFor()
  check((await inside()).includes('Agus'), 'after a yes the person is added')

  // Bayu opens it on a device of their own, where nobody is signed in.
  const context = await browser.newContext({ ...DEVICES[device], locale: 'id-ID', timezoneId: 'Asia/Jakarta' })
  context.setDefaultTimeout(8000)
  const bayu = await context.newPage()
  const errors = []
  bayu.on('pageerror', (e) => errors.push(String(e)))
  bayu.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text().slice(0, 300)))
  const text = () => bayu.locator('body').innerText()
  const choose = async (password) => {
    await bayu.locator('input[type=password]').fill(password)
    await bayu.locator('input[type=password]').press('Enter')
  }
  await bayu.goto(link)
  await bayu.getByText('Halo Bayu').waitFor()
  check(/ZERO: Kreator/i.test(await text()) && !/ZFIT|Jenang/.test(await text()), 'the page says what the person will do, and for which brand', await text())
  await picture(bayu, '2-choose-a-password')
  await choose('pendek')
  await bayu.getByRole('alert').waitFor()
  await choose('kata-sandi-bayu')
  await bayu.waitForURL(/\/zero/)
  await bayu.goto(demo.url + '/zero/calendar')
  await bayu.locator('[data-day] [data-post]').first().waitFor()
  await picture(bayu, '3-at-work')

  // While a brand has no account yet, only its manager can add one. Everybody else reads whom to ask, and gets no button that leads nowhere.
  const none = '**/api/b/zero/accounts'
  await bayu.route(none, (route) => route.fulfill({ json: [] }))
  await bayu.goto(demo.url + '/zero/calendar')
  await bayu.getByRole('button', { name: 'Posting baru' }).first().click()
  const accounts = bayu.locator('[data-spot=accounts]')
  await accounts.getByText('Minta manajer brand menambahkan akunnya.').waitFor()
  check(!(await accounts.getByRole('link').count()), 'there is no button for something that a creator may not do')
  await bayu.unroute(none)

  // The link is used up, also for somebody else who finds it.
  const stranger = await browser.newContext({ ...DEVICES[device], locale: 'en-GB' })
  const late = await stranger.newPage()
  await late.goto(link)
  await late.getByText('This link does not work').waitFor()
  await stranger.close()

  // The team page knows that Bayu is here. The to-dos of a new team lead straight to it, and going back does not open it again.
  await sari.goto('/zero?settings=team')
  await box().getByRole('button', { name: /Bayu/ }).waitFor()
  check(/Last here just now/.test(await box().getByRole('button', { name: /Bayu/ }).innerText()), 'somebody who joined through a link has signed in', await box().getByRole('button', { name: /Bayu/ }).innerText())
  check(!/settings=/.test(sari.url()), 'the address forgets the settings again', sari.url())

  // A new role counts from the next click, without signing in again.
  const mayDecide = async () => bayu.evaluate(async () => {
    const list = await (await fetch('/api/b/zero/posts?board=review&limit=1')).json()
    const post = list.items[0]
    return (await fetch(`/api/b/zero/posts/${post.id}/hold`, { method: 'POST', headers: { 'X-ZFM': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ version: post.version }) })).status
  })
  check((await mayDecide()) === 403, 'a creator does not decide about posts')
  await team()
  await box().getByRole('button', { name: /Bayu/ }).click()
  await box().getByLabel('May do').selectOption('approver')
  await box().getByRole('button', { name: 'Save' }).click()
  await box().getByRole('button', { name: /Bayu.*Approver/s }).waitFor()
  check((await mayDecide()) === 200, 'an approver does')

  // Forgotten password: a new link, and the old password and every open page stop working.
  await box().getByRole('button', { name: /Bayu/ }).click()
  await box().getByRole('button', { name: 'Make a link' }).click()
  const again = await box().getByLabel('Link', { exact: true }).inputValue()
  check(ends(1).test(await box().innerText()), 'a link for a new password works for one day, and says so', await box().innerText())
  await bayu.goto(again)
  await bayu.getByText('Pilih kata sandi baru.').waitFor()
  await choose('kata-sandi-baru-bayu')
  await bayu.waitForURL(/\/zero/)
  const signIn = (password) => bayu.evaluate(async (password) => (await fetch('/api/sign-in', { method: 'POST', headers: { 'X-ZFM': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'bayu@example.com', password }) })).status, password)
  check((await signIn('kata-sandi-bayu')) >= 400, 'the old password is gone')
  check((await signIn('kata-sandi-baru-bayu')) === 200, 'the new one works')

  // The last day.
  await team()
  await box().getByRole('button', { name: /Bayu/ }).click()
  // The button asks once more. A double press asks too, and does not answer as well.
  await box().getByRole('button', { name: 'Remove' }).dblclick()
  await box().getByRole('button', { name: 'Remove Bayu?' }).waitFor()
  await sari.waitForTimeout(500)
  check((await bayu.evaluate(async () => (await fetch('/api/b/zero/posts')).status)) === 200, 'a double press removes nobody')
  await box().getByRole('button', { name: 'Remove Bayu?' }).click()
  await until('Bayu is out', () => bayu.evaluate(async () => [401, 404].includes((await fetch('/api/b/zero/posts')).status)))
  check(!errors.length, 'the pages of Bayu work without errors', errors)

  // Putri changes the password herself. Claude has keys of its own, so the page asks about it.
  const putri = await as('putri')
  const claude = await app(demo, 'putri', { brands: ['zero'] })
  await settings(putri, 'Your account')
  const account = () => putri.getByRole('dialog').last()
  await account().getByText('Apps that work for you').waitFor()
  await picture(putri, '4-account')
  await account().getByRole('button', { name: 'Change password' }).click()
  await account().getByLabel('Current password').fill('demo-marketing')
  await account().getByLabel('New password').fill('empat kata yang acak')
  await account().getByRole('button', { name: 'Save' }).click()
  await account().getByText('These apps still work for you').waitFor()
  await picture(putri, '5-apps')
  await claude.call('context_get')
  await account().getByRole('button', { name: 'Disconnect all' }).click()
  await putri.getByText('The apps are disconnected').waitFor()
  check(/has ended/.test(await claude.refused('context_get')), 'Claude is out')

  // The owner has forgotten the password, too. No manager can make that link, but whoever runs the host can.
  await context.clearCookies()
  await bayu.goto(demo.url + '/')
  await bayu.getByRole('button', { name: 'Lupa kata sandi?' }).click()
  await picture(bayu, '6-forgot')
  await bayu.getByRole('button', { name: 'Saya pemiliknya' }).click()
  await bayu.getByLabel('Kode penyiapan dari pengaturan hosting').fill('journey setup code')
  await picture(bayu, '7-owner')
  await choose('pemilik kembali lagi')
  await bayu.getByText('Anda masuk dengan owner').waitFor()
  check(await bayu.evaluate(async () => (await (await fetch('/api/me')).json()).me.owner), 'the owner is back')
  await context.close()
}
