import { sha256 } from '@noble/hashes/sha2.js'
import { sha1, md5 } from '@noble/hashes/legacy.js'
import { hmac } from '@noble/hashes/hmac.js'
import { gcm } from '@noble/ciphers/aes.js'

const KINDS = { sha256, sha1, md5 }
const bytes = (value, encoding) => (typeof value === 'string' ? Buffer.from(value, encoding) : value)
const given = (out, encoding) => (encoding ? Buffer.from(out).toString(encoding) : Buffer.from(out))

function running(work) {
  const it = {
    update(value, encoding) {
      work.update(bytes(value, encoding))
      return it
    },
    digest: (encoding) => given(work.digest(), encoding),
  }
  return it
}
export const createHash = (kind) => running(KINDS[kind].create())
export const createHmac = (kind, key) => running(hmac.create(KINDS[kind], bytes(key)))

export function randomBytes(size) {
  const out = Buffer.alloc(size)
  crypto.getRandomValues(out)
  return out
}
export const randomInt = (from, to) => from + (randomBytes(4).readUInt32BE(0) % (to - from))
export const randomUUID = () => {
  const b = randomBytes(16)
  b[6] = (b[6] & 15) | 64
  b[8] = (b[8] & 63) | 128
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length')
  let other = 0
  for (let i = 0; i < a.length; i++) other |= a[i] ^ b[i]
  return other === 0
}

/** The people in this page are invented and share one password, so a quick stand-in for the slow and safe one is enough here. */
export function scrypt(password, salt, length, options, done) {
  const key = hmac(sha256, bytes(salt), bytes(password))
  setTimeout(() => (done ?? options)(null, Buffer.from(key).subarray(0, length)))
}

function sealer(key, iv, work) {
  const parts = []
  let extra
  let tag = Buffer.alloc(0)
  const it = {
    setAAD: (value) => ((extra = value), it),
    setAuthTag: (value) => ((tag = value), it),
    getAuthTag: () => tag,
    update: (value, encoding) => (parts.push(Buffer.from(bytes(value, encoding))), Buffer.alloc(0)),
    final() {
      const out = work(gcm(key, iv, extra), Buffer.concat(parts), tag)
      if (out.tag) tag = out.tag
      return out.body
    },
  }
  return it
}
export const createCipheriv = (_kind, key, iv) =>
  sealer(key, iv, (cipher, plain) => {
    const sealed = Buffer.from(cipher.encrypt(plain))
    return { body: sealed.subarray(0, -16), tag: sealed.subarray(-16) }
  })
export const createDecipheriv = (_kind, key, iv) => sealer(key, iv, (cipher, sealed, tag) => ({ body: Buffer.from(cipher.decrypt(Buffer.concat([sealed, tag]))) }))
