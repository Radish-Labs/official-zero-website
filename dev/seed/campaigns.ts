import { bring, type Seed } from './kit.ts'
import type { BrandId } from '../../shared/brands.ts'
import type { Platform } from '../../shared/platforms.ts'
import type { Goal, Placement } from '../../shared/campaigns.ts'
import { DAY, HOUR, addDays, at, dayOf, weekday, type Day } from '../../shared/time.ts'
import * as campaigns from '../../server/modules/campaigns/service.ts'
import { campaignRow } from '../../server/modules/campaigns/facade.ts'

/**
 * Twelve invented campaigns in every state, each with the links it is shared with, and what the websites counted for each link in the
 * last 60 days. The ids and codes are fixed, so that the seeds of posts, orders and results can point at them.
 */
export const CAMPAIGN = {
  zeroHarbolnas: 'ca_zero_harbolnas',
  zeroKopi: 'ca_zero_kopi',
  zeroSegar: 'ca_zero_segar',
  zeroMini: 'ca_zero_mini',
  zeroRamadan: 'ca_zero_ramadan',
  jgSarapan: 'ca_jg_sarapan',
  jgKlepon: 'ca_jg_klepon',
  jgJamu: 'ca_jg_jamu',
  jgHampers: 'ca_jg_hampers',
  zfitSerat: 'ca_zfit_serat',
  zfitGym: 'ca_zfit_gym',
  zfitAcv: 'ca_zfit_acv',
} as const

/** The id of a link is li_ and its key, for example li_zero_kopi_bio. */
export const LINK_CODE = {
  zero_harbolnas_bio: 'hbn2ca', zero_harbolnas_story: 'hbs4kd', zero_harbolnas_live: 'hbt7mv', zero_harbolnas_ttad: 'hba5rx', zero_harbolnas_fbad: 'hbf8qe', zero_harbolnas_email: 'hbe3wn', zero_harbolnas_shopee: 'hbp6zu', zero_harbolnas_tokopedia: 'hbk9yt',
  zero_kopi_bio: 'k7m2qd', zero_kopi_story: 'ks4vnb', zero_kopi_ttbio: 'kt8xra', zero_kopi_fb: 'kf3weh', zero_kopi_short: 'ky6pzc', zero_kopi_ad: 'ka9gtu', zero_kopi_creator: 'kc5djm', zero_kopi_shopee: 'kh2fsy',
  zero_segar_story: 'sg4rkb', zero_segar_post: 'sg7hwx', zero_segar_video: 'sg2nqe', zero_segar_ad: 'sg9cvz', zero_segar_wa: 'sg5tyu', zero_segar_print: 'sg8mjd',
  zero_mini_bio: 'mn3kxa', zero_mini_story: 'mn6hrb', zero_mini_ttbio: 'mn9wtc', zero_mini_fb: 'mn4qve', zero_mini_creator: 'mn7zps',
  zero_ramadan_bio: 'rm2xhk', zero_ramadan_wa: 'rm5bqn', zero_ramadan_email: 'rm8tcw',
  jg_sarapan_bio: 'jr3mka', jg_sarapan_story: 'jr6xhe', jg_sarapan_ttbio: 'jr9bvt', jg_sarapan_fb: 'jr4qnc', jg_sarapan_ad: 'jr7wpz', jg_sarapan_shopee: 'jr2ydu',
  jg_klepon_story: 'jk5cra', jg_klepon_ad: 'jk8nxt', jg_klepon_creator: 'jk3hwb', jg_klepon_shopee: 'jk6vqm',
  jg_jamu_post: 'jm4zka', jg_jamu_video: 'jm7bte', jg_jamu_wa: 'jm2xrn', jg_jamu_broadcast: 'jm9hcu', jg_jamu_fb: 'jm5wqd',
  jg_hampers_bio: 'jh3nva', jg_hampers_wa: 'jh6rxc', jg_hampers_email: 'jh9tbk',
  zfit_serat_bio: 'fs2kma', zfit_serat_story: 'fs5xhb', zfit_serat_ttbio: 'fs8rvc', zfit_serat_ad: 'fs3qtn', zfit_serat_creator: 'fs6wzd',
  zfit_gym_print: 'fg4bxa', zfit_gym_wa: 'fg7hne', zfit_gym_coach: 'fg2vrk',
  zfit_acv_post: 'fa5cmb', zfit_acv_video: 'fa8xtd', zfit_acv_ad: 'fa3hqr', zfit_acv_shopee: 'fa6nvw', zfit_acv_story: 'fa9kze',
} as const
export type LinkKey = keyof typeof LINK_CODE
export const linkId = (key: LinkKey) => `li_${key}`

