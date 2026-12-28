import type { Seed } from './kit.ts'
import type { BrandId } from '../../shared/brands.ts'
import type { Format, Platform } from '../../shared/platforms.ts'
import { DAY, HOUR, MINUTE, addDays, at, dayOf } from '../../shared/time.ts'
import * as posts from '../../server/modules/posts/service.ts'

/**
 * Five weeks back and four weeks ahead for each brand. The words are invented, on the brands' own product photos, and promise nothing
 * about health. Days count from the day on which the demo starts, so the calendar is always full around today.
 */
type State = 'draft' | 'review' | 'sent_back' | 'changed' | 'hold' | 'approved' | 'proposed'
type Idea = {
  title: string
  /** One line per account: network, format, time, and the account when it is not the first one of its network. A day without a time belongs to no date yet. */
  on: [Platform, Format, string, string?][]
  /** Days from today, or null for something without a date. */
  day: number | null
  files: string[]
  caption: string
  comment?: string
  state?: State
  by?: 'creator' | 'claude' | 'approver'
  /** What the reviewer wrote. */
  note?: string
  /** What the caption was before it was changed. */
  was?: string
  /** The files before, when those were changed as well. */
  wasFiles?: string[]
  /** What the writer says that changed. */
  reply?: string
  /** For a suggested time: days from today and the time. */
  rather?: [number, string]
  /** Words in the name of the campaign that this belongs to. */
  campaign?: string
}

/** ZERO has a second account on Instagram, as real brands do, so everybody can see that each post says where it goes. */
export const RECIPES = 'ac_zero_resep'

