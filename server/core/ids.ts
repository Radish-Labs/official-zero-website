import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { LINK_LETTERS } from '../../shared/links.ts'

const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz' // Crockford: no i, l, o, u

export function randomText(length: number): string {
  const bytes = randomBytes(length)
  let out = ''
  for (const b of bytes) out += LETTERS[b & 31]
  return out
}

/** Ids say what they are: po_… post, as_… asset, ca_… campaign. */
export const newId = (prefix: string) => `${prefix}_${randomText(16)}`

/** The short code on a tracking link. Six letters are 887 million combinations; the column is unique as well. */
export function newLinkCode(): string {
  let out = ''
  // Bytes above the last full round are skipped, so every letter is equally likely.
  while (out.length < 6) for (const b of randomBytes(12)) if (b < 248 && out.length < 6) out += LINK_LETTERS[b % 31]
  return out
}

export const newSecret = () => randomBytes(32).toString('base64url')
export const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')

export function sameText(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

/** JSON with sorted keys, so that equal content always gives an equal digest. */
export function canonical(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  return (
    '{' +
    Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
      .join(',') +
    '}'
  )
}
export const digestOf = (value: unknown) => sha256(canonical(value))