type To = { shop: string } | { wa: string; text: string } | { path: string } | { page: string }
type LinkPlan = {
  key: LinkKey
  label: string
  on: Placement
  account?: Platform
  platform?: Platform
  file?: string
  to?: To
  budget?: number
  /** Visits (or clicks to a shop or chat) on an average day, and the share of visits that put something in the cart. */
  day?: number
  cart?: number
  off?: boolean
}
type Plan = {
  id: string
  brand: BrandId
  name: string
  goal: Goal
  brief: string
  /** Days from today. */
  made: number
  from: number | null
  to: number | null
  budget: number | null
  roas?: number
  /** What happened to it, in order. */
  steps?: { day: number; to: 'active' | 'paused' | 'ended'; who?: 'creator' | 'manager' }[]
  landing: To
  links: LinkPlan[]
  /** Results per day that an ad account claims: impressions, clicks, orders, value of one order. */
  ads?: { shown: number; clicks: number; orders: number; value: number }
}

const SHOP = { zero: 'https://shopee.co.id/contoh-zero', tokopedia: 'https://www.tokopedia.com/contoh-zero/sirup-tanpa-gula', jg: 'https://shopee.co.id/contoh-jenang-gemi', zfit: 'https://shopee.co.id/contoh-zfit' }

export const PLANS: Plan[] = [
  {
    id: CAMPAIGN.zeroHarbolnas, brand: 'zero', name: 'Harbolnas 12.12', goal: 'sales', made: -44, from: -22, to: -14, budget: 9_000_000, roas: 4,
    brief: 'Paket tiga botol dengan harga khusus selama sembilan hari. Puncaknya tanggal 12.',
    steps: [{ day: -22, to: 'active' }, { day: -14, to: 'ended', who: 'manager' }],
    landing: { page: 'paket' },
    links: [
      { key: 'zero_harbolnas_bio', label: 'Bio Instagram', on: 'bio', account: 'instagram', day: 46, cart: 0.085 },
      { key: 'zero_harbolnas_story', label: 'Story hitung mundur', on: 'story', account: 'instagram', file: 'zero-group', day: 38, cart: 0.06 },
      { key: 'zero_harbolnas_live', label: 'Live TikTok 12.12', on: 'live', account: 'tiktok', day: 22, cart: 0.04 },
      { key: 'zero_harbolnas_ttad', label: 'Iklan TikTok: paket tiga', on: 'ad', account: 'tiktok', file: 'zero-reel-2', budget: 4_000_000, day: 172, cart: 0.105 },
      { key: 'zero_harbolnas_fbad', label: 'Iklan Facebook: paket tiga', on: 'ad', account: 'facebook', file: 'zero-slide-1', budget: 3_500_000, day: 74, cart: 0.085 },
      { key: 'zero_harbolnas_email', label: 'Email pelanggan lama', on: 'email', day: 34, cart: 0.27 },
      { key: 'zero_harbolnas_shopee', label: 'Toko Shopee', on: 'other', to: { shop: SHOP.zero }, day: 33 },
      { key: 'zero_harbolnas_tokopedia', label: 'Toko Tokopedia', on: 'other', to: { shop: SHOP.tokopedia }, day: 12 },
    ],
    ads: { shown: 21_400, clicks: 171, orders: 7.4, value: 118_000 },
  },
  {
    id: CAMPAIGN.zeroKopi, brand: 'zero', name: 'Kopi susu tanpa gula', goal: 'sales', made: -39, from: -35, to: 12, budget: 12_000_000, roas: 3,
    brief: 'Untuk orang yang minum kopi setiap hari dan ingin mengurangi gula. Tunjukkan satu gelas, satu botol, delapan detik.',
    steps: [{ day: -35, to: 'active' }],
    landing: { page: 'kopi' },
    links: [
      { key: 'zero_kopi_bio', label: 'Bio Instagram', on: 'bio', account: 'instagram', day: 52, cart: 0.115 },
      { key: 'zero_kopi_story', label: 'Story: es kopi susu', on: 'story', account: 'instagram', file: 'zero-coffee', day: 17, cart: 0.07 },
      { key: 'zero_kopi_ttbio', label: 'Bio TikTok', on: 'bio', account: 'tiktok', day: 24, cart: 0.035 },
      { key: 'zero_kopi_fb', label: 'Posting Facebook', on: 'post', account: 'facebook', file: 'zero-coffee', day: 14, cart: 0.115 },
      { key: 'zero_kopi_short', label: 'Deskripsi YouTube Shorts', on: 'post', account: 'youtube', file: 'zero-reel', day: 6, cart: 0.05 },
      { key: 'zero_kopi_ad', label: 'Iklan Instagram: 8 detik', on: 'ad', account: 'instagram', file: 'zero-reel', budget: 8_000_000, day: 72, cart: 0.045 },
      { key: 'zero_kopi_creator', label: 'Kreator: Dapur Kos Tia', on: 'creator', platform: 'tiktok', budget: 1_500_000, day: 18, cart: 0.12 },
      { key: 'zero_kopi_shopee', label: 'Tombol Shopee di halaman', on: 'other', to: { shop: SHOP.zero }, day: 13 },
    ],
    ads: { shown: 11_900, clicks: 88, orders: 3.1, value: 104_000 },
  },
  {
    id: CAMPAIGN.zeroSegar, brand: 'zero', name: 'Segar tanpa gula', goal: 'traffic', made: -30, from: -26, to: 20, budget: 6_000_000,
    brief: 'Rasa buah untuk es, soda dan mocktail. Warna cerah, siang hari, bersama teman.',
    steps: [{ day: -26, to: 'active' }],
    landing: { path: '/products/' },
    links: [
      { key: 'zero_segar_story', label: 'Story: tebak rasa', on: 'story', account: 'instagram', file: 'zero-fruit', day: 17, cart: 0.07 },
      { key: 'zero_segar_post', label: 'Carousel empat rasa', on: 'post', account: 'instagram', file: 'zero-slide-1', day: 10, cart: 0.07 },
      { key: 'zero_segar_video', label: 'Video: es buah stroberi', on: 'post', account: 'tiktok', file: 'zero-reel-2', day: 29, cart: 0.08 },
      { key: 'zero_segar_ad', label: 'Iklan TikTok: es buah', on: 'ad', account: 'tiktok', file: 'zero-reel-2', budget: 4_000_000, day: 58, cart: 0.008 },
      { key: 'zero_segar_wa', label: 'Pesan lewat WhatsApp', on: 'whatsapp', to: { wa: '081200000011', text: 'Halo ZERO, saya mau tanya soal sirup rasa buah.' }, day: 5 },
      { key: 'zero_segar_print', label: 'Kartu di bazar kampus', on: 'print', day: 4, cart: 0.16 },
    ],
    ads: { shown: 13_800, clicks: 69, orders: 1.9, value: 92_000 },
  },
  {
    id: CAMPAIGN.zeroMini, brand: 'zero', name: 'Peluncuran ZERO Mini', goal: 'launch', made: -9, from: 3, to: 31, budget: 15_000_000, roas: 2.5,
    brief: 'Botol kecil untuk tas dan meja kantor. Teaser tiga hari, lalu peluncuran di semua akun pada hari yang sama.',
    steps: [{ day: -2, to: 'active', who: 'manager' }],
    landing: { page: 'mini' },
    links: [
      { key: 'zero_mini_bio', label: 'Bio Instagram', on: 'bio', account: 'instagram' },
      { key: 'zero_mini_story', label: 'Story: muat di tas', on: 'story', account: 'instagram', file: 'zero-mini' },
      { key: 'zero_mini_ttbio', label: 'Bio TikTok', on: 'bio', account: 'tiktok' },
      { key: 'zero_mini_fb', label: 'Posting Facebook', on: 'post', account: 'facebook', file: 'zero-mini' },
      { key: 'zero_mini_creator', label: 'Kreator: Meja Kantor Rara', on: 'creator', platform: 'instagram', budget: 2_500_000 },
    ],
  },
  {
    id: CAMPAIGN.zeroRamadan, brand: 'zero', name: 'Ramadan tanpa gula', goal: 'sales', made: -3, from: 42, to: 71, budget: 25_000_000, roas: 3.5,
    brief: 'Ide takjil dan sahur untuk keluarga. Paket isi empat dikirim sebelum minggu pertama.',
    landing: { path: '/' },
    links: [
      { key: 'zero_ramadan_bio', label: 'Bio Instagram', on: 'bio', account: 'instagram' },
      { key: 'zero_ramadan_wa', label: 'Pesan paket lewat WhatsApp', on: 'whatsapp', to: { wa: '081200000011', text: 'Halo ZERO, saya mau pesan paket Ramadan.' } },
      { key: 'zero_ramadan_email', label: 'Email pelanggan lama', on: 'email' },
    ],
  },
  {
    id: CAMPAIGN.jgSarapan, brand: 'jenang-gemi', name: 'Sarapan hangat', goal: 'sales', made: -48, from: -44, to: 25, budget: 7_500_000, roas: 3,
    brief: 'Bubur yang siap dalam tiga menit, untuk pagi yang sibuk. Bahasa yang akrab, seperti di meja makan rumah.',
    steps: [{ day: -44, to: 'active' }],
    landing: { page: 'sarapan' },
    links: [
      { key: 'jg_sarapan_bio', label: 'Bio Instagram', on: 'bio', account: 'instagram', day: 55, cart: 0.125 },
      { key: 'jg_sarapan_story', label: 'Story: semangkuk pagi', on: 'story', account: 'instagram', file: 'jg-bowl', day: 18, cart: 0.115 },
      { key: 'jg_sarapan_ttbio', label: 'Bio TikTok', on: 'bio', account: 'tiktok', day: 15, cart: 0.04 },
      { key: 'jg_sarapan_fb', label: 'Posting Facebook', on: 'post', account: 'facebook', file: 'jg-bowls', day: 31, cart: 0.13 },
      { key: 'jg_sarapan_ad', label: 'Iklan Facebook: tiga menit', on: 'ad', account: 'facebook', file: 'jg-banner', budget: 5_000_000, day: 52, cart: 0.024 },
      { key: 'jg_sarapan_shopee', label: 'Live Shopee', on: 'live', account: 'shopee', to: { shop: SHOP.jg }, day: 16 },
    ],
    ads: { shown: 7_600, clicks: 57, orders: 2.4, value: 86_000 },
  },
  {
    id: CAMPAIGN.jgKlepon, brand: 'jenang-gemi', name: 'Rasa baru: klepon', goal: 'launch', made: -31, from: -27, to: -3, budget: 4_000_000,
    brief: 'Pandan dan gula aren dalam satu mangkuk. Ajak orang bercerita tentang jajanan masa kecil.',
    steps: [{ day: -27, to: 'active' }],
    landing: { page: 'klepon' },
    links: [
      { key: 'jg_klepon_story', label: 'Story: tebak rasa baru', on: 'story', account: 'instagram', file: 'jg-klepon', day: 15, cart: 0.08 },
      { key: 'jg_klepon_ad', label: 'Iklan TikTok: klepon', on: 'ad', account: 'tiktok', file: 'jg-reel', budget: 2_500_000, day: 37, cart: 0.011 },
      { key: 'jg_klepon_creator', label: 'Kreator: Jajan Bareng Bu Yati', on: 'creator', platform: 'tiktok', budget: 1_000_000, day: 27, cart: 0.125 },
      { key: 'jg_klepon_shopee', label: 'Toko Shopee', on: 'other', to: { shop: SHOP.jg }, day: 9 },
    ],
    ads: { shown: 8_900, clicks: 44, orders: 1.6, value: 79_000 },
  },
  {
    id: CAMPAIGN.jgJamu, brand: 'jenang-gemi', name: 'Jamu sore hari', goal: 'awareness', made: -20, from: -16, to: null, budget: 3_000_000,
    brief: 'Kebiasaan kecil setelah pulang kerja. Banyak orang bertanya dulu, jadi arahkan ke WhatsApp.',
    steps: [{ day: -16, to: 'active' }],
    landing: { path: '/produk/jamu/' },
    links: [
      { key: 'jg_jamu_post', label: 'Posting: seduh dan tunggu', on: 'post', account: 'instagram', file: 'jg-jamu-pour', day: 22, cart: 0.12 },
      { key: 'jg_jamu_video', label: 'Video TikTok', on: 'post', account: 'tiktok', file: 'jg-reel', day: 13, cart: 0.075 },
      { key: 'jg_jamu_wa', label: 'Tanya lewat WhatsApp', on: 'whatsapp', to: { wa: '081200000022', text: 'Halo Jenang Gemi, saya mau tanya soal jamu.' }, day: 8 },
      { key: 'jg_jamu_broadcast', label: 'Siaran WhatsApp pelanggan', on: 'whatsapp', day: 5, cart: 0.2 },
      { key: 'jg_jamu_fb', label: 'Posting Facebook', on: 'post', account: 'facebook', file: 'jg-jamu', day: 11, cart: 0.1 },
    ],
  },
  {
    id: CAMPAIGN.jgHampers, brand: 'jenang-gemi', name: 'Hampers Lebaran', goal: 'sales', made: -4, from: 49, to: 70, budget: 10_000_000,
    brief: 'Kotak hadiah untuk kantor dan keluarga. Pesanan besar dibuka dua minggu lebih awal.',
    landing: { path: '/' },
    links: [
      { key: 'jg_hampers_bio', label: 'Bio Instagram', on: 'bio', account: 'instagram', file: 'jg-box' },
      { key: 'jg_hampers_wa', label: 'Pesanan kantor lewat WhatsApp', on: 'whatsapp', to: { wa: '081200000022', text: 'Halo Jenang Gemi, saya mau pesan hampers untuk kantor.' } },
      { key: 'jg_hampers_email', label: 'Email pelanggan kantor', on: 'email' },
    ],
  },
  {
    id: CAMPAIGN.zfitSerat, brand: 'zfit', name: '30 hari cukup serat', goal: 'sales', made: -37, from: -33, to: 6, budget: 5_500_000, roas: 2.5,
    brief: 'Satu sendok setiap pagi selama 30 hari. Ajak orang mencatat, jangan menjanjikan hasil.',
    steps: [{ day: -33, to: 'active' }],
    landing: { page: 'serat' },
    links: [
      { key: 'zfit_serat_bio', label: 'Bio Instagram', on: 'bio', account: 'instagram', day: 31, cart: 0.12 },
      { key: 'zfit_serat_story', label: 'Story: hari ke-1', on: 'story', account: 'instagram', file: 'zfit-fiber-1', day: 12, cart: 0.085 },
      { key: 'zfit_serat_ttbio', label: 'Bio TikTok', on: 'bio', account: 'tiktok', day: 10, cart: 0.03 },
      { key: 'zfit_serat_ad', label: 'Iklan Instagram: satu sendok', on: 'ad', account: 'instagram', file: 'zfit-reel', budget: 3_000_000, day: 41, cart: 0.042 },
      { key: 'zfit_serat_creator', label: 'Kreator: Lari Pagi Bagas', on: 'creator', platform: 'instagram', budget: 1_000_000, day: 8, cart: 0.075 },
    ],
    ads: { shown: 6_300, clicks: 49, orders: 1.8, value: 121_000 },
  },
  {
    id: CAMPAIGN.zfitGym, brand: 'zfit', name: 'Komunitas gym', goal: 'awareness', made: -28, from: -24, to: 36, budget: 3_500_000,
    brief: 'Poster dengan kode QR di lima gym. Berhenti sebentar sampai stok contoh datang.',
    steps: [{ day: -24, to: 'active' }, { day: -5, to: 'paused' }],
    landing: { page: 'serat' },
    links: [
      { key: 'zfit_gym_print', label: 'Poster di ruang ganti', on: 'print', day: 4, cart: 0.15 },
      { key: 'zfit_gym_wa', label: 'Minta contoh lewat WhatsApp', on: 'whatsapp', to: { wa: '081200000033', text: 'Halo ZFIT, saya mau minta contoh untuk gym kami.' }, day: 2 },
      { key: 'zfit_gym_coach', label: 'Kreator: Coach Dimas R.', on: 'creator', platform: 'instagram', day: 14, cart: 0.12 },
    ],
  },
  {
    id: CAMPAIGN.zfitAcv, brand: 'zfit', name: 'Kenalan dengan ZFIT ACV', goal: 'launch', made: -17, from: -13, to: 30, budget: 5_000_000,
    brief: 'Jelaskan rasanya dan cara minumnya. Satu tutup botol dalam segelas air dingin.',
    steps: [{ day: -13, to: 'active' }],
    landing: { path: '/products/zfit-acv/' },
    links: [
      { key: 'zfit_acv_post', label: 'Carousel: cara minum', on: 'post', account: 'instagram', file: 'zfit-acvs-1', day: 12, cart: 0.055 },
      { key: 'zfit_acv_video', label: 'Video TikTok', on: 'post', account: 'tiktok', file: 'zfit-reel', day: 14, cart: 0.03 },
      { key: 'zfit_acv_ad', label: 'Iklan Instagram: percobaan', on: 'ad', account: 'instagram', file: 'zfit-acvs-2', budget: 2_000_000, day: 27, cart: 0.1, off: true },
      { key: 'zfit_acv_shopee', label: 'Toko Shopee', on: 'other', to: { shop: SHOP.zfit }, day: 8 },
      { key: 'zfit_acv_story', label: 'Story: tanya jawab', on: 'story', account: 'instagram', file: 'zfit-acvs-3', to: { page: 'acv' }, day: 6, cart: 0.03 },
    ],
  },
]