const ZERO: Idea[] = [
  /* ---- Live ---- */
  { title: 'Kenalan dengan ZERO Syrup', day: -34, on: [['instagram', 'carousel', '11:30']], files: ['zero-slide-3', 'zero-slide-1', 'zero-slide-2'], campaign: 'kopi',
    caption: 'Manisnya dapat, gulanya nol.\n\nGeser untuk kenalan dengan ZERO Syrup, dari kopi pagi sampai es buah sore. Rasa mana yang mau Anda coba duluan?\n\n#ZEROSyrup #TanpaGula #KopiSusu' },
  { title: 'Es kopi susu dalam 8 detik', day: -31, on: [['tiktok', 'video', '20:00']], files: ['zero-reel'], campaign: 'kopi',
    caption: 'Es batu, susu, kopi, lalu ZERO Syrup rasa hazelnut. Sudah. Simpan dulu, bikin besok pagi ☕\n\n#kopisusu #resepkopi #tanpagula' },
  { title: 'Semua rasa dalam satu foto', day: -28, on: [['facebook', 'feed', '10:00']], files: ['zero-group'],
    caption: 'Delapan rasa, satu rak dapur. Tim kopi, tim teh, atau tim es buah? Tulis rasa favorit Anda di komentar.' },
  { title: 'ZERO Drops di meja kantor', day: -26, on: [['instagram', 'feed', '19:00']], files: ['zero-drops'],
    caption: 'Botol kecil yang muat di laci. Dua tetes untuk kopi kantor, tiga untuk teh sore.\n\nZERO Drops, manis tanpa gula dan tanpa ribet.\n\n#ZERODrops #KopiKantor' },
  { title: 'Es kopi susu tanpa gula, resep 1 menit', day: -24, on: [['youtube', 'short', '17:00']], files: ['zero-reel'], campaign: 'kopi',
    caption: 'Resep: 1 shot espresso, 150 ml susu, 2 pompa ZERO Syrup rasa vanila, es batu secukupnya. Aduk, selesai.\n\nBahan dan produknya ada di zerofoods.id' },
  { title: 'Es buah stroberi untuk akhir pekan', day: -21, on: [['instagram', 'reel', '19:00'], ['tiktok', 'video', '20:00']], files: ['zero-reel-2'], campaign: 'segar',
    caption: 'Stroberi, mangga, soda, dan satu tuang ZERO Syrup. Segarnya sampai tetes terakhir 🍓\n\n#EsBuah #MinumanSegar #TanpaGula' },
  { title: 'Pancake hari Minggu', day: -18, on: [['instagram', 'feed', '11:30']], files: ['zero-maple'],
    caption: 'Pancake hangat, mentega, lalu siram pelan-pelan.\n\nMaple Syrup Topping dari ZERO: manis, kental, tanpa gula.\n\n#Pancake #SarapanMinggu' },
  { title: 'Tiga cara pakai satu botol', day: -15, on: [['facebook', 'carousel', '10:00']], files: ['zero-coffee', 'zero-fruit', 'zero-maple'],
    caption: 'Satu botol untuk kopi, es buah, dan topping roti. Mana yang paling sering Anda buat di rumah?' },
  { title: 'Rasa apa untuk kopi hitam?', day: -12, on: [['instagram', 'feed', '19:00']], files: ['zero-coffee'], campaign: 'kopi',
    caption: 'Kopi hitam punya tiga teman baik: vanila, hazelnut, dan karamel.\n\nPilih satu, lalu ceritakan alasannya di komentar.\n\n#KopiHitam #ZEROSyrup' },
  { title: 'Mangga atau stroberi?', day: -9, on: [['tiktok', 'carousel', '12:00'], ['instagram', 'carousel', '19:00']], files: ['zero-fruit', 'zero-slide-2', 'zero-group'], campaign: 'segar',
    caption: 'Geser, lalu jawab jujur: tim mangga atau tim stroberi?\n\n#EsBuah #ZEROSyrup #MinumanSegar' },
  { title: 'Resep es teh lemon', day: -8, on: [['instagram', 'carousel', '12:30', RECIPES]], files: ['zero-fruit', 'zero-slide-2'], campaign: 'segar',
    caption: 'Teh hitam, setengah lemon, es batu, satu tuang ZERO Syrup.\n\nTakarannya ada di gambar kedua. Simpan, lalu bikin nanti siang.\n\n#ResepMinuman #EsTeh' },
  { title: 'Kopi susu rasa karamel', day: -6, on: [['instagram', 'reel', '19:00']], files: ['zero-reel'], campaign: 'kopi',
    caption: 'Suara es batunya dulu, baru kopinya.\n\nKaramel tanpa gula untuk sore yang panjang ☕\n\n#KopiSusu #ResepKopi' },
  { title: 'Stok akhir bulan sudah aman', day: -4, on: [['facebook', 'feed', '10:00']], files: ['zero-group'],
    caption: 'Rak sudah penuh lagi. Semua rasa ZERO Syrup siap dikirim dari gudang hari ini.\n\nPesan di zerofoods.id' },
  { title: 'Teh sore pakai Drops', day: -3, on: [['tiktok', 'video', '12:00']], files: ['zero-reel-2'],
    caption: 'Teh, dua tetes, aduk. Itu saja 🍵\n\n#TehSore #ZERODrops' },
  { title: 'Tebak rasa dari warnanya', day: -1, on: [['instagram', 'carousel', '19:00']], files: ['zero-slide-2', 'zero-fruit', 'zero-slide-3'], campaign: 'segar',
    caption: 'Merah, kuning, oranye. Bisa tebak semuanya?\n\nJawabannya ada di slide terakhir.\n\n#TebakRasa #ZEROSyrup' },

  /* ---- Ahead ---- */
  { title: 'Es kopi aren tanpa gula', day: 0, on: [['instagram', 'feed', '19:00']], files: ['zero-coffee'], state: 'approved', campaign: 'kopi',
    caption: 'Rasa aren yang akrab, tanpa gula tambahan.\n\nTuang ke gelas tinggi, tambah susu, jangan lupa es batunya.\n\n#EsKopiAren #TanpaGula' },
  { title: 'Kopi susu untuk yang lembur', day: 0, on: [['tiktok', 'video', '20:00']], files: ['zero-reel'], state: 'review', campaign: 'kopi',
    caption: 'Masih ada satu revisi lagi? Bikin ini dulu, lima menit saja ☕\n\n#Lembur #KopiSusu #AnakKantor' },
  { title: 'Lima ide minuman untuk arisan', day: 1, on: [['facebook', 'carousel', '10:00'], ['instagram', 'carousel', '11:30']], files: ['zero-slide-3', 'zero-fruit', 'zero-coffee', 'zero-slide-2', 'zero-group'], state: 'review', campaign: 'segar',
    caption: 'Tamu datang sebentar lagi? Lima minuman ini bisa jadi dalam sepuluh menit.\n\n1. Es kopi aren\n2. Soda stroberi\n3. Es mangga\n4. Teh vanila dingin\n5. Susu karamel\n\nSimpan untuk arisan berikutnya.\n\n#IdeArisan #MinumanSegar' },
  { title: 'Cerita pagi: kopi apa hari ini?', day: 2, on: [['instagram', 'story', '09:00']], files: ['zero-mini'], state: 'approved',
    caption: '' },
  { title: 'Cara bikin latte vanila di rumah', day: 2, on: [['youtube', 'short', '17:00']], files: ['zero-reel'], state: 'approved', campaign: 'kopi',
    caption: 'Tanpa mesin kopi. Cukup kocok susu di botol tertutup, tuang ke espresso, lalu tambah ZERO Syrup rasa vanila.\n\nBelanja di zerofoods.id' },
  { title: 'Peluncuran ZERO Mini: teaser', day: 3, on: [['instagram', 'story', '09:00']], files: ['zero-mini'], state: 'approved', campaign: 'mini',
    caption: 'Kecil, tapi datang hari ini.' },
  { title: 'Peluncuran ZERO Mini', day: 3, on: [['instagram', 'reel', '11:30'], ['tiktok', 'video', '12:00'], ['facebook', 'reel', '13:00']], files: ['zero-reel-2'], state: 'review', by: 'claude', campaign: 'mini',
    caption: 'Meet Mini.\n\nBotol kecil untuk tas, laci kantor, dan koper. Rasanya sama, ukurannya pas untuk dibawa ke mana saja.\n\nSudah ada di zerofoods.id mulai hari ini.\n\n#ZEROMini #TanpaGula' },
  { title: 'ZERO Mini: muat di mana saja?', day: 3, on: [['youtube', 'short', '17:00']], files: ['zero-reel-2'], state: 'approved', campaign: 'mini',
    caption: 'Tas kecil, laci kantor, koper kabin. Kami coba semuanya.' },
  { title: 'Mini atau botol besar?', day: 4, on: [['instagram', 'feed', '19:00']], files: ['zero-mini'], state: 'sent_back', campaign: 'mini',
    note: 'Fotonya sudah bagus. Kalimat pertama masih terlalu umum. Mulai dari momennya, misalnya saat packing koper.',
    caption: 'ZERO Mini hadir untuk melengkapi hari Anda.\n\nPilih Mini untuk dibawa, botol besar untuk di rumah.\n\n#ZEROMini' },
  { title: 'Resep es kopi untuk akhir pekan', day: 4, on: [['instagram', 'reel', '12:30', RECIPES]], files: ['zero-reel'], state: 'review', campaign: 'kopi',
    caption: 'Satu teko untuk berempat: 4 shot espresso, 600 ml susu, 8 pompa ZERO Syrup rasa hazelnut.\n\nSimpan resepnya untuk akhir pekan ini.\n\n#ResepKopi #AkhirPekan' },
  { title: 'Empat rasa untuk es batu warna-warni', day: 5, on: [['tiktok', 'carousel', '12:00']], files: ['zero-fruit', 'zero-group', 'zero-slide-2'], state: 'changed', campaign: 'segar',
    was: 'Es batu warna-warni pakai ZERO Syrup. Yuk bikin!',
    wasFiles: ['zero-group', 'zero-fruit', 'zero-slide-2'],
    note: 'Langkahnya belum jelas. Tulis urutannya supaya orang bisa langsung ikut.',
    reply: 'Langkahnya sudah saya tulis satu per satu, dan foto stroberi saya pindah ke depan.',
    caption: '1. Campur air dan ZERO Syrup\n2. Tuang ke cetakan\n3. Bekukan semalam\n4. Masukkan ke soda dingin\n\nWarna mana yang Anda pilih?\n\n#EsBatu #MinumanSegar' },
  { title: 'Pertanyaan minggu ini', day: 6, on: [['facebook', 'text', '10:00']], files: [], state: 'draft',
    caption: 'Pertanyaan untuk pencinta kopi: susu dulu, atau kopi dulu? Kami masih berdebat di kantor.' },
  { title: 'Paket hemat tiga botol', day: 8, on: [['instagram', 'feed', '19:00']], files: ['zero-group'], state: 'hold',
    note: 'Menunggu tim penjualan memastikan isi paketnya.',
    caption: 'Tiga botol, bebas pilih rasa, satu ongkir.\n\nPaketnya bisa dipilih di zerofoods.id\n\n#ZEROSyrup' },
  { title: 'Lima topping pancake', day: 9, on: [['instagram', 'carousel', '11:30']], files: ['zero-maple', 'zero-fruit', 'zero-slide-3'], state: 'proposed', rather: [10, '19:00'],
    note: 'Malam Minggu biasanya lebih ramai untuk resep.',
    caption: 'Pisang, stroberi, kacang, keju, atau maple saja?\n\nSusun versi Anda, lalu tandai kami.\n\n#Pancake #SarapanMinggu' },
  { title: 'Reaksi pertama coba rasa mangga', day: 10, on: [['tiktok', 'video', '20:00']], files: ['zero-reel-2'], state: 'draft', campaign: 'segar',
    caption: 'Kami minta tiga teman kantor mencoba tanpa melihat labelnya.' },
  { title: 'Kirim sebelum jam dua', day: 11, on: [['facebook', 'feed', '10:00']], files: ['zero-drops'], state: 'approved',
    caption: 'Pesanan yang masuk sebelum pukul 14.00 kami kirim di hari yang sama, Senin sampai Sabtu.\n\nzerofoods.id' },
  { title: 'Es teh vanila tiga lapis', day: 13, on: [['instagram', 'reel', '19:00']], files: ['zero-reel'], state: 'changed', campaign: 'segar',
    was: 'Es teh vanila tiga lapis yang cantik dan enak. Coba sekarang juga!',
    note: 'Ajakannya terlalu memaksa. Buat lebih santai.',
    reply: 'Ajakan di akhir saya ganti dengan pertanyaan.',
    caption: 'Teh di bawah, susu di tengah, vanila di atas. Jangan diaduk dulu, foto dulu.\n\nTim aduk atau tim lapis?\n\n#EsTeh #ZEROSyrup' },
  { title: 'Resep puding karamel', day: 12, on: [['instagram', 'feed', '12:30', RECIPES]], files: ['zero-maple'], state: 'draft',
    caption: 'Tiga bahan dan satu kulkas. Takarannya sedang kami coba sekali lagi.' },
  { title: 'Isi kulkas tim ZERO', day: 15, on: [['instagram', 'carousel', '19:00']], files: ['zero-slide-1', 'zero-group', 'zero-drops', 'zero-maple'], state: 'review', by: 'claude',
    caption: 'Kami buka kulkas kantor. Ternyata isinya bisa ditebak.\n\nBotol mana yang selalu ada di kulkas Anda?\n\n#DiBalikLayar #ZEROSyrup' },
  { title: 'Kopi tubruk rasa hazelnut', day: 17, on: [['instagram', 'feed', '11:30']], files: ['zero-coffee'], state: 'approved', campaign: 'kopi',
    caption: 'Yang klasik, dengan satu tuang hazelnut. Tunggu ampasnya turun, lalu nikmati pelan-pelan.\n\n#KopiTubruk' },
  { title: 'Tantangan 7 hari tanpa gula pasir', day: 20, on: [['tiktok', 'video', '20:00']], files: ['zero-reel'], state: 'draft',
    caption: 'Hari pertama dari tujuh. Siapa ikut?' },
  { title: 'Belanja bulanan sudah termasuk ZERO?', day: 24, on: [['facebook', 'feed', '10:00']], files: ['zero-group'], state: 'draft',
    caption: 'Beras, minyak, kopi, ZERO. Daftarnya sudah lengkap?' },
  { title: 'Kolaborasi dengan kedai kopi', day: null, on: [['instagram', 'feed', '19:00']], files: ['zero-coffee'], state: 'draft',
    caption: 'Satu hari, satu kedai, satu menu baru. Detailnya menyusul.' },
  { title: 'Tanya jawab: disimpan di mana?', day: null, on: [['facebook', 'text', '10:00']], files: [], state: 'review',
    caption: 'Banyak yang bertanya: setelah dibuka, ZERO Syrup disimpan di mana? Tutup rapat dan taruh di tempat sejuk. Petunjuk lengkapnya ada di label belakang.' },
  { title: 'Resep mocktail stroberi', day: null, on: [['tiktok', 'video', '20:00']], files: ['zero-reel-2'], state: 'sent_back', campaign: 'segar',
    note: 'Tolong pilih tanggalnya sendiri setelah videonya dipotong jadi lebih pendek.',
    caption: 'Stroberi, daun mint, soda, ZERO Syrup. Gelasnya bebas.' },
]

