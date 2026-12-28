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

test('an English text has one translation, not another one in each part', async () => {
  const folder = new URL('../../client/i18n/', import.meta.url)
  const known = new Map<string, [text: string, part: string]>()
  const clashes: string[] = []
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.ts') && name !== 'index.ts'))
    for (const part of Object.values(await import(new URL(file, folder).href)) as Record<string, string>[])
      for (const [english, text] of Object.entries(part)) {
        const other = known.get(english)
        if (other && other[0] !== text) clashes.push(`${english}: “${other[0]}” in ${other[1]}, “${text}” in ${file}`)
        known.set(english, [text, file])
      }
  assert.deepEqual(clashes, [])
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

test('what is gone is one whole sentence, so no English word stands in the middle of an Indonesian one', async () => {
  Object.assign(globalThis, { document: { documentElement: { lang: 'id' } } })
  const { t } = await import('../../client/app/i18n.ts')
  const { message, vars } = gone('This campaign')
  assert.equal(t(message, vars), 'Kampanye ini sudah tidak ada.')
})
