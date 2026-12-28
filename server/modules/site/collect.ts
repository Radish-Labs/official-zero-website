import type { App } from '../../core/app.ts'
import { Reply } from '../../core/http.ts'
import { sha256 } from '../../core/ids.ts'
import { DAY, dayOf } from '../../../shared/time.ts'
import { BRANDS, type BrandId } from '../../../shared/brands.ts'
import { SITE_BRANDS, isSite, type SiteId } from '../../../shared/pages.ts'
import { marks } from '../pages/content.ts'

/**
 * The websites say here that something happened: a visit, a product page, a cart, an order form, a click to a marketplace. We keep one
 * number per day, link and page. The mark of a visit only stops it from counting twice: we keep a digest of it for two days and
 * nothing else. No address, no device, no name and no cookie is stored, and the answer never says whether something was counted.
 */
const EVENTS = ['visit', 'product', 'cart', 'checkout', 'handoff']
const MARKS_KEPT = 2 * DAY
const LARGEST = 4096
const MOST_EVENTS = 10

/** Requests in the current minute, only in memory. One address can be a whole office or the website's own server, so the limit is wide. */
const PER_ADDRESS = 300
const PER_SITE = 6000
type Minute = { at: number; seen: Map<string, number> }
function tooMany(minute: Minute, now: number, key: string, max: number): boolean {
  const at = Math.floor(now / 60_000)
  if (minute.at !== at || minute.seen.size > 20_000) {
    minute.at = at
    minute.seen.clear()
  }
  const n = (minute.seen.get(key) ?? 0) + 1
  minute.seen.set(key, n)
  return n > max
}

export function originsOf(app: Pick<App, 'config'>, site: SiteId): Set<string> {
  const out = new Set<string>()
  for (const brand of SITE_BRANDS[site]) {
    const own = new URL(app.config.sites[brand])
    out.add(own.origin)
    // The same website with and without www. A staging copy only gets its own address.
    if (BRANDS[brand].hosts.includes(own.hostname)) for (const host of BRANDS[brand].hosts) out.add(`https://${host}`)
  }
  return out
}

export function collectRoutes(app: App) {
  const { db } = app
  const minute: Minute = { at: 0, seen: new Map() }
  app.jobs.every(DAY / 4, 'site-marks', () => void db.run('DELETE FROM site_marks WHERE at < ?', app.now() - MARKS_KEPT))

  app.router.post('/api/site/:site/collect', 'public', async ({ params, req, ip, bytes }) => {
    const done = (origin?: string) => new Reply(null, { 'Cache-Control': 'no-store', Vary: 'Origin', ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}) }, 204)
    if (!isSite(params.site)) return done()
    const site = params.site
    const origin = String(req.headers.origin ?? '')
    if (!originsOf(app, site).has(origin)) return done()
    const now = app.now()
    if (tooMany(minute, now, ip, PER_ADDRESS) || tooMany(minute, now, site, PER_SITE)) return done(origin)
    let events: unknown
    try {
      events = JSON.parse((await bytes(LARGEST)).toString('utf8'))?.events
    } catch {
      return done(origin)
    }
    if (!Array.isArray(events) || events.length > MOST_EVENTS) return done(origin)
    db.tx(() => {
      for (const event of events) count(app, site, event, now)
    })
    return done(origin)
  })
}

function count(app: App, site: SiteId, raw: unknown, now: number) {
  if (typeof raw !== 'object' || raw === null) return
  const { event, link = '', page = '', brand = '', mark } = raw as Record<string, unknown>
  if (typeof event !== 'string' || !EVENTS.includes(event)) return
  if (typeof mark !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(mark)) return
  if (typeof link !== 'string' || typeof page !== 'string' || typeof brand !== 'string') return
  const { db } = app
  const brands = SITE_BRANDS[site]

  // Only codes and pages that we know. Anything else still counts as a visit, but not for a campaign.
  const code = /^[0-9a-z]{4,12}$/.test(link) && db.get(`SELECT 1 FROM links WHERE code=? AND brand_id IN (${marks(brands)})`, link, ...brands) ? link : ''
  const place = /^(landing|article)\/([a-z0-9-]{1,120})$/.exec(page)
  const known = place && db.get('SELECT id, brand_id FROM pages WHERE site=? AND kind=? AND slug=? AND first_live_at IS NOT NULL ORDER BY live_revision IS NULL, archived_at IS NOT NULL LIMIT 1', site, place[1], place[2])
  const owner = brands.includes(brand as BrandId) ? brand : (known?.brand_id ?? brands[0])
  const id = sha256([site, mark, event, code, known?.id ?? '', owner].join('|'))
  if (!db.run('INSERT OR IGNORE INTO site_marks (id, at) VALUES (?, ?)', id, now)) return
  db.run(
    'INSERT INTO site_counts (brand_id, day, link_code, event, page_id, n) VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT (brand_id, day, link_code, event, page_id) DO UPDATE SET n = n + 1',
    owner,
    dayOf(now),
    code,
    event,
    known?.id ?? '',
  )
}
