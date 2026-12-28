/**
 * Clicks through the dashboard like the teams do, at computer and phone size. Every journey gets a dashboard of its own with
 * invented data, so they run side by side and never disturb each other.
 *
 *   npm run e2e                      everything
 *   npm run e2e -- review            only journeys with this word in their name
 *   npm run e2e -- --pictures shots  also keeps pictures of the important moments
 *   npm run e2e -- --at-once 1       one after another, for a slow computer
 *   npm run e2e -- --at "2027-01-01 00:30"   as if it were this moment in Jakarta
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildWeb } from '../../scripts/build.mjs'
import { moveTime } from '../other-time.mjs'
import { person, picture, playwright, root, startDemo } from './kit.mjs'

process.chdir(root)
const args = process.argv.slice(2)
const option = (name) => { const at = args.indexOf('--' + name); return at < 0 ? undefined : args.splice(at, 2)[1] }
const pictures = option('pictures')
const atOnce = Number(option('at-once')) || Math.max(1, Math.min(4, availableParallelism() - 1))
const at = option('at')
if (at) {
  const ahead = Date.parse(at.replace(' ', 'T') + ':00+07:00') - Date.now()
  if (!Number.isFinite(ahead)) throw new Error('Write the time as "2027-01-01 00:30"')
  // For this process, for the dashboards and apps that it starts, and in kit.mjs for the browser.
  process.env.TIME_AHEAD = String(ahead)
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import ${pathToFileURL(join(root, 'tests/other-time.mjs'))}`.trim()
  moveTime(ahead)
}
const words = args

const jobs = []
for (const file of readdirSync(join(root, 'tests/e2e')).filter((f) => f.endsWith('.journey.mjs')).sort()) {
  const journey = await import(`./${file}`)
  for (const device of journey.devices ?? ['computer', 'phone']) {
    const name = `${journey.name} (${device})`
    if (words.every((w) => name.toLowerCase().includes(w.toLowerCase()))) jobs.push({ name, device, journey, file })
  }
}
if (!jobs.length) throw new Error('No journey has that name')

const web = mkdtempSync(join(tmpdir(), 'zfm-web-'))
const { chromium } = await playwright()
const [browser] = await Promise.all([chromium.launch(), buildWeb(web)])
const failed = []
const todo = [...jobs]
const started = Date.now()

async function worker() {
  for (let job = todo.shift(); job; job = todo.shift()) {
    const begin = Date.now()
    const people = []
    let demo
    try {
      demo = await startDemo(web)
      const shots = pictures ? resolve(pictures) : ''
      await job.journey.run({
        demo,
        device: job.device,
        phone: job.device === 'phone',
        browser,
        as: async (login, options) => { const page = await person(browser, demo, login, job.device, options); page.login = login; people.push(page); return page },
        picture: async (page, name) => { if (shots) await picture(page, shots, `${job.file.replace('.journey.mjs', '')}-${job.device}-${name}`) },
      })
      const problems = people.flatMap((p) => p.problems)
      if (problems.length) throw new Error('The browser reported problems:\n    ' + [...new Set(problems)].join('\n    '))
      console.log(`✓ ${job.name}  ${((Date.now() - begin) / 1000).toFixed(1)} s`)
    } catch (error) {
      failed.push(job.name)
      console.log(`✗ ${job.name}\n    ${String(error.message ?? error).split('\n').slice(0, 14).join('\n    ')}\n    ${String(error.stack ?? '').split('\n').find((l) => l.includes('.journey.mjs'))?.trim() ?? ''}`)
      // What the dashboard itself noticed. Without this a failure on its side looks like one of the page.
      const noticed = (demo?.log() ?? '').split('\n').filter((l) => /error|exception/i.test(l) && !/ExperimentalWarning/.test(l)).slice(-6)
      if (noticed.length) console.log('    The dashboard says:\n      ' + noticed.map((l) => l.slice(0, 600)).join('\n      '))
      if (pictures) for (const [i, page] of people.entries()) await picture(page, resolve(pictures), `failed-${job.file.replace('.journey.mjs', '')}-${job.device}-${i + 1}-${page.login}`).catch(() => {})
    } finally {
      await Promise.all(people.map((p) => p.context().close().catch(() => {})))
      await demo?.stop()
    }
  }
}
await Promise.all(Array.from({ length: Math.min(atOnce, jobs.length) }, worker))
await browser.close()
rmSync(web, { recursive: true, force: true })
console.log(`\n${jobs.length - failed.length} of ${jobs.length} journeys passed in ${((Date.now() - started) / 1000).toFixed(0)} s`)
process.exit(failed.length ? 1 : 0)
