/**
 * Takes the pictures in docs/PICTURES.md from a fresh demo and writes that page.
 *
 *   npm run pictures
 *   npm run pictures -- --only profit     one of them
 *
 * It is always the same Tuesday morning, so a new picture differs from the old one only when the dashboard does.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pretend } from '../tests/other-time.mjs'

pretend('2027-01-12 09:40')
const { app, person, playwright, root, settled, startDemo } = await import('../tests/e2e/kit.mjs')
const { buildWeb } = await import('./build.mjs')

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : ''
const folder = join(root, 'docs/pictures')
mkdirSync(folder, { recursive: true })
const web = mkdtempSync(join(tmpdir(), 'zfm-web-'))
const { chromium } = await playwright()
const [browser] = await Promise.all([chromium.launch(), buildWeb(web)])
const demo = await startDemo(web)
const open = new Map()

/** One tab for each person, size and theme. */
async function tab(who, device, theme = 'dark') {
  const key = [who, device, theme].join()
  if (!open.has(key)) open.set(key, person(browser, demo, who, device, { theme, sharp: 2 }))
  return open.get(key)
}
const calm = async (page) => {
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready)
  // Only what is on the screen: the rest is loaded when somebody scrolls there.
  await page.waitForFunction(() => [...document.images].every((one) => one.complete || one.getBoundingClientRect().top > innerHeight), undefined, { timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(600)
  await settled(page)
}
const read = async (page, brand, path) => (await page.api(`/api/b/${brand}${path}`)).body

// A post that came back from Claude, for the picture of a changed post.
const dimas = await tab('dimas', 'computer')
const late = (await read(dimas, 'zero', '/posts?board=review&limit=100')).items.find((post) => post.title === 'Kopi susu untuk yang lembur')
await dimas.api(`/api/b/zero/posts/${late.id}/send-back`, 'POST', { version: late.version, note: 'Sebutkan botol 250 ml di baris pertama, dan ajak orang mencoba malam ini.' })
const claude = await app(demo, 'putri', { brands: ['zero'] })
const seen = await claude.call('posts_get', { post_id: late.id })
await claude.call('posts_revise', {
  post_id: late.id,
  version: seen.version,
  caption: 'Botol 250 ml, cukup untuk seminggu lembur ☕\n\nMasih ada satu revisi lagi? Coba malam ini, lima menit saja.\n\n#Lembur #KopiSusu #AnakKantor',
  note: 'Botol 250 ml sekarang di baris pertama, dan ada ajakan untuk mencoba malam ini.',
  submit: true,
})

/** name, what it shows, who, where, and what happens before the picture is taken. */
const COMPUTER = [
  ['calendar', 'The calendar: every post with its picture on its day, and beside it what waits for a decision.', 'dimas', '/zero/calendar'],
  ['review', 'Review: the post as people will see it, where and when it goes, and the decision.', 'dimas', async (page) => {
    const { items } = await read(page, 'zero', '/posts?board=review&limit=100')
    await page.goto(`/zero/review/${items.find((post) => post.title === 'Lima ide minuman untuk arisan' && post.platform === 'instagram').id}?from=calendar`)
  }],
  ['changed', 'A post that was sent back and changed by Claude: the note, the answer, and the old and new words.', 'dimas', `/zero/review/${late.id}?from=calendar`],
  ['new-post', 'A new post: one picture, several accounts, each with its own words, format and time.', 'putri', async (page) => {
    await page.goto('/zero/calendar')
    await page.getByRole('button', { name: 'New post' }).first().click()
    await page.getByRole('button', { name: 'From the library' }).click()
    const library = page.locator('.lib-picker')
    await library.getByRole('radio', { name: 'Photos' }).or(library.getByRole('button', { name: 'Photos' })).first().click()
    await library.locator('.lib-grid button').nth(2).click()
    await library.getByRole('button', { name: /^Add/ }).click()
    await page.getByRole('textbox', { name: 'Caption' }).first().fill('Tiga botol, satu minggu ngopi di rumah. Nol gula, rasanya tetap manis ☕\n\n#KopiSusu #TanpaGula')
    for (const network of ['Instagram', 'TikTok', 'Facebook']) await page.getByRole('group', { name: 'Where it goes' }).getByRole('button', { name: network }).first().click()
  }],
  ['overview', 'The overview: what needs you, what worked, and what lost money.', 'sari', '/zero'],
  ['campaigns', 'Campaigns with sales, cost and what is left.', 'sari', '/zero/campaigns'],
  ['links', 'One campaign: a link of its own for every place, and what each one brought.', 'sari', async (page) => {
    const { items } = await read(page, 'zero', '/campaigns')
    await page.goto(`/zero/campaigns/${items.find((one) => one.code === 'ZERO-0002').id}`)
    await page.getByRole('heading', { name: 'Links' }).evaluate((one) => ((one.style.scrollMarginTop = '28px'), one.scrollIntoView({ block: 'start' })))
  }],
  ['profit', 'Profit from the books in Executive, down to a single order.', 'sari', '/zero/profit'],
  ['analytics', 'Analytics: every number with its meaning, its age and what is missing.', 'sari', '/zero/analytics'],
  ['page', 'A landing page in the editor.', 'putri', async (page) => {
    const { pages } = await read(page, 'zero', '/pages')
    await page.goto(`/zero/editor/${pages.find((one) => one.title === 'Paket hemat untuk serumah').id}`)
  }],
  ['live', 'Live streams: what has to be ready, and what the platforms do not allow.', 'sari', '/zero/live'],
  ['connections', 'Connections, with automatic publishing off for every account.', 'sari', '/zero/connections'],
  ['all-brands', 'All brands together, for people who have several.', 'owner', '/'],
  ['light', 'The light theme.', 'dimas', '/zero/calendar', 'light'],
]
const PHONE = [
  ['phone-calendar', 'Calendar', 'dimas', '/zero/calendar'],
  ['phone-review', 'Review', 'dimas', `/zero/review/${late.id}?from=calendar`],
  ['phone-overview', 'Overview', 'sari', '/zero'],
  ['phone-profit', 'Profit', 'sari', '/zero/profit'],
]
let problems = 0
for (const [device, list] of [['computer', COMPUTER], ['phone', PHONE]])
  for (const [name, , who, where, theme] of list) {
    if (!name.includes(only)) continue
    const page = await tab(who, device, theme)
    if (typeof where === 'string') await page.goto(where)
    else await where(page)
    await calm(page)
    await page.screenshot({ path: join(folder, name + '.jpg'), type: 'jpeg', quality: 80 })
    problems += page.problems.length
    console.log(page.problems.length ? '✗' : '✓', name, page.problems.splice(0).join(' | '))
  }

writeFileSync(
  join(root, 'docs/PICTURES.md'),
  `# What it looks like

Everything here is invented: numbers, orders and posts. The pictures come from the demo, made with \`npm run pictures\`.

${COMPUTER.map(([name, text]) => `## ${text}\n\n![${text}](pictures/${name}.jpg)`).join('\n\n')}

## On a phone

| ${PHONE.map(([, text]) => text).join(' | ')} |
|${PHONE.map(() => '---').join('|')}|
| ${PHONE.map(([name, text]) => `![${text}](pictures/${name}.jpg)`).join(' | ')} |
`,
)
await claude.leave()
await browser.close()
await demo.stop()
rmSync(web, { recursive: true, force: true })
process.exit(problems ? 1 : 0)
