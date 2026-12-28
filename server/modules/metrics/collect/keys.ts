import type { App } from '../../../core/app.ts'
import type { Row } from '../../../core/db.ts'
import { unseal } from '../../../core/seal.ts'
import { MINUTE } from '../../../../shared/time.ts'
import { Trouble } from './net.ts'

/**
 * Connections belong to the parts that sign in: publishing keeps the Buffer key, and live keeps the sign-in of YouTube and Facebook.
 * This is the only place where analytics opens such a key. It never writes one.
 */
const PURPOSES = (row: Row) => [`${row.provider}:${row.id}`, `connection:${row.id}`]

type Renew = (app: App, row: Row) => Promise<string>
const renewers = new Map<string, Renew>()
/** Keys of Google end after an hour. The part that did the sign-in says here how to get a fresh one. */
export const renewWith = (provider: string, renew: Renew | null) => void (renew ? renewers.set(provider, renew) : renewers.delete(provider))

export async function tokenOf(app: App, row: Row): Promise<string> {
  const renew = renewers.get(row.provider)
  if (renew) {
    return renew(app, row).catch((error) => {
      // That part has its own words. "auth" means that somebody has to sign in again.
      throw error instanceof Trouble ? error : new Trouble(error?.code === 'auth' ? 'key' : 'silent', error instanceof Error ? error.message : '')
    })
  }
  if (!row.secret) throw new Trouble('key')
  let secret: string | null = null
  for (const purpose of PURPOSES(row)) {
    try {
      secret = unseal(app.config.key, row.secret, purpose)
      break
    } catch {}
  }
  if (!secret) throw new Trouble('key')
  if (!secret.startsWith('{')) return secret
  const kept = JSON.parse(secret) as { access?: string; until?: number | null }
  if (!kept.access || (kept.until && kept.until < app.now() + MINUTE)) throw new Trouble('key', 'ended')
  return kept.access
}
