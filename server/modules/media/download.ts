import { createWriteStream, readdirSync, rmSync, statSync } from 'node:fs'
import { lookup } from 'node:dns'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { App } from '../../core/app.ts'
import { check, fail, Problem } from '../../core/errors.ts'
import { newId } from '../../core/ids.ts'
import { HOUR } from '../../../shared/time.ts'

/**
 * Fetches one file from an address that an app hands in. The address comes from a chat, so it may point anywhere, also at machines that
 * only this server can reach. That is why every redirect is checked like the first address, and the connection goes to exactly the public
 * address that was checked. A link that somebody wrote must also come from a short list of places.
 */
export const LARGEST_LINK = 100 * 1024 * 1024
const LONGEST = 38_000
const HOPS = 4

const PLACES: { name: string; match: RegExp }[] = [
  { name: 'ChatGPT', match: /^(?:[a-z0-9-]+\.)+oaiusercontent\.com$/ },
  { name: 'Google Drive', match: /^drive\.google\.com$|^drive\.usercontent\.google\.com$|^doc-[a-z0-9-]+-docs\.googleusercontent\.com$/ },
  { name: 'Dropbox', match: /^(?:www\.)?dropbox\.com$|^(?:[a-z0-9]+\.)?dl\.dropboxusercontent\.com$/ },
  { name: 'Canva', match: /^export-download\.canva\.com$/ },
]
export const PLACE_NAMES = PLACES.map((p) => p.name)

/** `chat` is for the files that ChatGPT hands over itself. It does not say from which host they come, so only the network rules hold. */
export type From = 'link' | 'chat'

export function allowedSource(app: Pick<App, 'config'>, text: string, from: From = 'link'): URL {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return fail(400, 'This link does not look right. Start it with https://')
  }
  const own = Object.values(app.config.sites).some((site) => new URL(site).host === url.host.replace(/^www\./, ''))
  check(url.protocol === 'https:' && !url.port && !url.username && !url.password && !isIP(url.hostname.replace(/^\[|\]$/g, '')), 'This link does not look right. Start it with https://')
  if (from === 'chat') return url
  check(own || PLACES.some((p) => p.match.test(url.hostname)), 'Files can come from {places} or the websites of the brands, not from {host}. Send the file with assets_upload_link instead.', 400, { places: PLACE_NAMES.join(', '), host: url.hostname.slice(0, 80) }, 'place')
  return direct(url)
}

/** The address of the page that shows a file becomes the address of the file itself. */
function direct(url: URL): URL {
  const drive = url.hostname === 'drive.google.com' && (url.pathname.match(/^\/file\/d\/([\w-]{10,100})(?:\/|$)/)?.[1] ?? (/^\/(?:open|uc)$/.test(url.pathname) ? url.searchParams.get('id') : null))
  if (drive && /^[\w-]{10,100}$/.test(drive)) return new URL(`https://drive.usercontent.google.com/download?id=${drive}&export=download&confirm=t`)
  if (/(?:^|\.)dropbox\.com$/.test(url.hostname)) url.searchParams.set('dl', '1')
  return url
}

const closed = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) closed.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) closed.addSubnet(net, bits, 'ipv6')
const open6 = new BlockList()
open6.addSubnet('2000::', 3, 'ipv6')

/** Addresses on the open internet, and nothing inside a data centre or on this machine. */
export function isPublic(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) return !closed.check(address, 'ipv4')
  return kind === 6 && open6.check(address, 'ipv6') && !closed.check(address, 'ipv6')
}

/** Looks the name up once, and refuses when any answer is not public. The connection then uses exactly these answers. */
export const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, '', 4)
    if (!found.length || !found.every((one) => isPublic(one.address))) return done(Object.assign(new Error('not a public address'), { code: 'EPRIVATE' }), '', 4)
    if (options.all) return done(null, found as any)
    done(null, found[0].address, found[0].family)
  })
}

