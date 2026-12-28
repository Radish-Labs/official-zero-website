import type { Seed } from './kit.ts'
import type { BrandId } from '../../shared/brands.ts'
import { addDays, at, DAY, dayOf, HOUR, MINUTE } from '../../shared/time.ts'
import type { LiveFull } from '../../shared/live.ts'
import * as lives from '../../server/modules/live/service.ts'
import * as control from '../../server/modules/live/control.ts'
import * as connections from '../../server/modules/live/connections.ts'
import { storeResults } from '../../server/modules/live/results.ts'

/** Lives of the last weeks and of the days to come. The one of tomorrow really exists at the stand-in for YouTube. */
export async function seed(kit: Seed) {
  const today = dayOf(kit.now)
  const when = (days: number, clock: string) => at(addDays(today, days), clock)
  const campaign = (brand: BrandId, n = 0) => kit.app.db.get("SELECT id FROM campaigns WHERE brand_id=? AND status='active' ORDER BY seq LIMIT 1 OFFSET ?", brand, n)?.id ?? null
  const link = (brand: BrandId) => kit.app.db.get("SELECT id FROM links WHERE brand_id=? AND status='active' ORDER BY placement='live' DESC, created_at LIMIT 1", brand)?.id ?? null
  const plan = (brand: BrandId, planned: number, input: Omit<lives.PlanInput, 'minutes'> & { minutes?: number }) =>
    kit.at(Math.min(planned, kit.now), () => lives.planLive(kit.ctx(brand), { minutes: 60, campaignId: campaign(brand), linkId: link(brand), ...input }))
  const tick = (brand: BrandId, live: LiveFull, moment: number, count: number) =>
    kit.at(Math.min(moment, kit.now), () => {
      for (const item of live.checks.slice(0, count)) lives.tickCheck(kit.ctx(brand), live.id, { item: item.id, done: true })
    })
  /** A live in an app, from the first plan to the numbers that somebody typed in. */
  const past = (brand: BrandId, input: Omit<lives.PlanInput, 'minutes'> & { minutes?: number }, ran: number, results?: Parameters<typeof lives.saveResults>[2]) => {
    const live = plan(brand, input.startsAt - 5 * DAY, input)
    tick(brand, live, input.startsAt - HOUR, 6)
    const start = input.startsAt + 3 * MINUTE
    kit.at(start, () => lives.setClock(kit.ctx(brand), live.id, { on: true }))
    kit.at(start + ran * MINUTE, () => lives.setClock(kit.ctx(brand), live.id, { on: false }))
    if (results) kit.at(start + (ran + 40) * MINUTE, () => lives.saveResults(kit.ctx(brand), live.id, results))
    return live
  }

  /* ---- ZERO ---- */
  const cooked = plan('zero', when(-14, '10:00'), {
    accountId: kit.account('zero', 'youtube'),
    title: 'Masak malam: pancake pisang tanpa gula',
    description: 'Resep lengkap ada di deskripsi. Semua saus dan sirup bisa dipesan di zerofoods.id.',
    startsAt: when(-8, '19:00'),
    host: 'Putri',
    coverId: kit.asset('zero', 'zero-maple'),
    rundown: [
      { at: 0, what: 'Sapa penonton dan kenalkan menu malam ini' },
      { at: 8, what: 'Buat adonan pancake' },
      { at: 25, what: 'Cicipi topping maple', sku: 'Topping maple' },
      { at: 45, what: 'Tanya jawab' },
    ],
  })
  aired(kit, 'zero', cooked, 'demo-past-1', when(-8, '19:02'), 58, [4, 11, 19, 27, 33, 41, 46, 52, 57, 63, 61, 58, 60, 54, 49, 51, 47, 39, 31, 22], { views: 1284, likes: 96, comments: 143 })
  kit.at(when(-7, '09:20'), () =>
    lives.saveResults(kit.ctx('zero'), cooked.id, { notes: 'Paling ramai saat topping maple dituang. Lain kali mulai demo lebih cepat, dan simpan tanya jawab untuk akhir.' }),
  )
  past(
    'zero',
    {
      accountId: kit.account('zero', 'tiktok'),
      title: 'Promo tengah bulan: sirup ZERO',
      startsAt: when(-15, '20:00'),
      host: 'Putri dan Dimas',
      coverId: kit.asset('zero', 'zero-group'),
      rundown: [{ at: 0, what: 'Salam dan aturan promo' }, { at: 10, what: 'Perbandingan rasa sirup', sku: 'Sirup ZERO 200 ml' }, { at: 35, what: 'Kuis berhadiah' }],
    },
    47,
    { values: { live_viewers: 1890, live_peak: 132, comments: 268, likes: 5140, est_orders: 23, est_sales: 1_932_000 }, notes: 'Kuis di menit 35 menaikkan penonton lagi. Stok rasa vanila hampir habis.' },
  )
  past(
    'zero',
    { accountId: kit.account('zero', 'tiktok'), title: 'Tanya jawab: gula, stevia dan sukralosa', startsAt: when(-3, '20:00'), minutes: 45, host: 'Putri', coverId: kit.asset('zero', 'zero-drops'), rundown: [{ at: 0, what: 'Pembukaan' }, { at: 5, what: 'Pertanyaan dari kolom komentar' }, { at: 35, what: 'Promo malam ini', sku: 'ZERO Drops' }] },
    41,
  )
  let tomorrow = plan('zero', when(-4, '14:10'), {
    accountId: kit.account('zero', 'youtube'),
    title: 'Es kopi maple tanpa gula, masak bareng ZERO',
    description: 'Tiga resep es kopi untuk di rumah, semuanya tanpa gula tambahan.\n\nBahan: kopi, susu, sirup ZERO rasa maple.\nPesan di zerofoods.id.',
    startsAt: when(1, '19:00'),
    host: 'Putri',
    coverId: kit.asset('zero', 'zero-coffee'),
    rundown: [
      { at: 0, what: 'Salam, siapa yang menonton dari mana?' },
      { at: 4, what: 'Kenalkan sirup maple dan cara pakainya', sku: 'Sirup ZERO 200 ml' },
      { at: 12, what: 'Resep 1: es kopi susu maple', sku: 'Sirup ZERO 200 ml' },
      { at: 25, what: 'Resep 2: affogato', sku: 'Topping maple' },
      { at: 38, what: 'Resep 3: cold brew dengan tetes rasa', sku: 'ZERO Drops' },
      { at: 48, what: 'Tanya jawab dari komentar' },
      { at: 56, what: 'Ingatkan kode promo dan ucapkan terima kasih' },
    ],
  })
  plan('zero', when(-1, '16:30'), {
    accountId: kit.account('zero', 'tiktok'),
    title: 'Live belanja: paket hemat akhir bulan',
    startsAt: when(6, '20:00'),
    host: 'Putri dan Dimas',
    coverId: kit.asset('zero', 'zero-mini'),
    rundown: [{ at: 0, what: 'Salam dan isi paket hemat' }, { at: 10, what: 'Coba semua rasa', sku: 'Sirup ZERO 200 ml' }, { at: 30, what: 'Harga khusus selama live' }],
  })
  plan('zero', when(-1, '16:45'), { accountId: kit.account('zero', 'facebook'), title: 'Sapa pelanggan: resep favorit Anda', description: 'Kirim resep Anda di komentar, kami masak bersama.', startsAt: when(9, '10:00'), minutes: 45, coverId: kit.asset('zero', 'zero-fruit') })

  /* ---- Jenang Gemi ---- */
  past(
    'jenang-gemi',
    {
      accountId: kit.account('jenang-gemi', 'shopee'),
      title: 'Jenang hangat untuk keluarga',
      startsAt: when(-6, '19:00'),
      minutes: 90,
      host: 'Agus',
      coverId: kit.asset('jenang-gemi', 'jg-bowls'),
      rundown: [{ at: 0, what: 'Salam dan voucher pembuka' }, { at: 10, what: 'Cara menyeduh dalam 3 menit', sku: 'Bubur instan' }, { at: 40, what: 'Jamu untuk pendamping', sku: 'Jamu celup' }, { at: 75, what: 'Voucher terakhir' }],
    },
    88,
    { values: { live_viewers: 2140, live_peak: 187, comments: 402, likes: 3380, est_orders: 64, est_sales: 5_870_000 }, notes: 'Voucher pembuka habis dalam 12 menit. Siapkan lebih banyak.' },
  )
  past(
    'jenang-gemi',
    { accountId: kit.account('jenang-gemi', 'tiktok'), title: 'Dari dapur: membuat jenang klepon', startsAt: when(-12, '19:30'), host: 'Agus', coverId: kit.asset('jenang-gemi', 'jg-klepon'), rundown: [{ at: 0, what: 'Salam dari dapur' }, { at: 6, what: 'Proses memasak' }, { at: 40, what: 'Cicip dan tanya jawab', sku: 'Bubur instan' }] },
    56,
    { values: { live_viewers: 960, live_peak: 74, comments: 121, est_orders: 9, est_sales: 742_000 } },
  )
  const shopee = plan('jenang-gemi', when(-3, '11:00'), {
    accountId: kit.account('jenang-gemi', 'shopee'),
    title: 'Sarapan sehat bersama Jenang Gemi',
    description: 'Voucher khusus selama live.',
    startsAt: when(1, '19:00'),
    minutes: 90,
    host: 'Agus',
    coverId: kit.asset('jenang-gemi', 'jg-bowl'),
    rundown: [
      { at: 0, what: 'Salam dan voucher pembuka' },
      { at: 8, what: 'Rasa original dan vanila', sku: 'Bubur instan' },
      { at: 30, what: 'Cara menyeduh dalam 3 menit' },
      { at: 45, what: 'Jamu untuk pagi hari', sku: 'Jamu celup' },
      { at: 80, what: 'Voucher terakhir dan penutup' },
    ],
  })
  tick('jenang-gemi', shopee, when(0, '08:30'), 2)
  plan('jenang-gemi', when(-2, '13:00'), {
    accountId: kit.account('jenang-gemi', 'facebook'),
    title: 'Cerita di balik jamu Jenang Gemi',
    description: 'Mengapa kami memasak dengan api kecil, dan dari mana rempahnya.',
    startsAt: when(7, '16:00'),
    minutes: 45,
    host: 'Wulan',
    coverId: kit.asset('jenang-gemi', 'jg-jamu-pour'),
    rundown: [{ at: 0, what: 'Salam dan cerita singkat' }, { at: 10, what: 'Rempah satu per satu', sku: 'Jamu celup' }, { at: 30, what: 'Tanya jawab' }],
  })

  /* ---- ZFIT ---- */
  past(
    'zfit',
    { accountId: kit.account('zfit', 'tiktok'), title: 'Serat harian: berapa yang cukup?', startsAt: when(-9, '18:30'), minutes: 45, host: 'Rani', coverId: kit.asset('zfit', 'zfit-fiber-1'), rundown: [{ at: 0, what: 'Salam' }, { at: 5, what: 'Serat dalam makanan sehari-hari' }, { at: 25, what: 'Cara minum ZFIT Fiber', sku: 'ZFIT Fiber Syrup' }] },
    43,
    { values: { live_viewers: 610, live_peak: 48, comments: 87, est_orders: 6, est_sales: 534_000 }, notes: 'Banyak pertanyaan soal waktu minum. Buat satu video khusus.' },
  )
  const ask = plan('zfit', when(-2, '15:20'), {
    accountId: kit.account('zfit', 'tiktok'),
    title: 'Tanya jawab: serat dan olahraga',
    startsAt: when(1, '18:30'),
    minutes: 45,
    host: 'Rani',
    coverId: kit.asset('zfit', 'zfit-fiber-2'),
    rundown: [{ at: 0, what: 'Salam dan tema hari ini' }, { at: 5, what: 'Sebelum atau sesudah olahraga?' }, { at: 20, what: 'Coba bersama', sku: 'ZFIT Fiber Syrup' }, { at: 32, what: 'Pertanyaan dari komentar' }],
  })
  tick('zfit', ask, when(0, '09:00'), 3)
  plan('zfit', when(-1, '10:00'), { accountId: kit.account('zfit', 'instagram'), title: 'Pemanasan 15 menit bersama pelatih', startsAt: when(8, '07:00'), minutes: 30, host: 'Rani', coverId: kit.asset('zfit', 'zfit-acvs-1'), rundown: [{ at: 0, what: 'Salam' }, { at: 3, what: 'Pemanasan' }, { at: 20, what: 'Minum apa setelah olahraga?', sku: 'zfitAcvs' }] })

  /* ---- Connections, through the same sign-in as in real life ---- */
  if (kit.app.config.endpoints.youtube && kit.app.config.apps.youtube.id) {
    await connect(kit, 'zero', 'youtube', { channel: 'UCdemoZeroFoods000000000' })
    tomorrow = await control.makeLive(kit.ctx('zero', 'approver'), tomorrow.id, { version: tomorrow.version })
    // It happened yesterday afternoon, as far as the demo is concerned.
    kit.app.db.run("UPDATE stream_events SET at=? + id % 2 * 4000 WHERE stream_id=? AND kind IN ('make-asked', 'created')", when(-1, '15:20'), tomorrow.id)
  }
  if (kit.app.config.endpoints.facebook && kit.app.config.apps.facebook.id) await connect(kit, 'jenang-gemi', 'facebook', { one: '200000000000002' })
  tick('zero', tomorrow, when(0, '09:15'), 2)
}

