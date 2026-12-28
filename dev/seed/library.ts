import type { Seed } from './kit.ts'
import type { BrandId } from '../../shared/brands.ts'
import { DAY, HOUR } from '../../shared/time.ts'

/** What the demo files are called, what is in the picture, tags, who added it, and how many days ago. */
type File = [file: string, title: string, alt: string, tags: string[], who: 'creator' | 'manager', days: number]

const FILES: Record<BrandId, File[]> = {
  zero: [
    ['zero-coffee', 'Tiga rasa kopi di meja gelap', 'Tiga botol ZERO Syrup di atas batu gelap, dengan secangkir espresso dan semangkuk biji kopi', ['kopi', 'syrup'], 'creator', 44.2],
    ['zero-fruit', 'Rasa buah dengan stroberi dan mangga', 'Tiga botol ZERO Syrup rasa buah di antara stroberi, mangga, dan kayu manis', ['buah', 'syrup'], 'creator', 44.1],
    ['zero-group', 'Semua rasa berjajar', 'Dua baris botol ZERO Syrup dengan label aneka warna di latar abu-abu muda', ['syrup', 'katalog'], 'creator', 43.9],
    ['zero-drops', 'ZERO Drops plain, tutup terbuka', 'Botol tetes ZERO Drops dengan pipet terangkat dan satu tetes di ujungnya, latar hitam', ['drops', 'katalog'], 'manager', 42.3],
    ['zero-maple', 'Maple Syrup Topping, latar hitam', 'Botol gelap Maple Syrup Topping dengan label hijau dan putih', ['topping', 'katalog'], 'manager', 42.2],
    ['zero-mini', 'Meet ZERO Mini', 'Botol kecil ZERO Mini di tengah tulisan Meet Mini', ['mini', 'peluncuran'], 'manager', 41.8],
    ['zero-slide-1', 'Slide 1: coffee enhancer', 'Tiga botol rasa kopi dengan judul Coffee Enhancer', ['kopi', 'carousel'], 'creator', 40.4],
    ['zero-slide-2', 'Slide 2: drink enhancer', 'Botol rasa buah dengan judul Drink Enhancer', ['buah', 'carousel'], 'creator', 40.39],
    ['zero-slide-3', 'Slide 3: tanpa gula, karbo, kalori', 'Botol aneka rasa dengan tulisan ZERO Syrup, no gula, karbo, kalori', ['katalog', 'carousel'], 'creator', 40.38],
    ['zero-reel', 'Reel es kopi susu', 'Video tegak: botol rasa kopi di meja gelap', ['kopi', 'reel'], 'creator', 38.2],
    ['zero-reel-2', 'Reel es buah stroberi', 'Video tegak: botol rasa buah di antara stroberi dan mangga', ['buah', 'reel'], 'creator', 37.6],
  ],
  'jenang-gemi': [
    ['jg-original', 'Jenang rasa original', 'Semangkuk jenang cokelat muda rasa original di atas kain goni, dengan sendok putih', ['rasa', 'original'], 'creator', 44.3],
    ['jg-aren', 'Jenang rasa gula aren', 'Semangkuk jenang cokelat tua rasa gula aren di atas kain goni', ['rasa', 'gula aren'], 'creator', 44.29],
    ['jg-klepon', 'Jenang rasa klepon', 'Semangkuk jenang hijau rasa klepon di atas kain goni', ['rasa', 'klepon'], 'creator', 44.28],
    ['jg-vanilla', 'Jenang rasa vanila', 'Semangkuk jenang putih rasa vanila di atas kain goni', ['rasa', 'vanila'], 'creator', 44.27],
    ['jg-bowl', 'Jenang hangat dari dekat', 'Semangkuk jenang hangat dilihat dari samping', ['sarapan'], 'creator', 43.1],
    ['jg-bowls', 'Empat rasa di talenan', 'Empat mangkuk jenang aneka rasa di atas talenan kayu, dilihat dari atas', ['rasa', 'sarapan'], 'creator', 43],
    ['jg-box', 'Kotak dengan sachet terbuka', 'Kotak hijau Jenang Gemi Bubur dengan sachet yang terlihat, di atas talenan kayu', ['kemasan'], 'manager', 41.5],
    ['jg-home', 'Kotak di meja rumah', 'Kotak Jenang Gemi Bubur di meja kayu, seorang bapak duduk di belakangnya', ['kemasan', 'keluarga'], 'manager', 41.4],
    ['jg-banner', 'Banner hijau, lebar', 'Dua kotak Jenang Gemi Bubur di latar hijau', ['kemasan', 'banner'], 'manager', 41.3],
    ['jg-jamu', 'Jamu kunyit dalam cangkir', 'Secangkir jamu kunyit di antara mangkuk kunyit bubuk dan rempah', ['jamu'], 'creator', 39.7],
    ['jg-jamu-pour', 'Menuang jamu', 'Jamu dituang dari sachet ke cangkir kaca berisi es', ['jamu'], 'creator', 39.6],
    ['jg-reel', 'Reel semangkuk jenang', 'Video tegak: semangkuk jenang hangat', ['sarapan', 'reel'], 'creator', 37.9],
    ['jg-wide', 'Video kotak hijau, lebar', 'Video lebar: dua kotak Jenang Gemi Bubur di latar hijau', ['kemasan', 'video'], 'manager', 37.5],
  ],
  zfit: [
    ['zfit-acvs-1', 'ACV 1: sempurna untuk jamu', 'Dua gelas minuman apel dengan kayu manis, judul Sempurna untuk Jamu', ['acv', 'carousel'], 'creator', 43.6],
    ['zfit-acvs-2', 'ACV 2: segar tanpa asam', 'Gelas minuman merah dengan irisan apel dan es', ['acv', 'carousel'], 'creator', 43.59],
    ['zfit-acvs-3', 'ACV 3: dari cuka apel murni', 'Botol ACV Syrup merah dengan empat keterangan di sampingnya', ['acv', 'carousel'], 'creator', 43.58],
    ['zfit-acvs-4', 'ACV Syrup 250 ml', 'Botol ACV Syrup 250 ml, apel merah, dan seorang perempuan dengan segelas minuman', ['acv', 'peluncuran'], 'manager', 42.1],
    ['zfit-fiber-1', 'Fiber Syrup, merah muda', 'Botol Fiber Syrup merah muda dan seorang perempuan dengan segelas minuman', ['fiber'], 'manager', 41.9],
    ['zfit-fiber-2', 'Fiber Syrup tanpa rasa, hijau', 'Botol Fiber Syrup hijau tanpa rasa dan seorang laki-laki dengan segelas air', ['fiber'], 'manager', 41.8],
    ['zfit-reel', 'Reel Fiber Syrup', 'Video tegak: botol Fiber Syrup merah muda', ['fiber', 'reel'], 'creator', 38.4],
  ],
}

/**
 * Gives the demo files the words that a team would give them. It runs last, because the other parts find their files under the names
 * from dev/media. Those names are what somebody uploaded, so this is no change that belongs in the history.
 */
export function seed(kit: Seed) {
  const { db } = kit.app
  db.tx(() => {
    for (const [brand, files] of Object.entries(FILES) as [BrandId, File[]][])
      for (const [file, title, alt, tags, who, days] of files) {
        const { actor } = kit.ctx(brand, who)
        const by = JSON.stringify({ type: actor.type, id: actor.id, name: actor.name })
        db.run('UPDATE assets SET title=?, alt=?, tags=?, created_by=?, created_at=? WHERE id=?', title, alt, JSON.stringify(tags), by, Math.round(kit.now - days * DAY - 2 * HOUR), kit.asset(brand, file))
      }
  })
}
