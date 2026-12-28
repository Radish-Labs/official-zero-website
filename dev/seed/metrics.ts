import { bring, type Seed } from './kit.ts'
import { RECIPES } from './posts.ts'
import type { BrandId } from '../../shared/brands.ts'
import type { MetricKey } from '../../shared/metrics.ts'
import type { Format, Platform } from '../../shared/platforms.ts'
import { DAY, HOUR, addDays, at, dayOf, daysBetween, minutesOf, weekday, type Day } from '../../shared/time.ts'
import { approvePost, createPosts } from '../../server/modules/posts/service.ts'
import { routesOf } from '../../server/modules/metrics/collect/run.ts'
import { saveCoverage, savePoints, type Point } from '../../server/modules/metrics/facade.ts'
import { addCustom } from '../../server/modules/metrics/custom.ts'

/**
 * Invented results: 90 days for each account and a daily reading for each live post. The gaps are there on purpose, because real
 * numbers have them: Facebook was not read for some days and never tells saves, TikTok never tells reach, YouTube is always three
 * days late, one account stopped reading, and one was never connected.
 */
type Shape = {
  brand: BrandId
  /** Followers 90 days ago. */
  followers: number
  /** New followers per day, and the share of people who leave again. */
  won: number
  lost: number
  /** Views per day that do not come from new posts. */
  views: number
  /** What an ordinary post collects in its life. */
  post: number
  /** Days that this post needs to collect most of it. */
  pace: number
  days: number
  /** The newest day that the network has told us. */
  late: number
  gap?: [from: number, to: number]
  /** Followers on the newest day. The demo Pages in dev/fakes say the same number, so reading them again changes nothing. */
  ends?: number
}
const SHAPES: Record<string, Shape> = {
  ac_zero_ig: { brand: 'zero', followers: 17_900, won: 46, lost: 0.3, views: 3100, post: 8200, pace: 2.4, days: 90, late: 1 },
  ac_zero_tt: { brand: 'zero', followers: 28_400, won: 88, lost: 0.22, views: 6400, post: 21_000, pace: 3.4, days: 90, late: 2 },
  ac_zero_fb: { brand: 'zero', followers: 3_650, won: 9, lost: 0.55, views: 900, post: 1900, pace: 1.6, days: 90, late: 1, gap: [19, 14], ends: 4_120 },
  ac_zero_yt: { brand: 'zero', followers: 1_980, won: 6, lost: 0.2, views: 420, post: 2600, pace: 11, days: 90, late: 3 },
  [RECIPES]: { brand: 'zero', followers: 2_640, won: 12, lost: 0.3, views: 310, post: 1500, pace: 2.4, days: 90, late: 1 },
  ac_jg_ig: { brand: 'jenang-gemi', followers: 12_300, won: 24, lost: 0.35, views: 1700, post: 4600, pace: 2.4, days: 90, late: 1 },
  ac_jg_tt: { brand: 'jenang-gemi', followers: 15_800, won: 41, lost: 0.25, views: 3000, post: 11_500, pace: 3.2, days: 90, late: 6 },
  ac_jg_fb: { brand: 'jenang-gemi', followers: 18_200, won: 11, lost: 0.8, views: 1500, post: 2400, pace: 1.6, days: 90, late: 1, ends: 18_300 },
  ac_zfit_ig: { brand: 'zfit', followers: 2_150, won: 17, lost: 0.25, views: 620, post: 2100, pace: 2.4, days: 48, late: 1 },
}
const FORMAT: Record<string, number> = { reel: 1.55, short: 1.3, video: 1, carousel: 1.12, feed: 0.72, story: 0.3, text: 0.6 }

