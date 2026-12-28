import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { check, root, until } from './kit.mjs'

export const name = 'The demo in one file'
export const devices = ['computer']

/** The file that npm run preview makes has its own server, database and stand-ins inside. It has to tell the same story as the demo. */
export async function run({ as, browser, picture }) {
  const folder = mkdtempSync(join(tmpdir(), 'zfm-file-'))
  const file = join(folder, 'preview.html')
  const alone = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' })).newPage()
  const problems = []
  alone.on('pageerror', (error) => problems.push(String(error)))
  alone.on('console', (line) => line.type() === 'error' && problems.push(line.text()))
  /** What every campaign shows of its visits, orders, sales and costs. The numbers grow during the day, so only what is missing is compared. */
  const numbers = async (page) => {
    await page.getByRole('row', { name: /Kopi susu tanpa gula/ }).waitFor()
    return page.getByRole('row').evaluateAll((rows) => rows.slice(1).map((row) => [...row.cells].map((cell, i) => (i ? (/\d/.test(cell.innerText) ? 'known' : 'missing') : cell.innerText.split('\n')[0]))))
  }
  try {
    await promisify(execFile)(process.execPath, [join(root, 'dev/in-page/build.mjs'), file], { cwd: root })
    const sari = await as('sari')
    await sari.goto('/zero/campaigns')
    await alone.goto(`file://${file}#sari/zero/campaigns`)
    const [real, inFile] = [await numbers(sari), await numbers(alone)]
    await picture(alone, '1-campaigns')
    check(JSON.stringify(inFile) === JSON.stringify(real), 'the campaigns know as much in the file as in the demo', { real, inFile })
    // A page as the website draws it, with its pictures. In the file there is no server for another tab, so it opens over the dashboard.
    await alone.getByRole('link', { name: 'Pages' }).click()
    const online = alone.getByRole('row').filter({ hasText: 'Published' }).filter({ has: alone.locator('img') }).first()
    await online.getByRole('button', { name: /^More/ }).click()
    await alone.getByRole('menuitem', { name: 'See it on the website' }).click()
    const site = alone.locator('.ip-site')
    await site.frameLocator('iframe').locator('h1').waitFor()
    await until('the pictures of the page are there', () => site.frameLocator('iframe').locator('img').first().evaluate((one) => one.complete && one.naturalWidth > 0))
    await picture(alone, '2-website')
    await site.getByRole('button', { name: 'Close' }).click()
    await site.waitFor({ state: 'detached' })
    check(!problems.length, 'the file runs without an error', problems)
  } finally {
    await alone.context().close()
    rmSync(folder, { recursive: true, force: true })
  }
}
