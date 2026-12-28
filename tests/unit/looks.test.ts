import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BOARD } from '../../shared/posts.ts'
import { STATUS } from '../../client/ui/status.ts'

/** The names and values of one block of the design tokens, with what stands behind a var(). */
const css = readFileSync(new URL('../../client/styles/tokens.css', import.meta.url), 'utf8')
function tokens(selector: string, under: Record<string, string> = {}): Record<string, string> {
  const from = css.indexOf(`${selector} {`)
  assert.ok(from >= 0, `no block ${selector}`)
  const all = { ...under }
  for (const [, name, value] of css.slice(from, css.indexOf('}', from)).matchAll(/--so-([a-z0-9]+): ([^;]+);/g)) all[name!] = value!.replace(/^var\(--so-([a-z0-9]+)\)$/, (_, other) => under[other]!)
  return all
}
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x)
  return (high! + 0.05) / (low! + 0.05)
}

test('small words can be read on every ground, in both themes: at least 4.5 to 1', () => {
  const dark = tokens(":root[data-admin-theme='dark']")
  const day = tokens(":root[data-admin-theme='light']", dark)
  const status = ['red', 'amber', 'mint', 'cyan', 'orange']
  const places = [
    { name: 'dark', set: dark, words: ['ink', 'ink2', 'ink3', ...status], grounds: ['panel', 'card', 'card2'] },
    { name: 'light', set: day, words: ['ink', 'ink2', 'ink3', ...status], grounds: ['panel', 'card', 'card2'] },
    { name: 'the dark frame', set: dark, words: ['fink', 'fink2', ...status], grounds: ['frame', 'fitem'] },
    { name: 'the frame of the light theme', set: tokens(":root[data-admin-theme='light'] .on-frame", day), words: ['ink', 'ink3', ...status], grounds: ['frame', 'fitem'] },
  ]
  const weak = places.flatMap(({ name, set, words, grounds }) => words.flatMap((word) => grounds.map((ground) => ({ what: `${name}: ${word} on ${ground}`, ratio: contrast(set[word]!, set[ground]!) })))).filter(({ ratio }) => !(ratio >= 4.5))
  assert.deepEqual(weak, [])
})

test('every status has its own mark', () => {
  const marks = BOARD.map((board) => `${STATUS[board].tone ?? ''} ${STATUS[board].ring ? 'ring' : 'full'}`)
  assert.equal(new Set(marks).size, BOARD.length, marks.join(', '))
})