const JENANG: Idea[] = [
  /* ---- Live ---- */
  { title: 'Empat rasa bubur di satu meja', day: -33, on: [['instagram', 'feed', '18:30']], files: ['jg-bowls'], campaign: 'sarapan',
    caption: 'Original, vanila, gula aren, klepon.\n\nMangkuk mana yang habis duluan di rumah Anda?\n\n#JenangGemi #BuburTradisional' },
  { title: 'Seduh, aduk, sarapan', day: -29, on: [['tiktok', 'video', '19:30']], files: ['jg-reel'], campaign: 'sarapan',
    caption: 'Air hangat, satu saset, aduk sampai kental. Sarapan siap sebelum anak-anak selesai pakai sepatu.\n\n#SarapanPraktis #JenangGemi' },
  { title: 'Kemasan yang menemani dapur', day: -25, on: [['facebook', 'feed', '08:00']], files: ['jg-home'],
    caption: 'Sudah ada di dapur Ibu? Kirim foto kemasannya di komentar, kami suka melihat dapur-dapur Anda.' },
  { title: 'Kenali setiap rasanya', day: -21, on: [['instagram', 'carousel', '18:30']], files: ['jg-original', 'jg-aren', 'jg-klepon', 'jg-vanilla'], campaign: 'sarapan',
    caption: 'Geser untuk mengenal keempat rasa Bubur Jenang Gemi. Yang hijau itu klepon 🌿\n\n#BuburGarut #JenangGemi' },
  { title: 'Isi kotak Bubur Jenang Gemi', day: -17, on: [['shopee', 'video', '19:00']], files: ['jg-wide'],
    caption: 'Lihat isi kotaknya sebelum membeli.' },
  { title: 'Jamu sore, tinggal seduh', day: -14, on: [['instagram', 'feed', '18:30']], files: ['jg-jamu-pour'], campaign: 'jamu',
    caption: 'Aroma kunyit yang akrab sejak kecil, sekarang dalam saset.\n\nSeduh dengan air hangat, atau tuang ke gelas berisi es.\n\n#JamuJenangGemi #JamuSore' },
  { title: 'Bubur klepon untuk si manis', day: -10, on: [['instagram', 'reel', '18:30'], ['tiktok', 'video', '19:30']], files: ['jg-reel'], campaign: 'sarapan',
    caption: 'Hijau, wangi pandan, tanpa ribet. Tambah kelapa parut kalau ada.\n\n#Klepon #SarapanPraktis' },
  { title: 'Jajanan pasar versi semangkuk', day: -7, on: [['facebook', 'carousel', '08:00']], files: ['jg-klepon', 'jg-aren'],
    caption: 'Rasa jajanan pasar, hangat dalam satu mangkuk. Klepon atau gula aren untuk pagi ini?' },
  { title: 'Rempah yang kami pilih', day: -4, on: [['instagram', 'feed', '18:30']], files: ['jg-jamu'], campaign: 'jamu',
    caption: 'Kunyit, asam, dan sedikit jahe. Resepnya sederhana, takarannya yang kami jaga.\n\n#JamuJenangGemi' },
  { title: 'Bubur original, topping bebas', day: -2, on: [['instagram', 'feed', '09:00']], files: ['jg-original'], campaign: 'sarapan',
    caption: 'Pisang, kacang, atau polos saja?\n\nTulis topping andalan keluarga Anda.\n\n#BuburPagi #JenangGemi' },

  /* ---- Ahead ---- */
  { title: 'Bubur gula aren untuk malam hujan', day: 0, on: [['instagram', 'feed', '18:30']], files: ['jg-aren'], state: 'approved', campaign: 'sarapan',
    caption: 'Hujan di luar, semangkuk hangat di tangan.\n\nBubur Jenang Gemi rasa gula aren, siap dalam dua menit.\n\n#BuburAren #MalamHujan' },
  { title: 'Sarapan sebelum berangkat sekolah', day: 1, on: [['facebook', 'feed', '08:00'], ['tiktok', 'video', '19:30']], files: ['jg-reel'], state: 'review', campaign: 'sarapan',
    caption: 'Dua menit cukup: buka saset, tuang air hangat, aduk. Anak-anak makan sambil cari kaus kaki.\n\n#SarapanAnak #JenangGemi' },
  { title: 'Bubur di meja makan nenek', day: 2, on: [['instagram', 'carousel', '18:30']], files: ['jg-bowls', 'jg-home', 'jg-original'], state: 'review', by: 'claude', campaign: 'sarapan',
    caption: 'Ada rasa yang selalu mengingatkan pada rumah nenek.\n\nKalau Anda, bubur apa yang paling diingat?\n\n#CeritaDapur #JenangGemi' },
  { title: 'Jamu pagi: seduh atau dingin?', day: 3, on: [['instagram', 'story', '09:00']], files: ['jg-jamu-pour'], state: 'approved', campaign: 'jamu',
    caption: '' },
  { title: 'Cara seduh yang benar', day: 3, on: [['shopee', 'video', '19:00']], files: ['jg-wide'], state: 'approved',
    caption: 'Dua menit dari kotak ke mangkuk.' },
  { title: 'Bubur vanila dan buah potong', day: 3, on: [['facebook', 'feed', '08:00'], ['instagram', 'feed', '18:30']], files: ['jg-vanilla'], state: 'review', campaign: 'sarapan',
    caption: 'Pepaya, pisang, atau naga? Bubur vanila cocok dengan semuanya.\n\n#BuburVanila #JenangGemi' },
  { title: 'Hampers untuk orang tua', day: 5, on: [['instagram', 'feed', '18:30']], files: ['jg-box'], state: 'sent_back',
    note: 'Bagus, tapi jangan tulis “paling murah”. Sebutkan isinya saja.',
    caption: 'Hampers paling murah untuk orang tua tercinta. Isinya bubur dan jamu pilihan.' },
  { title: 'Jamu untuk teman kerja', day: 6, on: [['facebook', 'feed', '08:00']], files: ['jg-jamu'], state: 'changed', campaign: 'jamu',
    was: 'Minum jamu supaya tidak gampang sakit di kantor!',
    note: 'Jangan menjanjikan kesehatan. Ceritakan rasanya dan momennya.',
    reply: 'Janji soal kesehatan sudah saya hapus. Sekarang tentang istirahat sore bersama rekan kerja.',
    caption: 'Pukul empat sore, satu teko jamu di pantry, dan obrolan yang akhirnya selesai juga.\n\nSiapa rekan kerja yang selalu minta tambah?' },
  { title: 'Rasa baru: bocoran pertama', day: 8, on: [['instagram', 'carousel', '18:30']], files: ['jg-banner', 'jg-box'], state: 'hold',
    note: 'Tunggu sampai nama rasa barunya resmi.',
    caption: 'Ada yang baru di dapur kami. Tebak dari warnanya.\n\n#JenangGemi' },
  { title: 'Bubur untuk bekal kantor', day: 10, on: [['instagram', 'feed', '09:00']], files: ['jg-bowl'], state: 'proposed', rather: [11, '07:00'],
    note: 'Lebih pas sebelum orang berangkat kerja.',
    caption: 'Bawa sasetnya, seduh di pantry. Bekal paling ringan minggu ini.\n\n#BekalKantor #JenangGemi' },
  { title: 'Suara sendok di mangkuk', day: 13, on: [['tiktok', 'video', '19:30']], files: ['jg-reel'], state: 'draft',
    caption: 'Nyalakan suaranya 🔊' },
  { title: 'Resep bubur klepon kelapa', day: 16, on: [['instagram', 'reel', '18:30']], files: ['jg-reel'], state: 'review', by: 'claude', campaign: 'sarapan',
    caption: 'Bubur klepon, kelapa parut, sedikit gula aren cair. Tiga bahan, satu mangkuk.\n\nSimpan resepnya untuk akhir pekan.\n\n#ResepBubur #Klepon' },
  { title: 'Terima kasih, pelanggan setia', day: 22, on: [['facebook', 'feed', '08:00']], files: ['jg-home'], state: 'draft',
    caption: 'Terima kasih sudah menyimpan satu tempat untuk kami di dapur Anda.' },
  { title: 'Kunjungan ke dapur produksi', day: null, on: [['instagram', 'carousel', '18:30']], files: ['jg-box', 'jg-banner', 'jg-bowls'], state: 'draft',
    caption: 'Bagaimana sebuah saset dibuat? Kami ajak Anda melihatnya.' },
  { title: 'Pertanyaan yang sering masuk', day: null, on: [['facebook', 'feed', '08:00']], files: ['jg-box'], state: 'review',
    caption: 'Satu kotak isinya berapa saset? Lima belas, cukup untuk dua minggu sarapan.' },
]

