import { DAY } from '../../shared/time.ts'

/**
 * Sent twice, done once. The answer to a change can get lost after the work is done. People then press again, or load the page again and go
 * on with the draft that is still here. What they meant keeps one key until its answer arrives, and the server does the work of a key only
 * once (server/core/once.ts). Other content is something else that they mean, and gets another key.
 */
type Open = { path: string; thing?: string; sign: string; key: string; at: number }
const NAME = 'zfm-unanswered'
const plain = (path: string) => path.split('?')[0]
// For a browser that keeps nothing.
let here: Open[] = []

function read(): Open[] {
  try {
    const kept = JSON.parse(localStorage.getItem(NAME) ?? '[]')
    if (Array.isArray(kept)) here = kept
  } catch {}
  return here.filter((one) => Date.now() - one.at < DAY)
}
function write(list: Open[]) {
  here = list
  try {
    localStorage.setItem(NAME, JSON.stringify(list))
  } catch {}
}

/** Only this short sign of what somebody wrote is kept. It tells the few that are open apart, and protects nothing. */
function signOf(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761)
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677)
    a ^= a >>> 15
    b ^= b >>> 13
  }
  return [text.length, a >>> 0, b >>> 0].map((n) => n.toString(36)).join('-')
}

/** A key that nobody else has. The browser's own way to one only works at https addresses, and the demo on a phone in the same Wi-Fi has none. */
export const freshKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')

export function keyFor(verb: string, path: string, content: string, thing?: string): string {
  const open = read()
  const sign = signOf([verb, path, thing, content].join('\n'))
  const before = open.find((one) => one.sign === sign)
  if (before) return before.key
  const key = freshKey()
  write([...open, { path: plain(path), thing, sign, key, at: Date.now() }])
  return key
}

/**
 * An answer came, so whoever sends the same again means it again. That also goes for what was tried at this address or above it before:
 * somebody who took an order away from a campaign and gives it back means it. A page that saves itself while somebody writes only answers
 * for itself, and not for the copy that they asked for. A draft that waits in this browser has nothing to do with the changes of other
 * posts. It only goes with its own answer, or when something was deleted, because that may have been this very post.
 */
export function answered(verb: string, path: string, thing?: string) {
  const open = read()
  const reaches = (one: Open) => (verb === 'PATCH' ? plain(path) === one.path : plain(path).startsWith(one.path))
  const left = open.filter((one) => !reaches(one) || (one.thing && one.thing !== thing && verb !== 'DELETE'))
  if (left.length < open.length) write(left)
}