async function connect(kit: Seed, brand: BrandId, provider: 'youtube' | 'facebook', choice: Record<string, string>) {
  const ctx = kit.ctx(brand, 'manager')
  const { url } = connections.beginConnect(ctx, { provider })
  const allow = new URL(url)
  allow.pathname = '/fake/answer'
  for (const [name, value] of Object.entries(choice)) allow.searchParams.set(name, value)
  const response = await fetch(allow, { redirect: 'manual' })
  await connections.finishConnect(kit.app, ctx.actor, provider, new URL(response.headers.get('location')!).searchParams)
}

/** A past live at YouTube. The stand-in cannot turn back time, so this one is written down as YouTube would have reported it. */
function aired(kit: Seed, brand: BrandId, live: LiveFull, external: string, start: number, minutes: number, curve: number[], results: { views: number; likes: number; comments: number }) {
  const end = start + minutes * MINUTE
  const ctx = kit.ctx(brand, 'system')
  const event = (moment: number, kind: string, who: 'approver' | 'system' = 'system') => kit.at(moment, () => lives.liveEvent(kit.ctx(brand, who), live.id, kind))
  tick(kit, brand, live, start - HOUR)
  event(start - 2 * DAY, 'created', 'approver')
  event(start - 25 * MINUTE, 'ready')
  event(start - 20_000, 'start-asked', 'approver')
  event(start, 'live')
  event(end - 5000, 'end-asked', 'approver')
  event(end, 'ended')
  const samples = curve.map((viewers, i): [number, number] => [Math.round(start + MINUTE + (i * (minutes - 2) * MINUTE) / (curve.length - 1)), viewers])
  ctx.db.run(
    "UPDATE streams SET state='ended', external_id=?, watch_url=?, started_at=?, ended_at=?, external=?, updated_at=?, version=version+1 WHERE id=?",
    external, `https://www.youtube.com/watch?v=${external}`, start, end, JSON.stringify({ made: { externalId: external, bound: true, cover: 'sent' }, clock: 'platform', word: 'complete', checkedAt: end, peak: Math.max(...curve), samples }), end, live.id,
  )
  kit.at(end + 12 * MINUTE, () => {
    const now = kit.ctx(brand, 'system')
    storeResults(now, lives.liveRow(now, live.id), 'youtube', { ...results, live_peak: Math.max(...curve), live_minutes: end - start })
  })
}
function tick(kit: Seed, brand: BrandId, live: LiveFull, moment: number) {
  kit.at(moment, () => {
    for (const item of live.checks) lives.tickCheck(kit.ctx(brand), live.id, { item: item.id, done: true })
  })
}
