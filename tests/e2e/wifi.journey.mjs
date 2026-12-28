import { join } from 'node:path'
import { networkInterfaces } from 'node:os'
import { check, root, until } from './kit.mjs'

/**
 * The demo runs on a computer, and somebody looks at it on a phone in the same Wi-Fi. The address there has no https, and browsers keep
 * some of their parts back then.
 */
export const name = 'the demo on a phone in the same Wi-Fi'
export const devices = ['phone']

export async function run({ as, demo, picture }) {
  const near = Object.values(networkInterfaces()).flat().find((one) => one.family === 'IPv4' && !one.internal)
  // A computer without any network has no such address.
  if (!near) return
  const url = `http://${near.address}:${demo.port}`
  check(demo.log().includes(url), 'the demo says how a phone gets here', demo.log())
  const putri = await as('putri', { url })
  // Without https the browser leaves out one of the protections and says so, from the first page on.
  const NOTED = /Cross-Origin-Opener-Policy header has been ignored/
  putri.expect(NOTED)
  putri.problems = putri.problems.filter((one) => !NOTED.test(one))
  check(await putri.evaluate(() => !isSecureContext && !crypto.randomUUID), 'this address is one without https')

  await putri.goto('/zero/calendar')
  await putri.getByRole('button', { name: 'New post' }).first().click()
  const form = putri.getByRole('dialog', { name: 'New post', exact: true })
  await form.locator('.cmp-zone input[type=file]').first().setInputFiles(join(root, 'dev/media/zero-coffee.jpg'))
  await until('the photo is in the form', async () => (await form.locator('.cmp-tile:not(.is-arriving) img').count()) === 1)
  await form.getByRole('textbox', { name: 'Caption' }).fill('Kopi susu tanpa gula, dari ponsel.')
  await form.locator('.chip', { hasText: 'Facebook' }).click()
  await picture(putri, '1-post')
  await form.getByRole('button', { name: 'Save draft' }).click()
  await putri.getByText('Draft saved').waitFor()

  const { body } = await putri.api('/api/b/zero/posts?board=draft&order=new')
  check(body.items[0].title === 'Kopi susu tanpa gula, dari ponsel.', 'the draft is there', body.items[0])
  await putri.goto(`/zero/review/${body.items[0].id}`)
  await putri.getByRole('button', { name: 'More', exact: true }).last().click()
  await putri.getByRole('menuitem', { name: 'Copy the caption' }).click()
  await putri.getByText('Caption copied').waitFor()

  const pages = (await putri.api('/api/b/zero/pages')).body.pages
  await putri.goto(`/zero/editor/${pages[0].id}`)
  await putri.getByRole('button', { name: 'Blocks' }).click()
  await putri.locator('.pg-block').nth(1).waitFor()
  await picture(putri, '2-page')
}
