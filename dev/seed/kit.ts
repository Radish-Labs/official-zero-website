import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp, type App } from '../../server/core/app.ts'
import { loadConfig } from '../../server/core/config.ts'
import { hashPassword } from '../../server/core/passwords.ts'
import { addFile, savePreview } from '../../server/modules/media/service.ts'
import { previewImport, saveImport } from '../../server/modules/metrics/import.ts'
import type { Actor } from '../../server/core/actor.ts'
import type { Ctx } from '../../server/core/ctx.ts'
import { SCOPES, type Memberships, type Role } from '../../shared/access.ts'
import { BRANDS, BRAND_IDS, type BrandId } from '../../shared/brands.ts'
import { toCsv } from '../../shared/csv.ts'
import type { Platform } from '../../shared/platforms.ts'
import { DAY } from '../../shared/time.ts'

/**
 * The demo and the tests start here: invented people, accounts and content on the brands' own product photos. Nothing in here comes
 * from a real order, customer or account. Every step goes through the same service functions as the real app.
 */
export const PASSWORD = 'demo-marketing'
type Who = 'owner' | 'manager' | 'approver' | 'creator' | 'viewer' | 'claude' | 'system'

export const PEOPLE: { id: string; login: string; name: string; owner?: boolean; roles: Partial<Record<BrandId, [Role, profit: boolean]>> }[] = [
  { id: 'us_owner', login: 'owner', name: 'Ratna', owner: true, roles: {} },
  { id: 'us_sari', login: 'sari', name: 'Sari', roles: { zero: ['manager', true], zfit: ['manager', true] } },
  { id: 'us_dimas', login: 'dimas', name: 'Dimas', roles: { zero: ['approver', false], zfit: ['approver', false] } },
  { id: 'us_putri', login: 'putri', name: 'Putri', roles: { zero: ['creator', false] } },
  { id: 'us_wulan', login: 'wulan', name: 'Wulan', roles: { 'jenang-gemi': ['manager', true] } },
  { id: 'us_agus', login: 'agus', name: 'Agus', roles: { 'jenang-gemi': ['creator', false] } },
  { id: 'us_rani', login: 'rani', name: 'Rani', roles: { zfit: ['creator', false] } },
]
const FACES: Record<BrandId, Record<Who, string>> = {
  zero: { owner: 'us_owner', manager: 'us_sari', approver: 'us_dimas', creator: 'us_putri', viewer: 'us_putri', claude: 'us_putri', system: '' },
  zfit: { owner: 'us_owner', manager: 'us_sari', approver: 'us_dimas', creator: 'us_rani', viewer: 'us_rani', claude: 'us_rani', system: '' },
  'jenang-gemi': { owner: 'us_owner', manager: 'us_wulan', approver: 'us_wulan', creator: 'us_agus', viewer: 'us_agus', claude: 'us_agus', system: '' },
}
export const ACCOUNTS: { id: string; brand: BrandId; platform: Platform; handle: string; name: string; slots: string[] }[] = [
  { id: 'ac_zero_ig', brand: 'zero', platform: 'instagram', handle: 'zerofoods.demo', name: 'ZERO', slots: ['11:30', '19:00'] },
  { id: 'ac_zero_tt', brand: 'zero', platform: 'tiktok', handle: 'zerofoods.demo', name: 'ZERO', slots: ['12:00', '20:00'] },
  { id: 'ac_zero_fb', brand: 'zero', platform: 'facebook', handle: 'ZERO Foods Demo', name: 'ZERO Foods', slots: ['10:00'] },
  { id: 'ac_zero_yt', brand: 'zero', platform: 'youtube', handle: 'zerofoods.demo', name: 'ZERO', slots: ['17:00'] },
  { id: 'ac_jg_ig', brand: 'jenang-gemi', platform: 'instagram', handle: 'jenanggemi.demo', name: 'Jenang Gemi', slots: ['09:00', '18:30'] },
  { id: 'ac_jg_tt', brand: 'jenang-gemi', platform: 'tiktok', handle: 'jenanggemi.demo', name: 'Jenang Gemi', slots: ['19:30'] },
  { id: 'ac_jg_fb', brand: 'jenang-gemi', platform: 'facebook', handle: 'Jenang Gemi Demo', name: 'Jenang Gemi', slots: ['08:00'] },
  { id: 'ac_jg_sp', brand: 'jenang-gemi', platform: 'shopee', handle: 'jenanggemi_demo', name: 'Jenang Gemi', slots: ['19:00'] },
  { id: 'ac_zfit_ig', brand: 'zfit', platform: 'instagram', handle: 'zfit.demo', name: 'ZFIT', slots: ['07:00', '18:00'] },
  { id: 'ac_zfit_tt', brand: 'zfit', platform: 'tiktok', handle: 'zfit.demo', name: 'ZFIT', slots: ['18:30'] },
]

