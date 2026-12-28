import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error a plain script without types
import { words } from '../../scripts/words.mjs'

const { found, missing, broken } = await words()

test('every text has an Indonesian translation', () => {
  assert.ok(found.size > 400, `only ${found.size} texts were found, so the search itself is broken`)
  assert.deepEqual(missing.map(([key, file]: [string, string]) => `${file}: ${key}`), [])
})

test('a translation uses the same placeholders as the English text', () => {
  assert.deepEqual(broken, [])
})