/** The same numbers every time: a small generator that starts from the code of the link. */
function dice(text: string) {
  let state = 2166136261
  for (const c of text) state = Math.imul(state ^ c.charCodeAt(0), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), 1 | state)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}
/** Spreads a daily average over whole numbers without losing the rest, so that small shops do not round to nothing. */
const spread = () => {
  let rest = 0
  return (amount: number, most = Infinity) => {
    rest += amount
    const n = Math.min(most, Math.floor(rest))
    rest -= n
    return n
  }
}

export async function seed(kit: Seed) {
  const { db } = kit.app
  const today = dayOf(kit.now)
  const moment = (day: number, clock: string) => at(addDays(today, day), clock)
  const page = (brand: BrandId, word: string): string | null =>
    db.get<{ id: string }>("SELECT id FROM pages WHERE brand_id=? AND kind='landing' AND archived_at IS NULL AND instr(lower(slug || ' ' || title), ?) > 0 ORDER BY live_revision IS NULL, id LIMIT 1", brand, word)?.id ?? null

  const place = (brand: BrandId, to: To): campaigns.Destination => {
    if ('shop' in to) return { kind: 'marketplace', url: to.shop }
    if ('wa' in to) return { kind: 'whatsapp', phone: to.wa, message: to.text }
    if ('path' in to) return { kind: 'url', url: to.path }
    const id = page(brand, to.page)
    return id ? { kind: 'page', pageId: id } : { kind: 'url', url: '/' }
  }

  for (const plan of [...PLANS].sort((a, b) => a.made - b.made)) {
    if (db.get('SELECT 1 FROM campaigns WHERE id=?', plan.id)) continue
    const links = plan.links.map(
      (l): campaigns.NewLink => ({
        label: l.label,
        placement: l.on,
        platform: l.platform,
        accountId: l.account ? kit.account(plan.brand, l.account) : null,
        assetId: l.file ? kit.asset(plan.brand, l.file) : null,
        to: l.to ? place(plan.brand, l.to) : undefined,
        budget: l.budget ?? null,
      }),
    )
    const fixed = plan.links.map((l) => ({ id: linkId(l.key), code: LINK_CODE[l.key] }))
    const day = (n: number | null) => (n === null ? null : addDays(today, n))
    const base = { name: plan.name, goal: plan.goal, brief: plan.brief, startsOn: day(plan.from), endsOn: day(plan.to), targetRoas: plan.roas ?? null, landing: place(plan.brand, plan.landing) }
    // Most links came with the campaign. The last one was added later, once by Claude.
    const later = plan.links.length > 4 ? 1 : 0
    kit.at(moment(plan.made, '10:12'), () =>
      campaigns.createCampaign(kit.ctx(plan.brand, 'creator'), { ...base, budget: plan.brand === 'zfit' && plan.budget ? plan.budget - 500_000 : plan.budget, links: links.slice(0, links.length - later) }, { id: plan.id, links: fixed.slice(0, links.length - later) }),
    )
    if (later) kit.at(Math.min(moment(plan.made + 1, '14:40'), kit.now - 3 * HOUR), () => campaigns.createLinks(kit.ctx(plan.brand, plan.id === CAMPAIGN.zeroKopi || plan.id === CAMPAIGN.jgSarapan ? 'claude' : 'creator'), plan.id, { links: links.slice(-1) }, fixed.slice(-1)))
    const version = () => campaignRow(kit.ctx(plan.brand), plan.id).version
    if (plan.brand === 'zfit') kit.at(moment(plan.made + 2, '09:05'), () => campaigns.changeCampaign(kit.ctx(plan.brand, 'manager'), plan.id, { version: version(), budget: plan.budget }))
    for (const step of plan.steps ?? []) kit.at(moment(step.day, step.to === 'active' ? '08:30' : '17:45'), () => campaigns.setStatus(kit.ctx(plan.brand, step.who ?? 'creator'), plan.id, { version: version(), status: step.to }))
    for (const l of plan.links.filter((one) => one.off))
      kit.at(moment(-4, '16:20'), () => campaigns.changeLink(kit.ctx(plan.brand, 'manager'), linkId(l.key), { version: 1, active: false }))
  }
  countVisits(kit, today)
  claimResults(kit, today)
}