const ZFIT: Idea[] = [
  /* ---- Live ---- */
  { title: 'Kenalan dengan Fiber Syrup', day: -32, on: [['instagram', 'carousel', '18:00']], files: ['zfit-fiber-1', 'zfit-fiber-2'], campaign: 'serat',
    caption: '6 gram serat dalam satu sajian, tanpa gula.\n\nTuang ke air dingin sebelum berangkat latihan.\n\n#ZFIT #FiberSyrup' },
  { title: 'Isi botol minum ala ZFIT', day: -27, on: [['tiktok', 'video', '18:30']], files: ['zfit-reel'], campaign: 'serat',
    caption: 'Air, es, satu tuang Fiber Syrup. Kocok sambil jalan ke gym 💪\n\n#BotolMinum #ZFIT' },
  { title: 'Cuka apel yang enak diminum', day: -22, on: [['instagram', 'feed', '07:00']], files: ['zfit-acvs-2'], campaign: 'acv',
    caption: 'Rasa apelnya dapat, asamnya bersahabat.\n\nApple Cider Vinegar Syrup, tanpa gula.\n\n#ACV #ZFIT' },
  { title: 'Rutinitas setelah lari pagi', day: -16, on: [['instagram', 'reel', '18:00'], ['tiktok', 'video', '18:30']], files: ['zfit-reel'],
    caption: 'Pulang lari, buka kulkas, tuang, minum. Rutinitas yang gampang diulang besok.\n\n#LariPagi #ZFIT' },
  { title: 'Empat hal tentang ACV Syrup', day: -11, on: [['instagram', 'carousel', '18:00']], files: ['zfit-acvs-3', 'zfit-acvs-1', 'zfit-acvs-2', 'zfit-acvs-4'], campaign: 'acv',
    caption: 'Apa isinya, bagaimana rasanya, kapan diminum, dan berapa takarannya.\n\nGeser untuk empat jawabannya.\n\n#ACV #ZFIT' },
  { title: 'Tim pagi atau tim malam?', day: -6, on: [['instagram', 'feed', '07:00']], files: ['zfit-fiber-2'],
    caption: 'Latihan jam lima pagi atau jam delapan malam?\n\nYang penting berangkat. Tulis jam latihan Anda di komentar.\n\n#JadwalLatihan #ZFIT' },
  { title: 'Soda apel sesudah latihan', day: -2, on: [['tiktok', 'video', '18:30']], files: ['zfit-reel'], campaign: 'acv',
    caption: 'Soda tawar, es, ACV Syrup. Rasanya seperti hadiah kecil 🍎\n\n#ACV #MinumanSegar' },

  /* ---- Ahead ---- */
  { title: 'Senin, waktunya mulai lagi', day: 0, on: [['instagram', 'feed', '18:00']], files: ['zfit-acvs-4'], state: 'approved', campaign: 'acv',
    caption: 'Tidak perlu sempurna, cukup mulai.\n\nSepatu dipakai, botol diisi, berangkat.\n\n#MulaiLagi #ZFIT' },
  { title: 'Tiga gerakan tanpa alat', day: 1, on: [['instagram', 'reel', '18:00'], ['tiktok', 'video', '18:30']], files: ['zfit-reel'], state: 'review', campaign: 'serat',
    caption: 'Squat, plank, push-up. Tiga putaran, sepuluh menit, di kamar kos juga bisa.\n\n#LatihanDiRumah #ZFIT' },
  { title: 'Fiber Syrup di jus favorit', day: 2, on: [['instagram', 'carousel', '18:00']], files: ['zfit-fiber-1', 'zfit-fiber-2', 'zfit-acvs-2'], state: 'approved', campaign: 'serat',
    caption: 'Jeruk, apel, atau nanas? Tambahkan satu tuang, rasanya tetap jus favorit Anda.\n\n#FiberSyrup #ZFIT' },
  { title: 'Cerita: isi tas gym', day: 3, on: [['instagram', 'story', '07:00']], files: ['zfit-reel'], state: 'approved',
    caption: '' },
  { title: 'Isi tas gym tim ZFIT', day: 3, on: [['tiktok', 'video', '18:30']], files: ['zfit-reel'], state: 'review', by: 'claude',
    caption: 'Handuk, sepatu, headset yang selalu kusut, dan satu botol ZFIT.\n\nApa yang selalu tertinggal di rumah?\n\n#TasGym #ZFIT' },
  { title: 'Bukan soal kuat-kuatan', day: 4, on: [['instagram', 'feed', '07:00']], files: ['zfit-fiber-1'], state: 'sent_back', campaign: 'serat',
    note: 'Kata “membakar lemak” harus hilang. Kita tidak menjanjikan hasil.',
    caption: 'Latihan rutin dan Fiber Syrup membantu membakar lemak lebih cepat.' },
  { title: 'ACV Syrup dan soda dingin', day: 6, on: [['instagram', 'feed', '18:00']], files: ['zfit-acvs-1'], state: 'changed', campaign: 'acv',
    was: 'ACV Syrup bikin badan langsing. Buktikan!',
    note: 'Jangan menjanjikan bentuk tubuh. Fokus ke rasa.',
    reply: 'Janji soal badan sudah saya hapus. Sekarang resep sederhana dengan takarannya.',
    caption: '20 ml ACV Syrup, 180 ml soda dingin, es batu penuh.\n\nAsam segar, manis tipis, tanpa gula.\n\n#ResepSoda #ZFIT' },
  { title: 'Kelas lari bareng komunitas', day: 8, on: [['instagram', 'feed', '18:00']], files: ['zfit-fiber-2'], state: 'hold',
    note: 'Lokasinya belum pasti.',
    caption: 'Lari santai 5K, terbuka untuk semua. Tempat dan jamnya kami umumkan di sini.' },
  { title: 'Hari istirahat juga latihan', day: 10, on: [['instagram', 'carousel', '07:00']], files: ['zfit-acvs-2', 'zfit-acvs-1'], state: 'proposed', rather: [13, '18:00'],
    note: 'Lebih cocok untuk hari Minggu.',
    caption: 'Tidur cukup, jalan santai, minum yang segar.\n\nBesok lanjut lagi.\n\n#RestDay #ZFIT' },
  { title: 'Tantangan 30 hari bergerak', day: 14, on: [['tiktok', 'video', '18:30']], files: ['zfit-reel'], state: 'draft',
    caption: 'Hari ke-1 dari 30.' },
  { title: 'Botol baru, rasa lama', day: 19, on: [['instagram', 'feed', '18:00']], files: ['zfit-acvs-3'], state: 'draft', campaign: 'acv',
    caption: 'Labelnya berubah, isinya tetap.' },
  { title: 'Tanya pelatih', day: null, on: [['instagram', 'feed', '18:00']], files: ['zfit-fiber-2'], state: 'draft',
    caption: 'Kumpulkan pertanyaan Anda. Pelatih kami menjawab minggu depan.' },
]

