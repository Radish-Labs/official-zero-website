import type { App } from '../../core/app.ts'

/**
 * One request to a platform ends in one of three ways, and they are never mixed up: it said yes (the answer), it said no (Refused),
 * or nobody knows (Unclear). After an unclear answer to a change, the caller looks before it tries again, because the platform
 * may have done it.
 */
export class Refused extends Error {
  /** Our word for it, see words.ts. */
  code: string
  /** The platform's own word, for the log. */
  reason: string
  status: number
  constructor(code: string, reason: string, status = 0) {
    super(`The platform said no: ${reason || code}`)
    this.name = 'Refused'
    this.code = code
    this.reason = reason
    this.status = status
  }
}
export class Unclear extends Error {
  constructor(why: string) {
    super(`No clear answer: ${why}`)
    this.name = 'Unclear'
  }
}

type Place = 'youtube' | 'youtube_analytics' | 'google' | 'google_sign_in' | 'facebook' | 'facebook_sign_in'
const REAL: Record<Place, string> = {
  youtube: 'https://youtube.googleapis.com',
  youtube_analytics: 'https://youtubeanalytics.googleapis.com',
  google: 'https://oauth2.googleapis.com',
  google_sign_in: 'https://accounts.google.com',
  facebook: 'https://graph.facebook.com',
  facebook_sign_in: 'https://www.facebook.com',
}
/** The demo and the tests talk to the stand-ins in dev/fakes and can never reach the real platforms. */
export function placeOf(app: Pick<App, 'config'>, place: Place): string {
  const { endpoints, mode } = app.config
  const own = endpoints[place] ?? (place.startsWith('facebook') ? endpoints.facebook : place.startsWith('google') ? (endpoints.google ?? endpoints.youtube) : endpoints.youtube)
  if (own) return own
  if (mode === 'demo' || mode === 'test') throw new Refused('offline', 'No stand-in for ' + place)
  return REAL[place]
}

export type Ask = {
  place: Place
  path: string
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  query?: Record<string, string | number | undefined>
  token?: string
  json?: unknown
  form?: Record<string, string>
  bytes?: { type: string; body: Buffer }
  timeout?: number
}

/** Addresses can carry secrets, so errors and logs only ever name the path. */
export async function ask(app: App, input: Ask, read: (status: number, body: any) => Refused | Unclear): Promise<any> {
  const url = new URL(placeOf(app, input.place) + input.path)
  for (const [name, value] of Object.entries(input.query ?? {})) if (value !== undefined) url.searchParams.set(name, String(value))
  const headers: Record<string, string> = { Accept: 'application/json' }
  let body: string | Uint8Array<ArrayBuffer> | undefined
  if (input.token) headers.Authorization = `Bearer ${input.token}`
  if (input.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(input.json)
  } else if (input.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = new URLSearchParams(input.form).toString()
  } else if (input.bytes) {
    headers['Content-Type'] = input.bytes.type
    body = new Uint8Array(input.bytes.body)
  }
  const method = input.method ?? 'GET'
  let status: number
  let text: string
  try {
    const response = await fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(input.timeout ?? 10_000) })
    status = response.status
    text = await response.text()
  } catch (error) {
    // The message of a failed fetch can hold the address, so only its kind goes on.
    const name = error instanceof Error ? error.name : 'Error'
    throw new Unclear(`${method} ${input.path} (${name})`)
  }
  if (status === 204) return null
  let data: any
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = undefined
  }
  if (status >= 200 && status < 300) {
    if (data === undefined) throw new Unclear(`${method} ${input.path} (unreadable)`)
    return data
  }
  throw read(status, data ?? null)
}
