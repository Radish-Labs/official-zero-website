import { DEVICES, check, until } from './kit.mjs'

/**
 * A new colleague: the manager makes a link, the colleague chooses a password through it and works at once. Later the role changes,
 * the password is forgotten, and in the end the person leaves the team.
 */
export const name = 'a new colleague, from the invitation to the last day'

export async function run({ demo, as, device, phone, browser, picture }) {
  const sari = await as('sari')
  const team = async () => {
    await sari.goto('/zero')
    // On a phone the settings are behind the card with the own name, as in Store Ops.
    if (phone) await sari.getByRole('button', { name: 'Menu' }).click()
    await sari.getByRole('button', { name: phone ? 'Your account' : 'Settings' }).first().click()
    await sari.getByRole('dialog').getByText('Team', { exact: true }).click()
  }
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
  await picture(sari, '1-link')
  await box().getByRole('button', { name: 'Done' }).click()
  await box().getByText('Has a link that was not opened yet').waitFor()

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

  // The link is used up, also for somebody else who finds it.
  const stranger = await browser.newContext({ ...DEVICES[device], locale: 'en-GB' })
  const late = await stranger.newPage()
  await late.goto(link)
  await late.getByText('This link does not work').waitFor()
  await stranger.close()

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
  await box().getByRole('button', { name: 'Remove' }).click()
  await box().getByRole('button', { name: 'Remove Bayu?' }).click()
  await until('Bayu is out', () => bayu.evaluate(async () => [401, 404].includes((await fetch('/api/b/zero/posts')).status)))
  check(!errors.length, 'the pages of Bayu work without errors', errors)
  await context.close()
}
