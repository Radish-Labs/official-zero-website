import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, drop, fits, root, until } from './kit.mjs'

/**
 * What people type, paste, drop and send. Text from ChatGPT loses its marks. When the answer to a press on Save gets lost, the next press
 * makes no second post, and nobody quarrels with their own words. Files that fall on a post go into it, and never open in the browser.
 */
export const name = 'writing: pasted marks, lost answers, dropped files'

const TITLE = 'Resep baru minggu ini'
const CHAT = `# ${TITLE}\n\n**Kopi susu, tapi tanpa gula?** Bisa banget!\n\n- 2 sdm **ZERO Syrup**\n- 200 ml susu\n\nSimpan dulu, bikin nanti.\n___\n#kopi_susu #TanpaGula`
const CLEAN = CHAT.replace('# R', 'R').replaceAll('**', '')

export async function run({ demo, as, phone, picture }) {
  const putri = await as('putri')
  const dialog = (name) => putri.getByRole('dialog', { name, exact: true })

  /** The dashboard does the work, and its answer gets lost on the way back. This happens as often as `times` says. */
  const lose = async (address, method, times) => {
    const lost = { n: 0 }
    await putri.route(address, async (route) => {
      if (route.request().method() !== method || lost.n >= times) return route.fallback()
      lost.n++
      await route.fetch()
      await route.abort()
    })
    return lost
  }

  // Text that was copied from ChatGPT. Its marks go, everything else stays, and she can have them back.
  const form = dialog('New post')
  const write = async () => {
    await putri.goto('/zero/calendar')
    await putri.getByRole('button', { name: 'New post' }).first().click()
    await form.waitFor()
  }
  await write()
  await form.locator('.chip', { hasText: 'Facebook' }).first().click()
  const caption = form.getByLabel('Caption')
  const words = () => caption.inputValue()
  await caption.evaluate((field, text) => {
    field.focus()
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    // Without anybody who takes it, the browser puts in what was copied.
    if (field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))) document.execCommand('insertText', false, text)
  }, CHAT)
  await form.getByText('Formatting marks were taken out.').waitFor()
  check((await words()) === CLEAN, 'the marks are gone, and nothing else', await words())
  await picture(putri, '1-pasted')
  await fits(putri, 'the form with pasted words')
  await form.getByRole('button', { name: 'Put them back' }).click()
  check((await words()) === CHAT, 'the marks are back', await words())
  await form.getByText('People would see the formatting marks “#”, “**” in the caption.').waitFor()
  await form.getByRole('button', { name: 'Take them out' }).click()
  check((await words()) === CLEAN, 'one press takes them out again', await words())

  // Two answers get lost, and then she loads the page again and goes on with what is still there. It stays one post.
  const mine = async () => (await putri.api(`/api/b/zero/posts?limit=50&q=${encodeURIComponent(TITLE)}`)).body.items
  const save = () => form.getByRole('button', { name: phone ? 'Save draft' : 'Save as draft' }).click()
  const lost = await lose('**/api/b/zero/posts', 'POST', 2)
  for (const n of [1, 2]) {
    await save()
    await putri.getByText('No connection. Check your internet and try again.').first().waitFor()
    check(lost.n === n && (await mine()).length === 1, 'the post is there, and nobody said so', [lost.n, (await mine()).length])
  }
  await write()
  await form.getByRole('button', { name: 'Continue' }).click()
  await save()
  await form.waitFor({ state: 'detached' })
  const [post, ...more] = await mine()
  check(post && !more.length, 'three presses made one post', more.length + 1)

  // The editor of a page saves by itself. An answer gets lost while she goes on writing.
  const page = (await putri.api('/api/b/zero/pages', 'POST', { kind: 'landing', template: 'launch', title: 'Resep' })).body
  await putri.goto(`/zero/editor/${page.id}`)
  if (phone) await putri.getByRole('button', { name: 'Blocks' }).click()
  await putri.getByText('Name and description').first().click()
  const title = putri.getByLabel('Name of the page').first()
  const missed = await lose(`**/api/b/zero/pages/${page.id}`, 'PATCH', 1)
  await title.fill('Resep satu')
  await until('the first answer got lost', () => missed.n === 1)
  await title.fill('Resep satu dua')
  await until('all her words arrive', async () => (await putri.api(`/api/b/zero/pages/${page.id}`)).body.title === 'Resep satu dua', { timeout: 12_000 })
  check(!(await putri.getByText('Somebody else changed this page while you were writing.').count()), 'nobody else is blamed for her own words')

  // Only a computer has files that somebody can drop.
  if (phone) return
  const [first, second] = ['zero-coffee', 'zero-fruit'].map((name) => {
    const path = join(demo.home, `${name}-baru.jpg`)
    writeFileSync(path, Buffer.concat([readFileSync(join(root, 'dev/media', `${name}.jpg`)), Buffer.from('new')]))
    return path
  })
  const oneTab = async (where) => {
    await putri.waitForTimeout(300)
    check(putri.context().pages().length === 1, `${where} does not open the file`, putri.context().pages().map((one) => one.url()))
  }
  await drop(putri, putri.locator('iframe').first(), [first])
  await oneTab('the preview of a page')

  // On an open post they go into this post, wherever they fall. Nothing is saved before she saves.
  const saved = async () => (await putri.api(`/api/b/zero/posts/${post.id}`)).body
  const change = dialog('Change post')
  const holds = (n) => until(`the form holds ${n} files`, async () => (await change.locator('.cmp-tile img').count()) === n)
  await putri.goto(`/zero/review/${post.id}`)
  const stage = putri.locator('.rv-stage .pv-fit, .rv-stage > *').first()
  await stage.waitFor()
  await drop(putri, stage, [first], async () => {
    await putri.getByText('Drop to add', { exact: true }).waitFor()
    await picture(putri, '2-held')
  })
  await holds(1)
  await drop(putri, change.getByRole('heading', { name: 'Change post' }), [second])
  await holds(2)
  await picture(putri, '3-in-the-form')
  check((await saved()).media.length === 0, 'nothing is saved yet')
  await change.getByRole('button', { name: 'Save', exact: true }).click()
  await change.waitFor({ state: 'detached' })
  check((await saved()).media.length === 2, 'both files are in the post')

  // What is live says why it cannot change, and takes no file.
  const live = (await putri.api('/api/b/zero/posts?limit=200')).body.items.find((one) => one.board === 'live')
  await putri.goto(`/zero/review/${live.id}`)
  await stage.waitFor()
  await drop(putri, stage, [first])
  await dialog('This post is live').waitFor()
  await oneTab('a live post')
}