function ask(app: App, url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  // In tests and in the demo, dev/fakes/apps.ts plays the other side.
  const fake = app.config.endpoints.apps
  if (!fake && (app.config.mode === 'test' || app.config.mode === 'demo')) throw new Problem(503, 'This copy of the dashboard stays offline.')
  const headers = { 'User-Agent': 'marketing-dashboard', Accept: 'image/*, video/*, application/pdf' }
  return new Promise((done, refuse) => {
    const request = fake
      ? http.get(`${fake}/${url.host}${url.pathname}${url.search}`, { headers, signal }, done)
      : https.get(url, { headers, signal, lookup: publicLookup, agent: false }, done)
    request.on('error', refuse)
  })
}

/** Writes the file to the upload folder and returns where it is. The caller moves it into the library or removes it. */
export async function download(app: App, link: string, from: From = 'link'): Promise<{ file: string; name: string }> {
  tidy(app)
  const signal = AbortSignal.timeout(LONGEST)
  let url = allowedSource(app, link, from)
  // Worth knowing, because nobody documents these hosts.
  if (from === 'chat' && !PLACES[0].match.test(url.hostname)) app.log('info', `file of a chat from ${url.host}`)
  const target = join(app.config.uploadDir, newId('dl'))
  try {
    for (let hop = 0; ; hop++) {
      const answer = await ask(app, url, signal)
      const status = answer.statusCode ?? 0
      if ([301, 302, 303, 307, 308].includes(status) && answer.headers.location) {
        answer.destroy()
        check(hop < HOPS, 'This link leads from one address to the next and never to a file.')
        url = allowedSource(app, new URL(answer.headers.location, url).href, from)
        continue
      }
      if (status !== 200) {
        answer.destroy()
        fail(422, status === 404 || status === 410 ? 'There is no file at this link any more.' : 'This link needs a sign-in, or the place refused it. Share the file with everybody who has the link, or send it with assets_upload_link.', {}, 'file')
      }
      if (/^text\/html/.test(answer.headers['content-type'] ?? '')) {
        answer.destroy()
        fail(422, 'This link shows a page and not a file. Share the file with everybody who has the link, or send it with assets_upload_link.', {}, 'file')
      }
      const tooLarge = () => new Problem(413, 'This file is larger than {mb} MB. Send it with assets_upload_link, or let the person add it to the library.', { mb: LARGEST_LINK / 1048576 }, 'file')
      if (Number(answer.headers['content-length']) > LARGEST_LINK) {
        answer.destroy()
        throw tooLarge()
      }
      let size = 0
      const counter = new Transform({
        transform(part, _, next) {
          size += part.length
          next(size > LARGEST_LINK ? tooLarge() : null, part)
        },
      })
      await pipeline(answer, counter, createWriteStream(target, { mode: 0o600 }), { signal })
      check(size > 0, 'This file is empty.')
      return { file: target, name: nameOf(answer, url) }
    }
  } catch (error) {
    rmSync(target, { force: true })
    if (error instanceof Problem) throw error
    const code = (error as { code?: string }).code
    app.log('error', `file from ${url.host}`, error)
    if (signal.aborted) throw new Problem(504, 'This file takes too long to arrive. Send it with assets_upload_link, or let the person add it to the library.', {}, 'file')
    throw new Problem(502, code === 'EPRIVATE' ? 'This link does not lead to the open internet.' : 'This link did not answer. Try again in a minute, or send the file with assets_upload_link.', {}, 'file')
  }
}

function nameOf(answer: IncomingMessage, url: URL): string {
  const stated = String(answer.headers['content-disposition'] ?? '')
  const long = stated.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  const name = long ? safely(long) : (stated.match(/filename="?([^";]+)"?/i)?.[1] ?? safely(url.pathname.split('/').pop() ?? ''))
  return name.trim() || 'File'
}
const safely = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return ''
  }
}

/** A restart in the middle of a download leaves its part behind. */
function tidy(app: App) {
  for (const name of readdirSync(app.config.uploadDir)) {
    if (!name.startsWith('dl_')) continue
    const file = join(app.config.uploadDir, name)
    if (Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > HOUR) rmSync(file, { force: true })
  }
}