/** What the two websites counted. Some visitors never touched a link; they are counted without a code. */
function countVisits(kit: Seed, today: Day) {
  const { db } = kit.app
  const add = (brand: BrandId, day: Day, code: string, event: string, page: string, n: number) =>
    n > 0 && db.run('INSERT INTO site_counts (brand_id, day, link_code, event, page_id, n) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET n=excluded.n', brand, day, code, event, page, n)
  const gone = (kit.now - at(today)) / DAY
  const busy = (day: Day) => [0.92, 0.9, 0.95, 1, 1.05, 1.12, 1.1][weekday(day)]
  db.tx(() => {
    for (const plan of PLANS) {
      const started = plan.steps?.find((s) => s.to === 'active')
      if (!started || plan.from === null || plan.from > 0) continue
      const stopped = plan.steps?.find((s) => s.to !== 'active')?.day ?? 1
      for (const link of plan.links) {
        if (!link.day) continue
        const row = db.get('SELECT dest_kind, page_id FROM links WHERE id=?', linkId(link.key))!
        const roll = dice(LINK_CODE[link.key])
        const [visits, products, carts, checkouts] = [spread(), spread(), spread(), spread()]
        const last = link.off ? -4 : Math.min(0, stopped + 6)
        for (let n = Math.max(-59, plan.from); n <= last; n++) {
          const day = addDays(today, n)
          const age = n - plan.from
          // A slow first day, a good first week, then a steady level. The great sale peaks on its big day, and what has ended fades out.
          const shape = plan.id === CAMPAIGN.zeroHarbolnas ? [0.7, 0.8, 0.9, 0.9, 1, 1.5, 2.6, 1.4, 0.6][age] ?? 0.1 : age === 0 ? 0.6 : age < 7 ? 1.2 : 0.96
          const fading = n > stopped || (plan.to !== null && n > plan.to) ? 0.14 : 1
          const level = link.day * busy(day) * shape * fading * (0.72 + roll() * 0.56) * (n === 0 ? gone : 1)
          const code = LINK_CODE[link.key]
          if (row.dest_kind === 'marketplace' || row.dest_kind === 'whatsapp') {
            add(plan.brand, day, code, 'handoff', '', visits(level))
            continue
          }
          const came = visits(level)
          const looked = products(came * (0.5 + roll() * 0.16), came)
          const put = carts(came * link.cart! * (0.8 + roll() * 0.4), looked)
          const sent = checkouts(put * (0.36 + roll() * 0.16), put)
          for (const [event, count] of [['visit', came], ['product', looked], ['cart', put], ['checkout', sent]] as const) add(plan.brand, day, code, event, row.page_id ?? '', count)
        }
      }
    }
    for (const [brand, usual] of [['zero', 118], ['jenang-gemi', 74], ['zfit', 36]] as const) {
      const roll = dice(brand)
      const [visits, products, carts, checkouts] = [spread(), spread(), spread(), spread()]
      for (let n = -59; n <= 0; n++) {
        const day = addDays(today, n)
        const came = visits(usual * busy(day) * (0.8 + roll() * 0.4) * (n === 0 ? gone : 1))
        const looked = products(came * 0.55, came)
        const put = carts(came * (0.055 + roll() * 0.02), looked)
        for (const [event, count] of [['visit', came], ['product', looked], ['cart', put], ['checkout', checkouts(put * 0.44, put)]] as const) add(brand, day, '', event, '', count)
      }
    }
  })
}