const LIVE_AT: Partial<Record<Platform, string>> = { instagram: 'instagram', tiktok: 'tiktok', facebook: 'facebook', youtube: 'youtube', shopee: 'shopee' }

export async function seed(kit: Seed) {
  const today = dayOf(kit.now)
  let live = 0
  kit.app.db.run("INSERT OR IGNORE INTO accounts (id, brand_id, platform, handle, name, slots, sort, created_at) VALUES (?, 'zero', 'instagram', 'zeroresep.demo', 'ZERO Resep', '[\"12:30\"]', 1, ?)", RECIPES, kit.now - 120 * DAY)
  for (const [brand, ideas] of [['zero', ZERO], ['jenang-gemi', JENANG], ['zfit', ZFIT]] as [BrandId, Idea[]][]) {
    const campaigns = kit.app.db.all<{ id: string; name: string; status: string }>('SELECT id, name, status FROM campaigns WHERE brand_id=? AND archived_at IS NULL ORDER BY seq', brand)
    /** Campaigns are another part of the demo. A word in the name decides, otherwise the same word always gets the same one. */
    const words = [...new Set(ideas.map((i) => i.campaign).filter(Boolean))]
    const campaignOf = (idea: Idea) => {
      if (!idea.campaign || !campaigns.length) return null
      return (campaigns.find((c) => c.name.toLowerCase().includes(idea.campaign!)) ?? campaigns[words.indexOf(idea.campaign) % campaigns.length]).id
    }
    /** The same person, at another moment. */
    const when = (moment: number, who: 'creator' | 'approver' | 'claude') => kit.at(Math.min(moment, kit.now), () => kit.ctx(brand, who))
    const versionOf = (id: string) => kit.app.db.get<{ version: number; revision: number }>('SELECT version, revision FROM posts WHERE id=?', id)!

    for (const [n, idea] of ideas.entries()) {
      const time = (clock: string, day = idea.day) => {
        if (day === null) return null
        const moment = at(addDays(today, day), clock)
        // Late in the evening, what was planned for tonight has already gone out or waits for tomorrow.
        return day === 0 && moment < kit.now + 20 * MINUTE && idea.state !== 'approved' ? moment + DAY : moment
      }
      const first = time(idea.on[0][2])
      const begun = Math.min(kit.now - (3 + (n % 4)) * HOUR, (first ?? kit.now) - 5 * DAY) - (n % 7) * 23 * MINUTE
      const state = idea.state ?? 'approved'
      const writer = idea.by ?? 'creator'
      const media = (files: string[]) => files.map((name) => ({ assetId: kit.asset(brand, name), alt: idea.title }))
      const { ids } = posts.createPosts(when(begun, writer), {
        campaignId: campaignOf(idea),
        submit: state !== 'draft',
        note: idea.by === 'claude' ? 'Draf dari rencana minggu ini. Silakan diperiksa.' : undefined,
        posts: idea.on.map(([platform, format, clock, account]) => ({
          accountId: account ?? kit.account(brand, platform),
          format,
          title: idea.title,
          caption: idea.was ?? idea.caption,
          firstComment: idea.comment ?? '',
          media: media(idea.wasFiles ?? idea.files),
          scheduledAt: time(clock),
        })),
      })
      const decided = begun + 40 * MINUTE
      for (const [i, id] of ids.entries()) {
        const { version, revision } = versionOf(id)
        const judge = when(decided + i * MINUTE, 'approver')
        if (state === 'sent_back' || state === 'changed') await posts.sendBackPost(judge, id, { version, note: idea.note! })
        if (state === 'hold') await posts.holdPost(judge, id, { version, note: idea.note })
        if (state === 'approved' || state === 'proposed') posts.approvePost(judge, id, { version, revision })
        if (state === 'changed') await posts.revisePost(when(decided + 90 * MINUTE, 'claude'), id, { version: versionOf(id).version, caption: idea.caption, ...(idea.wasFiles ? { media: media(idea.files) } : {}), note: idea.reply, submit: true })
        if (state === 'proposed') posts.proposeTime(when(decided + 2 * HOUR, 'creator'), id, { version: versionOf(id).version, scheduledAt: time(idea.rather![1], idea.rather![0])!, note: idea.note })
        const slot = kit.app.db.get<{ scheduled_at: number | null }>('SELECT scheduled_at FROM posts WHERE id=?', id)!.scheduled_at
        if (state === 'approved' && slot !== null && slot < kit.now) {
          // Nothing is connected in this demo, so what is in the past is written down as published. The address is a placeholder on purpose.
          const liveAt = slot + 20_000 + ((live * 7919) % 70) * 1000
          kit.app.db.run(
            "UPDATE posts SET delivery='live', live_at=?, live_url=?, updated_at=?, version=version+1 WHERE id=?",
            liveAt,
            `https://example.com/${LIVE_AT[idea.on[i][0]] ?? 'post'}/${brand}/${String(++live).padStart(3, '0')}`,
            liveAt,
            id,
          )
          kit.app.db.run("INSERT INTO post_events (post_id, brand_id, kind, revision, actor, note, data, at) VALUES (?, ?, 'live', ?, ?, '', NULL, ?)", id, brand, revision, JSON.stringify({ type: 'system', id: 'system', name: 'Marketing' }), liveAt)
        }
      }
    }
  }
}