/** The same demo every time: a number between 0 and 1 that only depends on the words. */
function chance(...parts: (string | number)[]): number {
  let h = 2166136261
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
/** Most values lie near 1, a few far above it, as with real posts. */
const luck = (width: number, ...parts: (string | number)[]) => Math.exp(width * (chance(...parts, 'a') + chance(...parts, 'b') + chance(...parts, 'c') - 1.5) * 1.6)

/**
 * What went live before the five weeks that the calendar of the demo shows, and the posts of a campaign that has ended. Without a past there is no "usual post" to compare with,
 * and nobody could say which format or time works. Days count back from today.
 */
type Old = [day: number, title: string, caption: string, files: string[], on: [Platform, Format, string][], campaign?: string]
const PAST: Partial<Record<BrandId, Old[]>> = {
  zero: [
    [88, 'Halo, kami ZERO', 'Sirup dengan rasa yang Anda kenal, tanpa gula. Geser untuk kenalan.', ['zero-slide-3', 'zero-slide-1', 'zero-slide-2'], [['instagram', 'carousel', '19:00']]],
    [87, 'Rak baru di dapur kami', 'Delapan rasa sudah berjajar. Mana yang mau dicoba duluan?', ['zero-group'], [['facebook', 'feed', '10:00']]],
    [86, 'Es teh leci tanpa gula', 'Teh dingin, dua pompa, es batu penuh. Selesai sebelum airnya mendidih lagi.', ['zero-reel-2'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '20:00']]],
    [83, 'Kopi pagi, dua pompa', 'Hari Senin lebih ramah dengan rasa hazelnut.', ['zero-coffee'], [['instagram', 'feed', '08:00'], ['facebook', 'feed', '08:30']]],
    [81, 'Cara pakai pompanya', 'Satu pompa kira-kira 7 ml. Mulai dari satu, lalu cari rasa Anda sendiri.', ['zero-reel'], [['youtube', 'short', '17:00'], ['tiktok', 'video', '12:00']]],
    [79, 'Vanila atau hazelnut?', 'Pilih satu, tidak boleh dua-duanya.', ['zero-slide-1', 'zero-coffee'], [['instagram', 'carousel', '19:00']]],
    [76, 'Soda buah 30 detik', 'Es batu, soda, stroberi, lalu satu tuang.', ['zero-reel-2'], [['instagram', 'reel', '19:30'], ['tiktok', 'video', '20:00']]],
    [74, 'Maple untuk roti bakar', 'Roti tebal, mentega, lalu siram pelan-pelan.', ['zero-maple'], [['instagram', 'feed', '11:30'], ['facebook', 'feed', '10:00']]],
    [72, 'Es kopi susu untuk berdua', 'Satu teko kecil, dua gelas, satu obrolan panjang.', ['zero-reel'], [['youtube', 'short', '17:00'], ['tiktok', 'video', '20:00']]],
    [69, 'Delapan rasa, delapan cerita', 'Setiap rasa punya teman minumnya sendiri. Geser sampai akhir.', ['zero-group', 'zero-slide-1', 'zero-slide-2', 'zero-slide-3'], [['instagram', 'carousel', '19:00']]],
    [67, 'Isi kulkas kami hari ini', 'Susu, soda, lemon, dan tentu saja botol yang ini.', ['zero-reel-2'], [['tiktok', 'video', '12:00']]],
    [65, 'Drops di tas kerja', 'Lebih kecil dari lipstik, cukup untuk sebulan kopi kantor.', ['zero-drops'], [['instagram', 'feed', '19:00'], ['facebook', 'feed', '19:00']]],
    [62, 'Suara es batu', 'Nyalakan suaranya. Itu saja.', ['zero-reel'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '20:00'], ['youtube', 'short', '17:00']]],
    [60, 'Resep limun stroberi', 'Lima bahan, satu teko. Resepnya ada di gambar terakhir.', ['zero-fruit', 'zero-slide-2'], [['instagram', 'carousel', '11:30']]],
    [58, 'Pancake tanpa gula', 'Hangat, empuk, dan topping yang tidak pelit.', ['zero-maple'], [['instagram', 'feed', '19:00'], ['facebook', 'feed', '10:00']]],
    [55, 'Tanya jawab: bisa untuk kue?', 'Bisa. Ganti gula cair di resep Anda, takarannya sama.', ['zero-reel-2'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '20:00']]],
    [53, 'Kenalan dengan ZERO Mini', 'Rasa yang sama, botol yang muat di mana saja.', ['zero-mini', 'zero-group'], [['instagram', 'carousel', '19:00']]],
    [52, 'ZERO Mini sudah datang', 'Kecil, ringan, siap ikut ke mana saja.', ['zero-mini'], [['facebook', 'feed', '10:00']]],
    [50, 'Kopi hitam, satu pompa', 'Untuk yang bilang kopinya sudah manis dari sananya.', ['zero-reel'], [['tiktok', 'video', '12:00'], ['youtube', 'short', '17:00']]],
    [48, 'Rak dapur yang rapi', 'Urut warna, urut abjad, atau urut yang paling sering habis?', ['zero-group'], [['instagram', 'feed', '08:00']]],
    [46, 'Mocktail akhir pekan', 'Stroberi, soda, daun mint, dan gelas yang paling bagus di rumah.', ['zero-reel-2'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '20:00'], ['youtube', 'short', '17:00']]],
    [43, 'Tiga resep, satu botol', 'Kopi pagi, es buah siang, pancake malam.', ['zero-coffee', 'zero-fruit', 'zero-maple'], [['instagram', 'carousel', '19:00'], ['facebook', 'carousel', '10:00']]],
    [41, 'Sore di kantor', 'Rapat terakhir ditemani teh dan dua tetes.', ['zero-drops'], [['instagram', 'feed', '17:00']]],
    [39, 'Bikin es kopi bareng', 'Tiga orang, tiga rasa, satu dapur sempit.', ['zero-reel'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '20:00'], ['youtube', 'short', '17:00']]],
    [37, 'Rasa favorit bulan ini', 'Hasil hitungan komentar Anda: karamel menang tipis.', ['zero-group', 'zero-fruit'], [['instagram', 'carousel', '19:00']]],
    [36, 'Terima kasih, sudah habis dua kali', 'Rasa karamel masuk lagi ke gudang hari ini.', ['zero-coffee'], [['facebook', 'feed', '10:00']]],
    [20, 'Paket tiga untuk 12.12', 'Tiga rasa, satu paket. Geser untuk melihat pasangan yang kami suka.', ['zero-group', 'zero-slide-1', 'zero-slide-2'], [['instagram', 'carousel', '19:00']], 'ca_zero_harbolnas'],
    [17, 'Besok 12.12', 'Keranjangnya boleh diisi dari malam ini.', ['zero-reel-2'], [['instagram', 'reel', '20:00'], ['tiktok', 'video', '20:00']], 'ca_zero_harbolnas'],
    [16, '12.12 hari ini', 'Sampai tengah malam. Rasa karamel biasanya habis duluan.', ['zero-group'], [['instagram', 'feed', '08:00'], ['facebook', 'feed', '10:00']], 'ca_zero_harbolnas'],
  ],
  'jenang-gemi': [
    [87, 'Bubur hangat untuk pagi hujan', 'Air panas, satu sachet, dan jendela yang basah.', ['jg-bowl'], [['instagram', 'feed', '06:30'], ['facebook', 'feed', '07:00']]],
    [84, 'Empat rasa di satu meja', 'Original, gula aren, klepon, vanila. Geser untuk melihat semuanya.', ['jg-bowls', 'jg-aren', 'jg-klepon'], [['instagram', 'carousel', '19:00']]],
    [80, 'Aduk sampai kental', 'Tiga menit, satu sendok kayu, sabar sedikit.', ['jg-reel'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '19:30']]],
    [77, 'Kotak hijau di dapur Ibu', 'Selalu ada di rak yang sama sejak dulu.', ['jg-home'], [['instagram', 'feed', '11:30'], ['facebook', 'feed', '07:00']]],
    [73, 'Jamu kunyit sore hari', 'Hangat atau dingin, dua-duanya boleh.', ['jg-jamu'], [['instagram', 'feed', '16:00'], ['facebook', 'feed', '16:00']]],
    [70, 'Klepon, tapi bubur', 'Hijaunya sama, makannya pakai sendok.', ['jg-klepon', 'jg-bowls'], [['instagram', 'carousel', '19:00']]],
    [66, 'Satu sachet, satu mangkuk', 'Tidak perlu panci besar.', ['jg-reel'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '19:30']]],
    [63, 'Cerita sarapan Bapak', '“Yang gula aren, jangan ditukar.” Baik, Pak.', ['jg-home'], [['instagram', 'feed', '06:30'], ['facebook', 'feed', '07:00']]],
    [61, 'Suara sendok di mangkuk', 'Sarapan yang tenang.', ['jg-reel'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '19:30']]],
    [59, 'Rasa mana yang pertama?', 'Tulis urutan Anda di komentar.', ['jg-original', 'jg-vanilla', 'jg-aren'], [['instagram', 'carousel', '19:00']]],
    [57, 'Resep lama, rasa sama', 'Dari dapur Jenang Gemi untuk meja makan Anda.', ['jg-original'], [['facebook', 'feed', '07:00']]],
    [56, 'Menuang jamu ke es batu', 'Sore yang panas butuh yang segar.', ['jg-jamu-pour'], [['instagram', 'feed', '16:00']]],
    [52, 'Bubur di hari Minggu', 'Bangun siang, sarapan pelan-pelan.', ['jg-reel'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '19:30']]],
    [49, 'Isi kotaknya apa saja?', 'Kami buka satu, Anda tinggal geser.', ['jg-box', 'jg-bowl'], [['instagram', 'carousel', '11:30']]],
    [48, 'Kotak untuk dibagi', 'Satu untuk rumah, satu untuk tetangga.', ['jg-box'], [['facebook', 'feed', '10:00']]],
    [45, 'Vanila untuk akhir pekan', 'Lembut, hangat, dan cepat habis.', ['jg-vanilla'], [['instagram', 'feed', '06:30'], ['facebook', 'feed', '07:00']]],
    [42, 'Dari bungkus ke mangkuk', 'Hitung bareng: satu, dua, tiga.', ['jg-reel'], [['instagram', 'reel', '19:00'], ['tiktok', 'video', '19:30']]],
    [38, 'Gula aren, favorit bulan ini', 'Menang lagi. Kami tidak kaget.', ['jg-aren', 'jg-bowl'], [['instagram', 'carousel', '19:00']]],
    [37, 'Pesanan dari kampung halaman', 'Dikirim hari ini, sampai sebelum akhir pekan.', ['jg-banner'], [['facebook', 'feed', '07:00']]],
  ],
  zfit: [
    [46, 'Siap mulai lagi?', 'Sepatu sudah di depan pintu.', ['zfit-acvs-4'], [['instagram', 'feed', '18:00']]],
    [44, 'Tiga cara minum ACV Syrup', 'Dengan soda, dengan jamu, atau dengan es batu saja.', ['zfit-acvs-1', 'zfit-acvs-2', 'zfit-acvs-3'], [['instagram', 'carousel', '18:00']]],
    [41, 'Satu tuang setelah lari', 'Segar dulu, stretching kemudian.', ['zfit-reel'], [['instagram', 'reel', '18:00']]],
    [38, 'Fiber Syrup, dua pilihan', 'Yang berasa dan yang tanpa rasa.', ['zfit-fiber-1', 'zfit-fiber-2'], [['instagram', 'carousel', '07:00']]],
    [36, 'Botol di tas gym', 'Handuk, botol, kunci loker. Selalu ada yang ketinggalan.', ['zfit-fiber-2'], [['instagram', 'feed', '18:00']]],
  ],
}
function addPast(kit: Seed) {
  const { db } = kit.app
  const today = dayOf(kit.now)
  for (const [brand, list] of Object.entries(PAST) as [BrandId, Old[]][])
    for (const [i, [back, title, caption, files, on, campaign]] of list.entries()) {
      const slots = on.map(([, , clock]) => at(addDays(today, -back), clock))
      const begun = Math.min(...slots) - 3 * DAY - (i % 5) * HOUR
      const { ids } = kit.at(begun, () =>
        createPosts(kit.ctx(brand, 'creator'), {
          submit: true,
          ...(campaign && db.get('SELECT 1 FROM campaigns WHERE id=? AND brand_id=?', campaign, brand) ? { campaignId: campaign } : {}),
          posts: on.map(([platform, format], n) => ({ accountId: kit.account(brand, platform), format, title, caption, media: files.map((name) => ({ assetId: kit.asset(brand, name), alt: title })), scheduledAt: slots[n] })),
        }),
      )
      ids.forEach((id, n) => {
        const { version, revision } = db.get<{ version: number; revision: number }>('SELECT version, revision FROM posts WHERE id=?', id)!
        kit.at(begun + 5 * HOUR, () => approvePost(kit.ctx(brand, 'approver'), id, { version, revision }))
        const live = slots[n] + 20_000 + ((i * 7919) % 70) * 1000
        // The address is a placeholder on purpose, as for the newer posts of the demo.
        db.run("UPDATE posts SET delivery='live', live_at=?, live_url=?, updated_at=?, version=version+1 WHERE id=?", live, `https://example.com/${on[n][0]}/${brand}/past-${String(i + 1).padStart(2, '0')}`, live, id)
        db.run("INSERT INTO post_events (post_id, brand_id, kind, revision, actor, note, data, at) VALUES (?, ?, 'live', ?, ?, '', NULL, ?)", id, brand, revision, JSON.stringify({ type: 'system', id: 'system', name: 'Marketing' }), live)
      })
    }
}

