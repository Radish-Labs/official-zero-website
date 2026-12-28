import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
// @ts-expect-error a plain script without types
import { words } from '../../scripts/words.mjs'
import { missing as gone } from '../../server/core/errors.ts'

const { found, missing, broken } = await words()

test('every text has an Indonesian translation', () => {
  assert.ok(found.size > 400, `only ${found.size} texts were found, so the search itself is broken`)
  assert.deepEqual(missing.map(([key, file]: [string, string]) => `${file}: ${key}`), [])
})

test('a translation uses the same placeholders as the English text', () => {
  assert.deepEqual(broken, [])
})

/** Every translation of the app: the English text, the Indonesian one and the file it is in. */
const folder = new URL('../../client/i18n/', import.meta.url)
const all: [english: string, text: string, file: string][] = []
for (const file of readdirSync(folder).filter((name) => name.endsWith('.ts') && name !== 'index.ts'))
  for (const part of Object.values(await import(new URL(file, folder).href)) as Record<string, string>[]) for (const [english, text] of Object.entries(part)) all.push([english, text, file])

test('an English text has one translation, not another one in each part', () => {
  const known = new Map<string, [text: string, part: string]>()
  const clashes: string[] = []
  for (const [english, text, file] of all) {
    const other = known.get(english)
    if (other && other[0] !== text) clashes.push(`${english}: “${other[0]}” in ${other[1]}, “${text}” in ${file}`)
    known.set(english, [text, file])
  }
  assert.deepEqual(clashes, [])
})

/** Two words for one thing read like two things. These were chosen for the whole app. */
const NAMES: Record<string, string> = {
  Approver: 'Penyetuju',
  'Send for review': 'Kirim untuk ditinjau',
  'Submit for review': 'Kirim untuk ditinjau',
  'It waits for an approver.': 'Menunggu penyetuju.',
  Published: 'Sudah diterbitkan',
  Live: 'Tayang',
  'Not sent': 'Tidak tayang',
  'Not published': 'Tidak tayang',
  'It did not go out': 'Tidak tayang',
}
/** A word that has another one instead, and the English texts in which it is right all the same. */
const NOT: [word: RegExp, instead: string, except?: RegExp][] = [
  [/\bdashboard/i, 'dasbor'],
  [/\bpeninjau\b/i, 'penyetuju'],
  [/ajukan( \S+)? (untuk ditinjau|ke peny)/i, 'kirim untuk ditinjau'],
  // A file can fail to arrive. A post does not go out.
  [/(tidak|gagal|belum) terkirim/i, 'tidak tayang', /\bfiles?\b|did not arrive/i],
  // “Tayang” is what somebody saw out there. What we sent on its way is published.
  [/sudah tayang/i, 'sudah diterbitkan', /\b(live|online|public|(go|went) out)\b/i],
]

test('one thing has one Indonesian name in the whole app', () => {
  const words = new Map(all.map(([english, text]) => [english, text]))
  assert.deepEqual(Object.fromEntries(Object.keys(NAMES).map((english) => [english, words.get(english)])), NAMES)
  const wrong = all.flatMap(([english, text, file]) => NOT.filter(([word, , except]) => word.test(text) && !except?.test(english)).map(([, instead]) => `${file}: “${text}” should say “${instead}”`))
  assert.deepEqual(wrong, [])
})

test('the server sends a day as 2026-12-25, and everybody reads it in their own language', async () => {
  const page = { lang: 'en' }
  Object.assign(globalThis, { document: { documentElement: page } })
  const { t } = await import('../../client/app/i18n.ts')
  const vars = { name: 'Klepon', day: '2020-12-25' }
  assert.equal(t('{name} should have ended on {day}', vars), 'Klepon should have ended on 25 Dec 2020')
  page.lang = 'id'
  assert.equal(t('{name} should have ended on {day}', vars), 'Klepon seharusnya selesai pada 25 Des 2020')
})

test('one thing is one thing, on the page and for an assistant', async () => {
  const { fill } = await import('../../shared/text.ts')
  const line = 'Too early to say: {n} orders so far, {loss} short.'
  assert.deepEqual([1, '1', 2, '1.000'].map((n) => fill(line, { n, loss: 'Rp5 rb' })), ['1 order', '1 order', '2 orders', '1.000 orders'].map((said) => `Too early to say: ${said} so far, Rp5 rb short.`))
  assert.equal(fill('missing for {n} sold products', { n: 1 }), 'missing for 1 sold product')
  assert.equal(fill('Question {n} has no answer. {who} asks.', { n: 1 }), 'Question 1 has no answer. {who} asks.')
})

test('what is gone is one whole sentence, so no English word stands in the middle of an Indonesian one', async () => {
  Object.assign(globalThis, { document: { documentElement: { lang: 'id' } } })
  const { t } = await import('../../client/app/i18n.ts')
  const { message, vars } = gone('This campaign')
  assert.equal(t(message, vars), 'Kampanye ini sudah tidak ada.')
})
