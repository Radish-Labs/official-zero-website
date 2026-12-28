import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { check } from './errors.ts'

const N = 32768
const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key))),
  )

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `s1.${salt.toString('base64url')}.${(await derive(password, salt)).toString('base64url')}`
}

/** Takes the same time for an unknown account, so an answer never tells who has one. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [version, salt, hash] = (stored || '').split('.')
  const known = version === 's1' && !!salt && !!hash
  const key = await derive(password, known ? Buffer.from(salt, 'base64url') : Buffer.alloc(16, 7))
  const expected = known ? Buffer.from(hash, 'base64url') : Buffer.alloc(32)
  return timingSafeEqual(key, expected) && known
}

const COMMON = /^(?:password|qwerty|letmein|welcome|admin(?:istrator)?|rahasia|indonesia|jakarta|zerofoods|jenanggemi|zfit|marketing|iloveyou|sayang|bismillah|1234567890|abc123)[\d!@#._-]*$/

export function checkPassword(password: unknown, login: string): asserts password is string {
  check(typeof password === 'string' && [...password].length >= 10 && password.length <= 200, 'Use a password with at least 10 characters.')
  const flat = password.toLowerCase().replace(/\s/g, '')
  check(
    !COMMON.test(flat) && !/^(.{1,4})\1+$/u.test(flat) && flat !== login.toLowerCase() && !/^\d+$/.test(flat),
    'That password is easy to guess. Try three or four unrelated words.',
  )
}