export async function seed(kit: Seed) {
  addPast(kit)
  const { db } = kit.app
  const today = dayOf(kit.now)
  const ctxOf = (brand: BrandId) => ({ db, brand, now: kit.now - 3 * 3_600_000 })
  const grown = new Map<string, Map<Day, Partial<Record<MetricKey, number>>>>()

  const posts = db.all<{ id: string; brand_id: BrandId; account_id: string; platform: string; format: string; title: string; live_at: number; duration: number | null }>(
    `SELECT p.id, p.brand_id, p.account_id, p.format, p.title, p.live_at, a.platform,
       (SELECT max(v.duration_ms) FROM post_media m JOIN assets v ON v.id=m.asset_id WHERE m.post_id=p.id AND v.kind='video') AS duration
     FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.delivery='live' AND p.live_at IS NOT NULL AND p.deleted_at IS NULL ORDER BY p.live_at, p.id`,
  )
  // One post of the last week that surprised everybody, on the largest account of ZERO.
  const star = posts.filter((p) => p.account_id === 'ac_zero_ig' && kit.now - p.live_at > 3 * DAY && kit.now - p.live_at < 9 * DAY).at(-1)?.id

  for (const post of posts) {
    const shape = SHAPES[post.account_id]
    if (!shape) continue
    const born = dayOf(post.live_at)
    const last = addDays(today, -shape.late)
    if (born > last || daysBetween(born, today) > shape.days + 60) continue
    const hour = minutesOf(post.live_at) / 60
    const seconds = post.duration ? post.duration / 1000 : null
    // Ids are new in every demo, so the luck of a post hangs on its words.
    const name = `${post.account_id} ${post.format} ${post.title}`
    const total =
      shape.post *
      (FORMAT[post.format] ?? 1) *
      (hour >= 18 && hour < 22 ? 1.28 : hour >= 14 ? 0.86 : hour >= 10 ? 1 : 0.8) *
      (weekday(born) >= 5 ? 0.88 : weekday(born) === 3 ? 1.14 : 1) *
      (seconds ? (seconds > 15 && seconds <= 30 ? 1.15 : seconds > 60 ? 0.82 : 1) : 1) *
      luck(0.55, name) *
      (post.id === star ? 4.1 : 1)
    const rate = luck(0.3, name, 'rate')
    const share = (metric: MetricKey): number | null => {
      switch (post.platform) {
        case 'instagram': return ({ likes: 0.041, comments: 0.0024, shares: 0.0062, saves: post.format === 'carousel' ? 0.017 : 0.008 } as Partial<Record<MetricKey, number>>)[metric] ?? null
        case 'tiktok': return ({ likes: 0.063, comments: 0.0031, shares: 0.0048, saves: 0.0066 } as Partial<Record<MetricKey, number>>)[metric] ?? null
        case 'facebook': return ({ likes: 0.019, comments: 0.0021, shares: 0.0034, clicks: 0.0058 } as Partial<Record<MetricKey, number>>)[metric] ?? null
        case 'youtube': return ({ likes: 0.031, comments: 0.0014, shares: 0.0019, follows: 0.0016 } as Partial<Record<MetricKey, number>>)[metric] ?? null
        default: return null
      }
    }
    const points: Point[] = []
    const point = (metric: MetricKey, day: Day, value: number) => points.push({ subject: 'post', subjectId: post.id, accountId: post.account_id, metric, kind: 'total', day, value })
    const watched = seconds ? Math.min(0.92, (0.62 - Math.min(0.3, seconds / 200)) * luck(0.25, name, 'watch')) : null
    let before: Partial<Record<MetricKey, number>> = {}
    for (let day = born; day <= last; day = addDays(day, 1)) {
      const age = daysBetween(born, day)
      const hours = 1 - hour / 24
      const views = Math.round(total * (1 - Math.exp(-(age + hours) / shape.pace)) * (1 + 0.012 * Math.max(0, age - 14) * (post.platform === 'youtube' ? 1.5 : 0.2)))
      const now: Partial<Record<MetricKey, number>> = { views }
      for (const metric of ['likes', 'comments', 'shares', 'saves', 'clicks', 'follows'] as const) {
        const part = share(metric)
        if (part !== null) now[metric] = Math.round(views * part * rate * luck(0.25, name, metric))
      }
      if (post.platform === 'instagram') now.reach = Math.round(views * (0.86 - 0.1 * Math.min(1, age / 20)) * 0.94)
      if (post.platform === 'facebook') now.reach = Math.round(views * 0.83)
      if (post.platform === 'instagram') now.interactions = now.likes! + now.comments! + now.shares! + now.saves!
      if (watched !== null && post.duration) {
        const plays = Math.round(views * (post.platform === 'youtube' ? 0.78 : 0.97))
        now.plays = plays
        now.watch_ms = Math.round(plays * post.duration * watched)
        if (post.platform === 'tiktok') now.completions = Math.round(plays * watched * 0.42)
        if (post.platform === 'youtube') now.retention = Math.round(watched * 1000) / 1000
      }
      const inGap = shape.gap && daysBetween(day, today) <= shape.gap[0] && daysBetween(day, today) >= shape.gap[1]
      // Old posts are only read once a week, as the collectors do.
      if (!inGap && (age <= 60 || age % 7 === 0)) for (const [metric, value] of Object.entries(now)) point(metric as MetricKey, day, value)
      if (!grown.has(post.account_id)) grown.set(post.account_id, new Map())
      const sums = grown.get(post.account_id)!
      const sum = sums.get(day) ?? {}
      for (const metric of ['views', 'likes', 'comments', 'shares', 'saves', 'clicks', 'plays', 'watch_ms', 'completions'] as const) if (now[metric] !== undefined) sum[metric] = (sum[metric] ?? 0) + now[metric]! - (before[metric] ?? 0)
      sums.set(day, sum)
      before = now
    }
    savePoints(ctxOf(post.brand_id), 'demo', points)
  }

  for (const [id, shape] of Object.entries(SHAPES)) {
    const account = db.get<{ id: string; platform: string }>('SELECT * FROM accounts WHERE id=?', id)
    if (!account) continue
    const { platform } = account
    const ctx = ctxOf(shape.brand)
    const points: Point[] = []
    const covered: { day: Day; part: boolean }[] = []
    let followers = shape.followers
    const reach: { day: Day; value: number }[] = []
    for (let back = shape.days - 1; back >= shape.late; back--) {
      const day = addDays(today, -back)
      const mood = luck(0.22, id, day) * (weekday(day) >= 5 ? 0.92 : 1.02) * (1 + (0.2 * (shape.days - back)) / shape.days)
      const sums = grown.get(id)?.get(day) ?? {}
      const views = Math.round(shape.views * mood + (sums.views ?? 0))
      // Somebody runs a giveaway, a third of the people leave again: totals can fall.
      const wave = id === 'ac_jg_fb' && back <= 9 ? 4.2 : 1
      const won = Math.round(shape.won * mood * (1 + (sums.views ?? 0) / (shape.post * 2.5)))
      const lost = Math.round(Math.max(1, shape.won * shape.lost * luck(0.3, id, day, 'lost')) * wave)
      followers += won - lost
      if (shape.gap && back <= shape.gap[0] && back >= shape.gap[1]) continue
      const add = (metric: MetricKey, value: number, kind: 'day' | 'total' = 'day') => points.push({ subject: 'account', subjectId: id, accountId: id, metric, kind, day, value })
      const more = (metric: 'likes' | 'comments' | 'shares' | 'saves' | 'clicks', part: number) => Math.round((sums[metric] ?? 0) + shape.views * mood * part * luck(0.25, id, day, metric))
      add('views', views)
      add('followers', platform === 'youtube' ? Math.floor(followers / 10) * 10 : followers, 'total')
      if (platform !== 'tiktok') add('follows', won), add('unfollows', lost)
      if (platform === 'instagram') {
        const parts = [more('likes', 0.03), more('comments', 0.0018), more('shares', 0.004), more('saves', 0.006)]
        ;(['likes', 'comments', 'shares', 'saves'] as const).forEach((m, i) => add(m, parts[i]))
        add('interactions', parts.reduce((s, v) => s + v, 0))
        add('profile_visits', Math.round(views * 0.019 * luck(0.3, id, day, 'profile')))
        add('clicks', Math.round(views * 0.0052 * luck(0.35, id, day, 'clicks')))
      } else if (platform === 'facebook') {
        add('likes', more('likes', 0.016)), add('comments', more('comments', 0.0018)), add('shares', more('shares', 0.003)), add('clicks', more('clicks', 0.005))
      } else {
        add('likes', more('likes', 0.035)), add('comments', more('comments', 0.0016)), add('shares', more('shares', 0.0025))
        if (platform === 'tiktok') add('saves', more('saves', 0.004))
      }
      if (platform !== 'facebook') {
        const plays = Math.round(views * (platform === 'youtube' ? 0.8 : 0.96))
        if (platform !== 'instagram') add('plays', plays)
        add('watch_ms', Math.round(plays * (platform === 'youtube' ? 24_000 : 8_300) * luck(0.12, id, day, 'watch')))
        if (platform === 'tiktok') add('completions', Math.round(plays * 0.24 * luck(0.15, id, day, 'end')))
      }
      if (platform === 'instagram' || platform === 'facebook') {
        const people = Math.round(views * (platform === 'instagram' ? 0.58 : 0.71))
        add('reach', people)
        reach.push({ day, value: people })
        for (const size of [7, 28]) {
          const part = reach.filter((r) => daysBetween(r.day, day) < size)
          // The network counts everybody once, so this is far less than the days added up.
          if (part.length >= size) points.push({ subject: 'account', subjectId: id, accountId: id, metric: `reach:${size}`, kind: 'day', day, value: Math.round(part.reduce((s, r) => s + r.value, 0) * (size === 7 ? 0.56 : 0.34)) })
        }
      }
      covered.push({ day, part: back <= shape.late + 1 })
    }
    if (shape.ends) for (const p of points) if (p.metric === 'followers') p.value += shape.ends - followers
    savePoints(ctx, 'demo', points)
    saveCoverage(ctx, id, 'demo', covered)
    // The visit that brought these numbers. Without it the account still waits for a first one, under numbers that are there already.
    const [route] = routesOf(kit.app, account)
    if (route) db.run("INSERT INTO sync_runs (source, scope, brand_id, started_at, ended_at, state, counts) VALUES (?, ?, ?, ?, ?, 'ok', ?)", route.collector.source, id, shape.brand, ctx.now - 4000, ctx.now, JSON.stringify({ values: points.length, days: covered.length }))
  }

  // How often the pictures of videos were shown and opened is only told in YouTube Studio. So somebody brought the file from there.
  const shown = [['Date', 'Impressions', 'Impressions click-through rate (%)']]
  for (let back = 59; back >= SHAPES.ac_zero_yt.late; back--) {
    const day = addDays(today, -back)
    shown.push([day, String(Math.round(5200 * luck(0.3, 'shown', day))), (4.6 * luck(0.16, 'opened', day)).toFixed(2)])
  }
  kit.at(kit.now - 3 * HOUR, () => bring(kit, 'zero', 'Table data.csv', shown))

  const own = (brand: BrandId, input: Parameters<typeof addCustom>[1]) => kit.at(kit.now - 20 * DAY, () => db.get('SELECT 1 FROM custom_metrics WHERE brand_id=? AND name=?', brand, input.name) || addCustom(kit.ctx(brand, 'manager'), input))
  own('zero', { name: 'Simpan per 1.000 tayangan', formula: 'saves / views * 1000', unit: 'number', good: 'up', note: 'Tanda bahwa orang ingin kembali ke resep atau tips kita.' })
  own('zero', { name: 'Kontribusi per pelanggan baru', formula: 'contribution / new_customers', unit: 'idr', good: 'up' })
  own('jenang-gemi', { name: 'Dibagikan per 1.000 tayangan', formula: 'shares / views * 1000', unit: 'number', good: 'up' })
}
