import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, dayOf } from '../../shared/time.ts'
import { check, drop, fits, root, until } from './kit.mjs'

/**
 * Files that cannot arrive say why at once, and those that can go on where the line broke. A folder, a photo from an iPhone and a picture
 * among the numbers are named for what they are, and what came with them goes on.
 */
export const name = 'files: a folder, a broken line, and what does not work here'

export async function run({ as, demo, phone, picture }) {
  const putri = await as('putri')
  const file = (name, bytes) => {
    const path = join(demo.home, name)
    writeFileSync(path, bytes)
    return path
  }
  // The library knows every photo by its content, so each of these is a new one.
  const photo = (name, more) => file(name, Buffer.concat([readFileSync(join(root, 'dev/media/zero-coffee.jpg')), Buffer.from(more)]))
  const box = (type, ...parts) => {
    const inside = Buffer.concat(parts.map((part) => Buffer.from(part)))
    const head = Buffer.alloc(8)
    head.writeUInt32BE(inside.length + 8)
    head.write(type, 4, 'latin1')
    return Buffer.concat([head, inside])
  }
  const tile = (page, name) => page.locator('.lib-grid > *').filter({ hasText: name })
  const library = async (page) => {
    await page.goto('/zero/library')
    await page.locator('.lib-tile').first().waitFor()
  }
  const choose = (page, paths) => page.locator('.lib-page input[type=file]').setInputFiles(paths)
  const held = async (page, name) => (await page.api(`/api/b/zero/assets?q=${encodeURIComponent(name)}`)).body.items

  const parts = {
    async 'a folder on a day and in the library'() {
      // Only a computer has folders that somebody can drop.
      if (phone) return
      const folder = join(demo.home, 'Foto Januari')
      mkdirSync(folder)
      copyFileSync(join(root, 'dev/media/zero-fruit.jpg'), join(folder, 'buah.jpg'))
      const says = putri.getByText('“Foto Januari” is a folder.', { exact: false })
      const form = putri.getByRole('dialog', { name: 'New post', exact: true })
      await putri.goto('/zero/calendar')
      const day = putri.locator(`.pl-day[data-day="${addDays(dayOf(Date.now()), 7)}"]`)
      await day.scrollIntoViewIfNeeded()
      await drop(putri, day, [folder, photo('kopi-hari.jpg', 'a')])
      await says.waitFor()
      // A file on its way shows its picture too, and nothing can be saved until it is there.
      await until('the photo is in the form', async () => (await form.locator('.cmp-tile:not(.is-arriving) img').count()) === 1, { timeout: 5000 })
      check((await form.getByText('did not arrive').count()) === 0, 'nothing is missing')
      await picture(putri, '1-folder')
      check(await form.getByRole('button', { name: 'Save as draft' }).isEnabled(), 'she can go on at once')

      await library(putri)
      await drop(putri, putri.locator('main'), [folder])
      await says.waitFor()
      check((await putri.locator('.lib-tile.is-arriving').count()) === 0, 'the library does not wait for it')
      await picture(putri, '2-folder')
    },

    async 'a photo of an iPhone'() {
      await library(putri)
      putri.expect(/415 POST .*\/uploads\//)
      const heic = Buffer.concat([box('ftyp', 'heic', [0, 0, 0, 0], 'mif1', 'heic'), box('meta', Buffer.alloc(600)), box('mdat', Buffer.alloc(4000, 7))])
      await choose(putri, [file('IMG_2041.HEIC', heic), photo('kopi-satu.jpg', 'b')])
      await tile(putri, 'IMG_2041.HEIC').getByText('Settings, Camera, Formats, Most Compatible', { exact: false }).waitFor()
      await until('the other photo goes on', async () => (await held(putri, 'kopi-satu')).length === 1)
      await picture(putri, '3-iphone')
      await fits(putri, 'the library with a file that does not work')
    },

    async 'the line breaks in the middle'() {
      // The waits between the tries pass quickly here.
      const page = await putri.context().newPage()
      Object.assign(page, { api: putri.api })
      await page.clock.install()
      await library(page)
      const calls = []
      page.on('request', (one) => { const { pathname, search } = new URL(one.url()); if (pathname.includes('/uploads')) calls.push(one.method() + pathname.replace(/.*\/uploads(\/up_\w+)?/, ' ') + search) })
      let gone = false
      await page.route('**/uploads/**', (route) => ((gone ||= /from=8388608/.test(route.request().url())) ? route.abort() : route.fallback()))
      await choose(page, [photo('film-besar.jpg', Buffer.alloc(20 * 1024 ** 2, 5))])
      const big = tile(page, 'film-besar.jpg')
      await until('the page gives up for now', async () => (await page.clock.runFor(2000), (await big.getByText('Did not arrive').count()) > 0), { timeout: 20_000 })
      await picture(page, '4-broken')
      gone = false
      await page.unroute('**/uploads/**')
      calls.length = 0
      await big.getByRole('button', { name: 'Again' }).click()
      await until('all of it is there', async () => (await held(putri, 'film-besar')).length === 1, { timeout: 15_000 })
      check(JSON.stringify(calls.slice(0, 2)) === JSON.stringify(['GET ', 'PUT ?from=8388608']) && calls.every((one) => one !== 'POST ' && one !== 'PUT ?from=0'), 'it goes on where it stopped', calls)

      // Everything is there, and only the last answer gets lost.
      calls.length = 0
      let lost = 0
      await page.route('**/uploads/*/done', async (route) => (lost++ ? route.fallback() : (await route.fetch(), route.abort())))
      await choose(page, [photo('kopi-dua.jpg', 'c')])
      await until('it is on the page', async () => (await page.clock.runFor(1000), lost > 1 && (await tile(page, 'kopi-dua').count()) === 1 && (await page.locator('.lib-tile.is-arriving').count()) === 0), { timeout: 15_000 })
      check(calls.filter((one) => one.startsWith('PUT')).length === 1 && (await held(putri, 'kopi-dua')).length === 1, 'nothing is sent twice', calls)
      await page.close()
    },

    async 'a file goes away while it is on its way'() {
      await library(putri)
      const path = photo('stik-usb.jpg', Buffer.alloc(10 * 1024 ** 2, 6))
      await putri.route(/from=8388608/, async (route) => (writeFileSync(path, 'something else'), route.abort()))
      await choose(putri, [path])
      await tile(putri, 'stik-usb.jpg').getByText('This file cannot be read any more. Choose it again.').waitFor()
      check((await tile(putri, 'stik-usb.jpg').getByRole('button', { name: 'Again' }).count()) === 0, 'and trying again is not offered, because it cannot help')
      await putri.unroute(/from=8388608/)
    },

    async 'a picture among the numbers'() {
      const sari = await as('sari')
      sari.expect(/400 POST .*\/imports\/look/)
      await sari.goto('/zero/analytics')
      await sari.getByRole('button', { name: 'Add numbers' }).click()
      await sari.getByRole('button', { name: 'Import numbers' }).click()
      const dialog = sari.getByRole('dialog', { name: 'Import numbers' })
      const reel = readFileSync(join(root, 'dev/media/zero-reel.mp4'))
      // The server knows a picture by its first bytes, whatever its name says. A long film never travels.
      for (const [path, words] of [[file('statistik.csv', readFileSync(join(root, 'dev/media/zero-coffee.jpg'))), 'This is a picture.'], [file('reel-panjang.mp4', Buffer.concat([reel, Buffer.alloc(9 * 1024 ** 2)])), 'This is a video.'], [file('statistik.png', readFileSync(join(root, 'dev/media/zero-coffee.jpg'))), 'This is a picture.']]) {
        await dialog.locator('input[type=file]').setInputFiles(path)
        await dialog.getByText(words, { exact: false }).waitFor()
      }
      await picture(sari, '5-numbers')
      await fits(sari, 'the import')
      await dialog.locator('input[type=file]').setInputFiles(file('angka.csv', 'Date,Followers\n2026-01-02,120\n'))
      await dialog.getByText('angka.csv').waitFor()
      check((await dialog.getByText('This is a').count()) === 0, 'the next file is read as always')
    },
  }
  for (const [what, part] of Object.entries(parts)) await part().catch((error) => { throw new Error(`${what}: ${error.message}`) })
}
