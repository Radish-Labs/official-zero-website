import type { Seed } from './kit.ts'
import type { BrandId } from '../../shared/brands.ts'
import { DAY, HOUR, addDays, dayOf } from '../../shared/time.ts'
import { assignOrder, listOrders } from '../../server/modules/profit/service.ts'
import { shareCampaigns, syncExecutive } from '../../server/modules/profit/sync.ts'

/**
 * Reads four months from the fake Executive, the same way the real app does, and lets people sort out a few orders. The campaigns come
 * from dev/seed/campaigns.ts. Without them (the tests of this part, for example) a short list of the same campaigns takes their place.
 */
type Short = { id: string; brand: BrandId; name: string; status: string; from: number; to: number | null; budget: number | null; roas?: number; links: [key: string, code: string, label: string, placement: string, platform: string, kind?: string][] }
const SHORT: Short[] = [
  { id: 'ca_zero_harbolnas', brand: 'zero', name: 'Harbolnas 12.12', status: 'ended', from: -22, to: -14, budget: 9_000_000, roas: 4, links: [['zero_harbolnas_bio', 'hbn2ca', 'Bio Instagram', 'bio', 'instagram'], ['zero_harbolnas_ttad', 'hba5rx', 'Iklan TikTok: paket tiga', 'ad', 'tiktok'], ['zero_harbolnas_shopee', 'hbp6zu', 'Toko Shopee', 'other', 'shopee', 'marketplace']] },
  { id: 'ca_zero_kopi', brand: 'zero', name: 'Kopi susu tanpa gula', status: 'active', from: -35, to: 12, budget: 12_000_000, roas: 3, links: [['zero_kopi_bio', 'k7m2qd', 'Bio Instagram', 'bio', 'instagram'], ['zero_kopi_ad', 'ka9gtu', 'Iklan Instagram: 8 detik', 'ad', 'instagram'], ['zero_kopi_creator', 'kc5djm', 'Kreator: Dapur Kos Tia', 'creator', 'tiktok']] },
  { id: 'ca_zero_segar', brand: 'zero', name: 'Segar tanpa gula', status: 'active', from: -26, to: 20, budget: 6_000_000, links: [['zero_segar_post', 'sg7hwx', 'Carousel empat rasa', 'post', 'instagram'], ['zero_segar_ad', 'sg9cvz', 'Iklan TikTok: es buah', 'ad', 'tiktok']] },
  { id: 'ca_jg_sarapan', brand: 'jenang-gemi', name: 'Sarapan hangat', status: 'active', from: -44, to: 25, budget: 7_500_000, roas: 3, links: [['jg_sarapan_bio', 'jr3mka', 'Bio Instagram', 'bio', 'instagram'], ['jg_sarapan_ad', 'jr7wpz', 'Iklan Facebook: tiga menit', 'ad', 'facebook']] },
  { id: 'ca_jg_klepon', brand: 'jenang-gemi', name: 'Rasa baru: klepon', status: 'active', from: -27, to: -3, budget: 4_000_000, links: [['jg_klepon_ad', 'jk8nxt', 'Iklan TikTok: klepon', 'ad', 'tiktok'], ['jg_klepon_creator', 'jk3hwb', 'Kreator: Jajan Bareng Bu Yati', 'creator', 'tiktok']] },
  { id: 'ca_jg_jamu', brand: 'jenang-gemi', name: 'Jamu sore hari', status: 'active', from: -16, to: null, budget: 3_000_000, links: [['jg_jamu_post', 'jm4zka', 'Posting: seduh dan tunggu', 'post', 'instagram']] },
  { id: 'ca_zfit_serat', brand: 'zfit', name: '30 hari cukup serat', status: 'active', from: -33, to: 6, budget: 4_000_000, roas: 2.5, links: [['zfit_serat_bio', 'fs2kma', 'Bio Instagram', 'bio', 'instagram'], ['zfit_serat_creator', 'fs6wzd', 'Kreator: Lari Pagi Bagas', 'creator', 'instagram']] },
  { id: 'ca_zfit_gym', brand: 'zfit', name: 'Komunitas gym', status: 'paused', from: -24, to: 36, budget: 1_500_000, links: [['zfit_gym_print', 'fg4bxa', 'Poster di ruang ganti', 'print', '']] },
]
const PREFIX: Record<BrandId, string> = { zero: 'ZERO', 'jenang-gemi': 'JG', zfit: 'ZFIT' }

export function shortCampaigns(kit: Seed) {
  const { db } = kit.app
  const today = dayOf(kit.now)
  const seq: Partial<Record<BrandId, number>> = {}
  db.tx(() => {
    for (const c of SHORT) {
      const n = (seq[c.brand] = (seq[c.brand] ?? 0) + 1)
      const made = kit.now + (c.from - 3) * DAY
      db.run(
        'INSERT INTO campaigns (id, brand_id, seq, code, name, status, starts_on, ends_on, budget, target_roas, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        c.id, c.brand, n, `${PREFIX[c.brand]}-${String(n).padStart(4, '0')}`, c.name, c.status, addDays(today, c.from), c.to === null ? null : addDays(today, c.to), c.budget, c.roas ?? null, JSON.stringify({ type: 'system', id: 'system', name: 'Marketing' }), made, made,
      )
      for (const [key, code, label, placement, platform, kind] of c.links)
        db.run(
          'INSERT INTO links (id, brand_id, campaign_id, code, label, placement, platform, dest_kind, dest_url, utm_source, utm_medium, utm_campaign, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          `li_${key}`, c.brand, c.id, code, label, placement, platform, kind ?? 'url', '/', platform || 'print', placement, c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), '{}', made, made,
        )
    }
  })
}

export async function seed(kit: Seed) {
  const { app } = kit
  if (!app.config.endpoints.executive) return
  if (!app.db.get('SELECT 1 FROM campaigns LIMIT 1')) shortCampaigns(kit)
  await syncExecutive(app, { far: true })
  await shareCampaigns(app)

  // Orders that came through a chat or a live have no link, so a person says where they belong.
  const decide = (brand: BrandId, who: 'manager' | 'creator', campaignId: string | null, note: string, daysAgo: number) => {
    const ctx = kit.ctx(brand, who)
    const to = addDays(dayOf(kit.now), -daysAgo)
    const order = listOrders(ctx, { from: addDays(to, -2), to, kind: 'open', limit: 1 }).items[0]
    if (!order || (campaignId && !app.db.get('SELECT 1 FROM campaigns WHERE id=?', campaignId))) return
    kit.at(Math.min(order.at + 20 * HOUR, kit.now - HOUR), () => assignOrder(kit.ctx(brand, who), order.id, { campaignId, note }))
  }
  decide('zero', 'creator', 'ca_zero_kopi', 'Pembeli bilang lewat chat bahwa ia datang dari live TikTok', 2)
  decide('zero', 'manager', 'ca_zero_segar', 'Memesan di bazar kampus dari kartu yang kami bagikan', 6)
  decide('zero', 'manager', null, 'Pesanan kantor yang rutin setiap bulan', 9)
  decide('jenang-gemi', 'manager', 'ca_jg_sarapan', 'Balasan dari siaran WhatsApp pagi ini', 4)
}
