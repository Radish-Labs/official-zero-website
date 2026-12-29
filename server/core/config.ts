import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { BRANDS, type BrandId } from '../../shared/brands.ts'

export type Mode = 'live' | 'local' | 'demo' | 'test'

export type Config = {
  mode: Mode
  /** The address people open, without a slash at the end. */
  origin: string
  /** Private folder for the database, the media and the key. Never inside the web root or a release. */
  home: string
  dbFile: string
  mediaDir: string
  uploadDir: string
  webDir: string
  key: Buffer
  /** Lets the first person set up the dashboard. Empty means setup is closed. */
  setupCode: string
  /** Lets the host's cron job wake the background work. */
  tickToken: string
  /** Website addresses, so staging and the demo can point somewhere else. */
  sites: Record<BrandId, string>
  /** Our own apps at Google and Meta, for live streaming. Without them nobody can connect a channel or a Page. */
  apps: Record<'youtube' | 'facebook', { id: string; secret: string }>
  /** Executive owns orders, costs and spend. Marketing reads them with one token and sends its campaign list with the other. */
  executive: { url: string; readToken: string; writeToken: string }
  /** Executive also knows who works here: one account for all Zero Foods Dashboards. Empty means that Marketing keeps its own sign-in. */
  accountsUrl: string
  /** Test and demo doubles for outside services. Refused in live mode. */
  endpoints: Record<string, string>
  build: string
}

const here = fileURLToPath(import.meta.url)
/** Hostinger builds each release in ~/domains/<site>/hbuilds/… and replaces that folder every time, so data lives in ~ itself. */
const release = here.match(/^(.+?)\/domains\/[^/]+\/(?:hbuilds|nodejs|public_html)\//)

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const origin = (env.APP_ORIGIN || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, '')
  const mode = (env.APP_MODE || (release || origin.startsWith('https://') ? 'live' : 'local')) as Mode
  if (!['live', 'local', 'demo', 'test'].includes(mode)) throw new Error('APP_MODE must be live, local, demo or test')
  if (mode === 'live' && !env.APP_ORIGIN) throw new Error('Set APP_ORIGIN to the address of the dashboard, for example https://marketing.zerofoods.id')
  if (mode === 'live' && !origin.startsWith('https://')) throw new Error('APP_ORIGIN must start with https://')
  const home = resolve(env.APP_HOME || (release ? join(release[1], 'zero-foods-marketing-data') : mode === 'demo' ? '.demo' : '.data'))
  if (mode === 'live') {
    if (!isAbsolute(home)) throw new Error('APP_HOME must be a full path')
    mkdirSync(home, { recursive: true, mode: 0o700 })
    const real = realpathSync(home)
    if (real.split('/').includes('public_html') || real.startsWith(realpathSync(process.cwd()) + '/')) {
      throw new Error('APP_HOME must be a private folder outside the website and outside the release')
    }
  }
  for (const folder of [home, join(home, 'media'), join(home, 'uploads')]) mkdirSync(folder, { recursive: true, mode: 0o700 })
  claimFolder(home, mode === 'live' ? origin : mode)
  const endpoints: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    const match = name.match(/^ENDPOINT_([A-Z0-9_]+)$/)
    if (match && value) endpoints[match[1].toLowerCase()] = value.replace(/\/+$/, '')
  }
  if (mode === 'live' && Object.keys(endpoints).length) throw new Error('ENDPOINT_… settings are for tests and the demo only')
  const executive = (env.EXECUTIVE_URL || '').trim().replace(/\/+$/, '')
  if (mode === 'live' && executive && !executive.startsWith('https://')) throw new Error('EXECUTIVE_URL must start with https://')
  // Executive sends people back to one address only, so a test copy keeps its own sign-in unless somebody says otherwise.
  const accounts = (env.ACCOUNTS_URL || (mode === 'live' && origin === 'https://marketing.zerofoods.id' ? 'https://admin.jenanggemi.com' : '')).trim().replace(/\/+$/, '')
  const accountsUrl = accounts === 'off' ? '' : accounts
  if (mode === 'live' && accountsUrl && !accountsUrl.startsWith('https://')) throw new Error('ACCOUNTS_URL must start with https://, or be off')
  return {
    mode,
    origin,
    home,
    dbFile: join(home, 'marketing.sqlite'),
    mediaDir: join(home, 'media'),
    uploadDir: join(home, 'uploads'),
    webDir: env.APP_WEB || fileURLToPath(new URL('./web/', import.meta.url)),
    key: loadKey(home, env.APP_KEY),
    setupCode: env.SETUP_CODE || '',
    tickToken: env.TICK_TOKEN || '',
    sites: {
      zero: (env.SITE_ZERO || BRANDS.zero.site).replace(/\/+$/, ''),
      'jenang-gemi': (env.SITE_JENANG_GEMI || BRANDS['jenang-gemi'].site).replace(/\/+$/, ''),
      zfit: (env.SITE_ZFIT || env.SITE_ZERO || BRANDS.zfit.site).replace(/\/+$/, ''),
    },
    apps: {
      youtube: { id: env.YOUTUBE_CLIENT_ID || '', secret: env.YOUTUBE_CLIENT_SECRET || '' },
      facebook: { id: env.FACEBOOK_APP_ID || '', secret: env.FACEBOOK_APP_SECRET || '' },
    },
    executive: { url: executive, readToken: (env.EXECUTIVE_READ_TOKEN || '').trim(), writeToken: (env.EXECUTIVE_WRITE_TOKEN || '').trim() },
    accountsUrl,
    endpoints,
    build: env.APP_BUILD || '1.0.0',
  }
}

/** A staging copy that points at the live folder by mistake must stop, not publish. */
function claimFolder(home: string, owner: string) {
  const file = join(home, 'belongs-to')
  if (!existsSync(file)) writeFileSync(file, owner + '\n', { mode: 0o600 })
  const found = readFileSync(file, 'utf8').trim()
  if (found !== owner) throw new Error(`The data folder ${home} belongs to ${found}, not to ${owner}. Give this copy its own APP_HOME`)
}

/** The sealing key comes from APP_KEY, or is made once and kept beside the database. */
function loadKey(home: string, given?: string): Buffer {
  if (given) {
    const key = Buffer.from(given, 'base64')
    if (key.length !== 32) throw new Error('APP_KEY must be 32 bytes in base64')
    return key
  }
  const file = join(home, 'key')
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' })
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')
  if (key.length !== 32) throw new Error('The key file is damaged')
  return key
}
