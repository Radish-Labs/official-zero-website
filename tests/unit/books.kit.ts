import type { Seed } from '../../dev/seed/kit.ts'
import type { BrandId } from '../../shared/brands.ts'
import { at, type Day } from '../../shared/time.ts'

type Part = 'orders' | 'refunds' | 'sales' | 'spend'
const PARTS: Part[] = ['orders', 'refunds', 'sales', 'spend']

/** Invented sales, costs and visits for the tests. They go straight into the tables that Executive and our websites fill. */
export function booksOf(kit: () => Seed) {
  const db = () => kit().app.db
  let made = 0
  return {
    /** A copy of Executive in which every day since `from` was read, the last time just now, or earlier for a part that stopped. */
    executive(from: Day, stopped: Partial<Record<Part, number>> = {}) {
      const read = Object.fromEntries(PARTS.map((part) => [part, { from, at: stopped[part] ?? kit().now }]))
      db().run("INSERT INTO settings (brand_id, name, value, updated_at) VALUES ('', 'executive.coverage', ?, ?) ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value", JSON.stringify(read), kit().now)
    },
    /**
     * A paid order of the website: with one product, or with one of each brand for { zero: 100_000, zfit: 50_000 }. Half of it is product
     * cost, or `costKnown: false` says that Executive has none.
     */
    sold(day: Day, net: number | Partial<Record<BrandId | '', number>>, { campaign = null, link = null, brand = 'zero', costKnown = true }: { campaign?: string | null; link?: string | null; brand?: BrandId; costKnown?: boolean } = {}) {
      const id = `O-${++made}`
      const lines = typeof net === 'number' ? { [brand]: net } : net
      const total = Object.values(lines).reduce((sum, n) => sum + n, 0)
      db().run(
        "INSERT INTO ex_orders (order_id, platform, created_at, paid_at, day, net, customer, campaign_id, link_id, credit, digest, seen_at) VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, 'x', ?)",
        id, brand === 'jenang-gemi' ? 'jenang_gemi_website' : 'zero_website', at(day, '10:00'), at(day, '10:00'), day, total, campaign, link, link ? 'link' : campaign ? 'campaign' : 'none', kit().now,
      )
      for (const [i, [of, part]] of Object.entries(lines).entries())
        db().run("INSERT INTO ex_lines (order_id, line, brand_id, sku, name, quantity, net, cost, packing, variable) VALUES (?, ?, ?, 'Z-1', 'Sirup', 1, ?, ?, 0, 0)", id, i, of, part, costKnown ? Math.round(part / 2) : null)
    },
    /** Money that went into ads, or into something else for a campaign. */
    spent(day: Day, amount: number, campaign: string | null = null, brand: BrandId | '' = 'zero', { kind = 'ads', channel = 'meta', state = 'posted', settled = false }: { kind?: string; channel?: string; state?: string; settled?: boolean } = {}) {
      const id = `C-${++made}`
      db().run(
        "INSERT INTO ex_spend (id, brand_id, day, month, kind, channel, amount, counted, state, counts_on, no_campaign, digest, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', ?)",
        id, brand, day, day.slice(0, 7), kind, channel, amount, state === 'posted' ? 1 : 0, state, day, settled ? 1 : 0, kit().now,
      )
      if (campaign) db().run('INSERT INTO ex_allocations (spend_id, campaign_code, brand_id, campaign_id, amount) SELECT ?, code, brand_id, id, ? FROM campaigns WHERE id=?', id, amount, campaign)
    },
    /** A bill that nobody paid yet. */
    bill(due: Day, amount: number, code: string, brand: BrandId = 'zero') {
      db().run('INSERT INTO ex_committed (id, brand_id, label, amount, due, allocations, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)', `B-${++made}`, brand, 'Kreator', amount, due, JSON.stringify([{ campaign: code, brand, amount }]), kit().now)
    },
    visits(day: Day, code: string, n: number, event = 'visit', brand: BrandId = 'zero') {
      db().run('INSERT INTO site_counts (brand_id, day, link_code, event, page_id, n) VALUES (?, ?, ?, ?, ?, ?)', brand, day, code, event, '', n)
    },
    /** Forgets all of it again. */
    clear() {
      for (const table of ['ex_orders', 'ex_lines', 'ex_refunds', 'ex_sales', 'ex_spend', 'ex_allocations', 'ex_committed', 'ex_gaps', 'site_counts']) db().exec(`DELETE FROM ${table}`)
      db().run("DELETE FROM settings WHERE name LIKE 'executive.%'")
    },
  }
}
