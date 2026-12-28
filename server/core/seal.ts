import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/**
 * Keys for Buffer, YouTube and the others are encrypted before they reach the database. The purpose is bound in,
 * so a sealed Buffer key cannot be moved into another brand's row.
 */
export function seal(key: Buffer, value: string, purpose: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(purpose))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

export function unseal(key: Buffer, sealed: string, purpose: string): string {
  if (!sealed.startsWith('v1.')) throw new Error('Unknown sealed format')
  const raw = Buffer.from(sealed.slice(3), 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
  decipher.setAAD(Buffer.from(purpose))
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}