/**
 * What the ad accounts claim for themselves. A manager brings it in as a real one does: one file from each ads manager, with our code in
 * the name of every campaign. It is always more than what was really paid.
 */
const EXPORTS: Record<'meta' | 'tiktok', { file: string; heads: string[] }> = {
  meta: { file: 'Meta-Ads-Manager-campaigns-by-day.csv', heads: ['Day', 'Campaign name', 'Impressions', 'Link clicks', 'Purchases', 'Purchases conversion value'] },
  tiktok: { file: 'TikTok-Ads-Manager-campaigns-by-day.csv', heads: ['By Day', 'Campaign name', 'Impressions', 'Clicks (destination)', 'Purchases', 'Total purchase value'] },
}
function claimResults(kit: Seed, today: Day) {
  const rows: Partial<Record<BrandId, Partial<Record<keyof typeof EXPORTS, (string | number)[][]>>>> = {}
  for (const plan of PLANS) {
    const bought = plan.links.filter((l) => l.on === 'ad')
    if (!plan.ads || plan.from === null) continue
    const { code, name } = kit.app.db.get<{ code: string; name: string }>('SELECT code, name FROM campaigns WHERE id=?', plan.id)!
    for (const link of bought) {
      const network = link.account === 'tiktok' ? 'tiktok' : 'meta'
      const part = link.day! / bought.reduce((sum, l) => sum + l.day!, 0)
      const roll = dice(LINK_CODE[link.key])
      const orders = spread()
      const mine = ((rows[plan.brand] ??= {})[network] ??= [EXPORTS[network].heads])
      for (let n = Math.max(-59, plan.from); n <= Math.min(-1, plan.to ?? -1); n++) {
        const level = part * (0.75 + roll() * 0.5)
        const claimed = orders(plan.ads.orders * level)
        mine.push([addDays(today, n), `${code} | ${name}`, plan.ads.shown * level, plan.ads.clicks * level * (0.9 + roll() * 0.2), claimed, claimed * plan.ads.value * (0.92 + roll() * 0.16)].map((cell) => (typeof cell === 'number' ? Math.round(cell) : cell)))
      }
    }
  }
  kit.at(kit.now - 3 * HOUR, () => {
    for (const [brand, files] of Object.entries(rows) as [BrandId, (typeof rows)[BrandId]][])
      for (const [network, table] of Object.entries(files!) as [keyof typeof EXPORTS, (string | number)[][]][]) bring(kit, brand, EXPORTS[network].file, table)
  })
}
