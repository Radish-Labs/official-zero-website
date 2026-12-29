import type { IncomingMessage } from 'node:http'
import type { App } from './app.ts'
import type { Actor } from './actor.ts'
import type { Memberships, Role } from '../../shared/access.ts'
import { ROLES } from '../../shared/access.ts'
import { isBrand } from '../../shared/brands.ts'
import { json } from './db.ts'
import { Problem } from './errors.ts'
import { newId, newSecret, sha256 } from './ids.ts'
import { seal, unseal } from './seal.ts'

const LIFE = 30 * 86_400_000
const KNOWN_LIFE = 365 * 86_400_000
const cookieName = (app: App) => (app.config.mode === 'live' ? '__Host-zfm' : 'zfm')

export function membershipsOf(app: App, userId: string): Memberships {
  const out: Memberships = {}
  for (const row of app.db.all<{ brand_id: string; role: string; profit: number }>('SELECT brand_id, role, profit FROM memberships WHERE user_id=?', userId)) {
    if (isBrand(row.brand_id) && ROLES.includes(row.role as Role)) out[row.brand_id] = { role: row.role as Role, profit: !!row.profit }
  }
  return out
}

/** Signs somebody in on this browser. The answer has to carry both cookies: the session, and the note that this browser is known. */
export function openSession(app: App, req: IncomingMessage, userId: string, staff?: { pass: string; until: number }): string[] {
  const token = newSecret()
  const now = app.now()
  // Executive says when a sign-in there ends, so that all dashboards end at the same moment.
  const until = staff?.until ?? now + LIFE
  app.db.run('DELETE FROM sessions WHERE expires_at < ?', now)
  app.db.run(
    'INSERT INTO sessions (id, user_id, device, created_at, seen_at, expires_at, pass, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    sha256(token),
    userId,
    deviceName(String(req.headers['user-agent'] || '')),
    now,
    now,
    until,
    staff ? seal(app.config.key, staff.pass, PASS) : null,
    staff ? now : null,
  )
  app.db.run('UPDATE users SET seen_at=? WHERE id=?', now, userId)
  const before = knownBrowser(app, req)
  const known: KnownBrowser = { id: before?.id ?? newId('br'), users: [userId, ...(before?.users ?? []).filter((id) => id !== userId)].slice(0, 5) }
  return [cookie(app, '', token, Math.floor((until - now) / 1000)), cookie(app, KNOWN, seal(app.config.key, JSON.stringify(known), KNOWN), KNOWN_LIFE / 1000)]
}

/** What the sealed pass in a session is for. */
export const PASS = 'staff-pass'
/** The session that this browser shows, whether it still counts or not. */
export const sessionId = (app: App, req: IncomingMessage) => sha256(cookieValue(app, req, ''))

export const closedCookie = (app: App) => cookie(app, '', '', 0)

/**
 * A browser keeps a sealed note of who has signed in on it. The note opens nothing. It only says that this is no stranger, so wrong
 * passwords that others try elsewhere never keep its own people out.
 */
export type KnownBrowser = { id: string; users: string[] }
const KNOWN = '-known'
export function knownBrowser(app: App, req: IncomingMessage): KnownBrowser | null {
  const sealed = cookieValue(app, req, KNOWN)
  if (!sealed) return null
  try {
    return json<KnownBrowser | null>(unseal(app.config.key, sealed, KNOWN), null)
  } catch {
    return null
  }
}

export function cookie(app: App, kind: string, value: string, seconds: number) {
  const secure = app.config.mode === 'live' ? '; Secure' : ''
  return `${cookieName(app)}${kind}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`
}

export function cookieValue(app: App, req: IncomingMessage, kind: string): string {
  const name = cookieName(app) + kind + '='
  const part = String(req.headers.cookie || '')
    .split(/;\s*/)
    .find((c) => c.startsWith(name))
  return part ? part.slice(name.length) : ''
}

/** The signed-in person, read fresh every time, so taking somebody off a brand works at once. */
export function browserActor(app: App, req: IncomingMessage): Extract<Actor, { type: 'user' }> {
  const token = cookieValue(app, req, '')
  const now = app.now()
  const row = token
    ? app.db.get(
        `SELECT s.id, s.seen_at, s.pass, u.id AS user_id, u.name, u.is_owner FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id=? AND s.expires_at > ? AND u.disabled_at IS NULL`,
        sha256(token),
        now,
      )
    : undefined
  if (!row || !app.staff.counts(!!row.pass)) throw new Problem(401, 'Sign in to continue.', {}, 'signed-out')
  if (now - row.seen_at > 5 * 60_000) {
    app.db.run('UPDATE sessions SET seen_at=? WHERE id=?', now, row.id)
    app.db.run('UPDATE users SET seen_at=? WHERE id=?', now, row.user_id)
  }
  return { type: 'user', id: row.user_id, name: row.name, owner: !!row.is_owner, memberships: membershipsOf(app, row.user_id), sessionId: row.id }
}

export function maybeActor(app: App, req: IncomingMessage) {
  try {
    return browserActor(app, req)
  } catch {
    return null
  }
}

function deviceName(agent: string) {
  const system = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : ''
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : 'Browser'
  return system ? `${browser} · ${system}` : browser
}
