import type { Seed } from './kit.ts'
import { RECIPES } from './posts.ts'
import { KEYS } from '../fakes/buffer.ts'
import type { BrandId } from '../../shared/brands.ts'
import type { Format, Platform } from '../../shared/platforms.ts'
import { DAY, HOUR, MINUTE, addDays, at, dayOf } from '../../shared/time.ts'
import * as posts from '../../server/modules/posts/service.ts'
import * as publish from '../../server/modules/publish/service.ts'
import * as connections from '../../server/modules/publish/connections.ts'

/**
 * ZERO and Jenang Gemi are connected to the stand-in for Buffer. ZFIT is not, so the page also shows what that looks like. The
 * deliveries of the last days really went through the outbox: the seed goes back in time, and Buffer goes with it.
 */
type Piece = { account: Platform; format: Format; files: string[]; title: string; caption: string; at: number }

export async function seed(kit: Seed) {
  const { app } = kit
  const buffer = app.config.endpoints.buffer
  if (!buffer) return
  const control = async (body: object) => {
    const response = await fetch(new URL('/_control', buffer), { method: 'POST', body: JSON.stringify(body) })
    if (!response.ok) throw new Error('The stand-in for Buffer did not understand the demo')
  }
  const { now: real, ctx: makeCtx } = app
  let shift = 0
  /** Goes to this moment, with the app and with Buffer. */
  const go = async (moment: number) => {
    const next = moment - Date.now()
    await control({ advance: next - shift })
    shift = next
    app.now = () => Date.now() + shift
    app.ctx = (actor, brand) => ({ app, db: app.db, actor, brand: brand as BrandId, now: app.now() })
  }
  /** Lets the time pass until this moment, with the background work. */
  const until = async (moment: number, step: number) => {
    while (app.now() < moment) {
      await go(Math.min(moment, app.now() + step))
      await app.jobs.run()
    }
  }
  const version = (id: string) => app.db.get<{ version: number; revision: number }>('SELECT version, revision FROM posts WHERE id=?', id)!
  const write = (brand: BrandId, piece: Piece) => {
    const { ids } = posts.createPosts(kit.ctx(brand), {
      submit: true,
      posts: [{ accountId: kit.account(brand, piece.account), format: piece.format, title: piece.title, caption: piece.caption, media: piece.files.map((f) => ({ assetId: kit.asset(brand, f), alt: piece.title })), scheduledAt: piece.at }],
    })
    posts.approvePost(kit.ctx(brand, 'approver'), ids[0], version(ids[0]))
    return ids[0]
  }
  const schedule = (brand: BrandId, id: string) => publish.schedulePost(kit.ctx(brand, 'approver'), id, { version: version(id).version })
  const today = dayOf(kit.now)

  await go(kit.now - 12 * DAY)
  const links: [BrandId, string, Record<string, string>][] = [
    ['zero', addDays(today, 214), { ch_zero_ig: 'ac_zero_ig', ch_zero_tt: 'ac_zero_tt', ch_zero_fb: 'ac_zero_fb', ch_zero_yt: 'ac_zero_yt', ch_zero_resep: RECIPES }],
    ['jenang-gemi', addDays(today, 9), { ch_jg_ig: 'ac_jg_ig', ch_jg_tt: 'ac_jg_tt', ch_jg_fb: 'ac_jg_fb' }],
  ]
  for (const [brand, expiresOn, channels] of links) {
    const { id } = await connections.connect(kit.ctx(brand, 'manager'), { key: KEYS[brand], expiresOn })
    connections.setChannels(kit.ctx(brand, 'manager'), id, { links: Object.entries(channels).map(([channelId, accountId]) => ({ channelId, accountId })) })
  }

  // What went out in the last two days.
  const yesterday = addDays(today, -1)
  const start = Math.min(at(yesterday, '08:00'), kit.now - 20 * HOUR)
  await go(start)
  const past: [BrandId, Piece][] = [
    ['zero', { account: 'instagram', format: 'feed', files: ['zero-drops'], title: 'Dua tetes untuk kopi kantor', at: at(yesterday, '11:30'), caption: 'Botol kecil yang muat di laci meja. Dua tetes, aduk, kerja lagi.\n\nZERO Drops, manis tanpa gula.\n\n#ZERODrops #KopiKantor' }],
    ['zero', { account: 'tiktok', format: 'video', files: ['zero-reel'], title: 'Suara es batu dulu', at: at(yesterday, '12:00'), caption: 'Nyalakan suaranya. Es batu, susu, kopi, selesai.\n\n#kopisusu #tanpagula' }],
    ['jenang-gemi', { account: 'instagram', format: 'feed', files: ['jg-bowl'], title: 'Semangkuk hangat sebelum berangkat', at: at(yesterday, '09:00'), caption: 'Seduh, aduk, duduk sebentar. Pagi tidak harus terburu-buru.\n\n#JenangGemi #SarapanHangat' }],
  ]
  for (const [brand, piece] of past) if (piece.at > app.now() + 5 * MINUTE) await schedule(brand, write(brand, piece))
  await until(app.now() + MINUTE, 4000)
  await until(at(yesterday, '12:05'), 5 * MINUTE)

  // One that TikTok refused an hour ago, and refuses again for as long as nobody takes another video.
  await control({ refusals: [{ contains: 'versi dapur kantor', file: kit.asset('zero', 'zero-reel-2'), message: 'The music in this video is not available for business accounts.' }] })
  await go(kit.now - 3 * HOUR)
  await schedule('zero', write('zero', { account: 'tiktok', format: 'video', files: ['zero-reel-2'], title: 'Es kopi susu versi dapur kantor', at: kit.now - HOUR, caption: 'Resep es kopi susu versi dapur kantor. Tiga bahan, tanpa gula.\n\n#resepkopi #tanpagula' }))
  await until(kit.now - 3 * HOUR + MINUTE, 4000)
  await until(kit.now - HOUR - MINUTE, 20 * MINUTE)
  await until(kit.now - HOUR + 3 * MINUTE, 20_000)

  // Nothing is connected for ZFIT, so somebody has to post this by hand and say so.
  await go(kit.now - 26 * HOUR)
  write('zfit', { account: 'tiktok', format: 'video', files: ['zfit-reel'], title: 'Tiga gerakan sebelum mandi pagi', at: kit.now - 4 * HOUR, caption: 'Sepuluh menit, tanpa alat. Simpan dan coba besok pagi.\n\n#ZFIT #OlahragaPagi' })

  // Back to now. The next approved posts of each brand already wait at Buffer.
  await go(kit.now)
  const ahead: Record<string, Piece[]> = {
    zero: [
      { account: 'instagram', format: 'carousel', files: ['zero-slide-1', 'zero-slide-2', 'zero-slide-3'], title: 'Pilih rasa untuk akhir pekan', at: at(addDays(today, 1), '19:00'), caption: 'Tiga rasa, satu akhir pekan. Geser, lalu pilih yang pertama.\n\n#ZEROSyrup #AkhirPekan' },
      { account: 'facebook', format: 'feed', files: ['zero-group'], title: 'Rak dapur yang lengkap', at: at(addDays(today, 2), '10:00'), caption: 'Kopi, teh, es buah, atau pancake. Satu rak untuk semuanya. Rasa apa yang paling cepat habis di rumah Anda?' },
      { account: 'youtube', format: 'short', files: ['zero-reel'], title: 'Latte vanila dalam satu menit', at: at(addDays(today, 3), '17:00'), caption: 'Satu shot espresso, 150 ml susu, dua pompa sirup vanila. Aduk, selesai.' },
    ],
    'jenang-gemi': [
      { account: 'instagram', format: 'feed', files: ['jg-aren'], title: 'Gula aren untuk sore hujan', at: at(addDays(today, 1), '18:30'), caption: 'Hujan, selimut, dan semangkuk hangat rasa gula aren.\n\n#JenangGemi #GulaAren' },
      { account: 'facebook', format: 'feed', files: ['jg-box'], title: 'Satu kotak untuk seminggu', at: at(addDays(today, 3), '08:00'), caption: 'Satu kotak, tujuh pagi. Rasa mana yang masuk ke hari Senin Anda?' },
    ],
  }
  for (const [brand] of links) {
    const ready = () =>
      app.db.all<{ id: string }>(
        "SELECT p.id FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.brand_id=? AND p.status='approved' AND p.delivery='none' AND p.deleted_at IS NULL AND p.proposed_at IS NULL AND a.external_id IS NOT NULL AND p.scheduled_at > ? ORDER BY p.scheduled_at LIMIT 3",
        brand,
        kit.now + 10 * MINUTE,
      )
    if (ready().length < 2) for (const piece of ahead[brand]) write(brand, piece)
    for (const { id } of ready()) await schedule(brand, id)
  }
  // A video needs a moment at Buffer.
  await until(kit.now + 20_000, 4000)
  await control({ advance: -shift })
  Object.assign(app, { now: real, ctx: makeCtx })
}