export type Seed = {
  app: App
  /** The moment at which the demo starts. */
  now: number
  /** Runs something as if it happened at another moment. */
  at<T>(moment: number, run: () => T): T
  ctx(brand: BrandId, who?: Who): Ctx
  /** The id of a demo file, by its name without the ending: asset('zero', 'zero-coffee'). */
  asset(brand: BrandId, name: string): string
  account(brand: BrandId, platform: Platform): string
  /** From now on the app uses the real time. */
  release(): void
  /** Moves the clock of the app ahead, so that a test does not wait for tomorrow. */
  advance(ms: number): void
}

export function actorFor(brand: BrandId, who: Who): Actor {
  if (who === 'system') return { type: 'system', id: 'system', name: 'Marketing' }
  const person = PEOPLE.find((p) => p.id === FACES[brand][who])!
  const memberships: Memberships = Object.fromEntries(Object.entries(person.roles).map(([b, [role, profit]]) => [b, { role, profit }]))
  // Each person has a connection of their own. dev/seed/agents.ts makes them.
  if (who === 'claude') return { type: 'agent', id: 'gr_demo_claude' + (person.id === 'us_putri' ? '' : person.id.slice(2)), name: 'Claude', userId: person.id, userName: person.name, memberships, scopes: SCOPES.map((s) => s.id) }
  return { type: 'user', id: person.id, name: person.name, owner: !!person.owner, memberships, sessionId: 'seed' }
}

/** An app with people, accounts and files, and nothing else. Tests use it with a temporary home. */
export async function openSeed(env: NodeJS.ProcessEnv, now = Date.now()): Promise<Seed> {
  let clock = now
  let ahead = 0
  let fixed = true
  const app = createApp(loadConfig(env), () => (fixed ? clock : Date.now() + ahead))
  const { db } = app
  const password = await hashPassword(PASSWORD)
  const start = now - 120 * DAY
  db.tx(() => {
    for (const p of PEOPLE) {
      db.run('INSERT OR IGNORE INTO users (id, login, name, password, is_owner, created_at) VALUES (?, ?, ?, ?, ?, ?)', p.id, p.login, p.name, password, p.owner ? 1 : 0, start)
      for (const [brand, [role, profit]] of Object.entries(p.roles)) db.run('INSERT OR IGNORE INTO memberships (user_id, brand_id, role, profit, created_at) VALUES (?, ?, ?, ?, ?)', p.id, brand, role, profit ? 1 : 0, start)
    }
    ACCOUNTS.forEach((a, i) =>
      db.run('INSERT OR IGNORE INTO accounts (id, brand_id, platform, handle, name, slots, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', a.id, a.brand, a.platform, a.handle, a.name, JSON.stringify(a.slots), i + 1, start),
    )
  })
  const seed: Seed = {
    app,
    now,
    at(moment, run) {
      const before = clock
      clock = moment
      try {
        return run()
      } finally {
        clock = before
      }
    },
    ctx: (brand, who = 'creator') => app.ctx(actorFor(brand, who), brand),
    asset(brand, name) {
      const row = db.get('SELECT id FROM assets WHERE brand_id=? AND title=?', brand, name)
      if (!row) throw new Error(`No demo file called ${name}`)
      return row.id
    },
    account: (brand, platform) => ACCOUNTS.find((a) => a.brand === brand && a.platform === platform)!.id,
    release: () => void (fixed = false),
    advance: (ms) => void (ahead += ms),
  }
  const folder = fileURLToPath(new URL('../media/', import.meta.url))
  const prefix: Record<BrandId, string> = { zero: 'zero-', 'jenang-gemi': 'jg-', zfit: 'zfit-' }
  for (const brand of BRAND_IDS)
    seed.at(now - 45 * DAY, () => {
      for (const file of readdirSync(folder).filter((f) => f.startsWith(prefix[brand]) && !f.includes('.still.'))) {
        const name = file.replace(/\.\w+$/, '')
        if (db.get('SELECT 1 FROM assets WHERE brand_id=? AND title=?', brand, name)) continue
        const asset = addFile(seed.ctx(brand), join(folder, file), file, { title: name, alt: `${BRANDS[brand].name}: demo picture` }, undefined, true)
        savePreview(seed.ctx(brand), asset.id, 'thumb', readFileSync(join(folder, '../thumbs', name + '.jpg')))
        if (asset.kind === 'video') savePreview(seed.ctx(brand), asset.id, 'poster', readFileSync(join(folder, name + '.still.jpg')))
      }
    })
  return seed
}

/** A manager brings in a file with numbers, looks at it and saves what the dashboard understood by itself. */
export function bring(kit: Seed, brand: BrandId, name: string, rows: (string | number)[][]) {
  const [ctx, file] = [kit.ctx(brand, 'manager'), Buffer.from(toCsv(rows))]
  const { settings, counts } = previewImport(ctx, file, name)
  if (counts.values > counts.same) saveImport(ctx, file, name, settings)
}
