import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AddressInfo } from 'node:net'
import type { BrandId } from '../../shared/brands.ts'
import { DAY, HOUR, addDays, addMonths, at, dayOf, daysFrom, monthOf, monthStart, type Day } from '../../shared/time.ts'

/**
 * Plays Executive: the feed of docs/CONTRACTS.md section 4 with about four months of invented records for three brands. The parts fit
 * together, so orders, daily sales, spend and Profit and Loss agree with each other. No real order, customer or price is in here.
 */
export const READ_TOKEN = 'demo-read-token'
export const WRITE_TOKEN = 'demo-write-token'

export type FakeCampaign = { code: string; brand: BrandId; name: string; status: string; startsOn: Day | null; endsOn: Day | null }
export type FakeLink = { code: string; campaign: string; brand: BrandId; kind: string; platform: string; placement: string; label: string }
export type World = { from: Day; to: Day; orders: any[]; refunds: any[]; sales: any[]; spend: any[]; committed: any[]; months: any[]; gaps: any[] }

type Product = { sku: string; name: string; price: number; cost: number | null; weight: number; since?: number }
const PRODUCTS: Record<BrandId, Product[]> = {
  zero: [
    { sku: 'ZR-SYR-CAR-250', name: 'Zero Syrup Caramel 250 ml', price: 89_000, cost: 39_500, weight: 5 },
    { sku: 'ZR-SYR-HAZ-250', name: 'Zero Syrup Hazelnut 250 ml', price: 89_000, cost: 40_200, weight: 4 },
    { sku: 'ZR-SYR-VAN-250', name: 'Zero Syrup Vanilla 250 ml', price: 89_000, cost: 39_100, weight: 3 },
    { sku: 'ZR-DRP-ORI-30', name: 'Zero Drops Original 30 ml', price: 68_000, cost: 27_900, weight: 4 },
    { sku: 'ZR-MPL-200', name: 'Zero Maple Topping 200 g', price: 79_000, cost: 37_200, weight: 2 },
    // New, and nobody has entered its cost in Executive yet.
    { sku: 'ZR-SYR-PDN-250', name: 'Zero Syrup Pandan 250 ml', price: 89_000, cost: null, weight: 1.1, since: 18 },
  ],
  zfit: [
    { sku: 'ZF-FBR-350', name: 'ZFIT Fiber Syrup 350 ml', price: 118_000, cost: 55_400, weight: 4 },
    { sku: 'ZF-ACV-30', name: 'ZFIT ACVS 30 sachet', price: 139_000, cost: 64_300, weight: 3 },
  ],
  'jenang-gemi': [
    { sku: 'JG-BBR-ORI', name: 'Bubur Jenang Original', price: 36_000, cost: 17_300, weight: 5 },
    { sku: 'JG-BBR-ARN', name: 'Bubur Jenang Aren', price: 39_000, cost: 18_900, weight: 4 },
    { sku: 'JG-BBR-VAN', name: 'Bubur Jenang Vanilla', price: 39_000, cost: 19_200, weight: 3 },
    { sku: 'JG-BBR-KLP', name: 'Bubur Jenang Klepon', price: 42_000, cost: 20_800, weight: 2 },
    { sku: 'JG-JMU-KNY', name: 'Jamu Kunyit Asam 250 ml', price: 32_000, cost: 14_600, weight: 2 },
    { sku: 'JG-JMU-BRS', name: 'Jamu Beras Kencur 250 ml', price: 32_000, cost: 14_900, weight: 2 },
  ],
}
/** Orders per day without a campaign, and what the other channels bring per day. `units` is what one of their orders holds. */
const SHOPS: Record<BrandId, { plain: number; units: number; channels: Record<string, { perDay: number; keep: number }> }> = {
  zero: { plain: 4.6, units: 1.7, channels: { shopee: { perDay: 8.4, keep: 0.86 }, tiktok: { perDay: 3.4, keep: 0.84 }, whatsapp: { perDay: 0.7, keep: 0.97 }, walk_in: { perDay: 0.5, keep: 1 } } },
  zfit: { plain: 1.3, units: 1.3, channels: { shopee: { perDay: 2.1, keep: 0.86 }, tiktok: { perDay: 1.2, keep: 0.84 } } },
  'jenang-gemi': { plain: 4.1, units: 3.4, channels: { shopee: { perDay: 6.8, keep: 0.86 }, tiktok: { perDay: 4.9, keep: 0.84 }, whatsapp: { perDay: 1.3, keep: 0.97 }, walk_in: { perDay: 1.9, keep: 1 }, partner: { perDay: 0.25, keep: 0.78 } } },
}
/** How the campaigns that are not over do, in the order of their codes: a winner, one that loses money on every day of the year, one without any spend … */
const FATES = [
  { orders: 3.4, ads: 158_000 },
  { orders: 0.6, ads: 196_000 },
  { orders: 0.95, ads: 0 },
  { orders: 0.9, ads: 61_000 },
  { orders: 0.12, ads: 9_000 },
]
/** A short sale with a lot of traffic. */
const OVER = { orders: 12.5, ads: 690_000 }
/** ZFIT is younger and smaller, Jenang Gemi has cheaper products and so needs more orders. */
const SIZE: Record<BrandId, { orders: number; ads: number }> = { zero: { orders: 1, ads: 1 }, zfit: { orders: 0.5, ads: 0.52 }, 'jenang-gemi': { orders: 1.15, ads: 0.72 } }
const SITE: Record<BrandId, string> = { zero: 'zero_website', zfit: 'zero_website', 'jenang-gemi': 'jenang_gemi_website' }
const NAMES: Record<BrandId, string> = { zero: 'ZERO', zfit: 'ZFIT', 'jenang-gemi': 'Jenang Gemi' }

const DEPOSIT = 'A deposit is not a cost. The ads count when they are booked.'
/** ZERO and ZFIT are paid online. What that costs is only known when the money of those days has arrived, so the newest orders wait. */
const FEE_AFTER = 4

function dice(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function makeWorld(now: number, campaigns: FakeCampaign[], links: FakeLink[]): World {
  const today = dayOf(now)
  const from = monthStart(addMonths(today, Number(today.slice(8)) < 15 ? -4 : -3))
  const days = daysFrom(from, today)
  const roll = dice(20_261)
  const between = (low: number, high: number) => low + roll() * (high - low)
  const whole = (low: number, high: number) => Math.floor(between(low, high + 1))
  const howMany = (mean: number) => Math.floor(mean) + (roll() < mean % 1 ? 1 : 0) + (roll() < 0.12 ? 1 : 0) - (roll() < 0.12 && mean >= 1 ? 1 : 0)
  const code = (length: number) => Array.from({ length }, () => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(roll() * 31)]).join('')
  const age = (day: Day) => Math.round((at(today) - at(day)) / DAY)
  const pick = (brand: BrandId, day: Day) => {
    const list = PRODUCTS[brand].filter((p) => p.since === undefined || age(day) <= p.since)
    let n = roll() * list.reduce((sum, p) => sum + p.weight, 0)
    return list.find((p) => (n -= p.weight) <= 0) ?? list[0]
  }
  // Weekends and paydays are busier, and the brands grow a little.
  const mood = (day: Day) => [0.92, 0.9, 0.95, 1, 1.05, 1.15, 1.12][(new Date(at(day) + 7 * HOUR).getUTCDay() + 6) % 7] * (/-(2[5-9]|0[1-3])$/.test(day) ? 1.16 : 1) * (1.06 - age(day) * 0.0011)

  const orders: any[] = []
  const makeOrder = (brand: BrandId, day: Day, attribution: any, touchedDaysAgo = 0) => {
    const latest = day === today ? Math.max(1, Math.floor((now - at(day)) / 60_000) - 5) : 1439
    const paid = at(day) + whole(Math.min(6 * 60, latest - 1), latest) * 60_000 + whole(0, 59) * 1000
    const created = paid - whole(2, 90) * 60_000
    const discount = roll() < 0.35 ? between(0.05, 0.12) : 0
    const lines: any[] = []
    const put = (b: BrandId, count: number) => {
      for (let i = 0; i < count; i++) {
        const p = pick(b, day)
        const same = lines.find((l) => l.sku === p.sku)
        const net = Math.round((p.price * (1 - discount)) / 100) * 100
        if (same) {
          same.quantity++
          same.net += net
          if (same.cost !== null) same.cost += p.cost
          same.packing += 1000
        } else lines.push({ brand: b, sku: p.sku, name: p.name, quantity: 1, net, cost: p.cost, packing: 1000, variable: 0 as number | null })
      }
    }
    const units = brand === 'jenang-gemi' ? whole(2, 5) : brand === 'zfit' ? whole(1, 2) : whole(1, 3)
    put(brand, units)
    // ZERO and ZFIT are sold in the same cart.
    if (brand !== 'jenang-gemi' && roll() < (attribution ? 0.17 : 0.13)) put(brand === 'zero' ? 'zfit' : 'zero', 1)
    const kind = roll() < 0.06 ? 'unknown' : roll() < (attribution ? 0.71 : 0.52) ? 'new' : 'repeat'
    const order: any = {
      order_id: `${brand === 'jenang-gemi' ? 'JGWEB' : 'ZEROWEB'}-${day.slice(2).replace(/-/g, '')}-${code(4)}`,
      platform: SITE[brand],
      created_at: created,
      paid_at: paid,
      net: lines.reduce((sum, l) => sum + l.net, 0),
      customer: { kind, matched_by: kind === 'unknown' ? '' : roll() < 0.08 ? 'phone' : 'name' },
      affiliate: roll() < 0.05,
      attribution: attribution && { ...attribution, at: created - Math.round(touchedDaysAgo * DAY) - whole(1, 300) * 60_000 },
      returned_units: 0,
      lines,
    }
    if (brand !== 'jenang-gemi') {
      const fee = age(day) <= FEE_AFTER ? null : order.order_id.charCodeAt(order.order_id.length - 1) % 3 ? Math.round(order.net * 0.007) : 4_000
      let left = fee ?? 0
      for (const [i, l] of lines.entries()) {
        l.variable = fee === null ? null : i === lines.length - 1 ? left : Math.round((fee * l.net) / order.net)
        left -= l.variable ?? 0
      }
    }
    orders.push(order)
    return order
  }
  const claim = (link: FakeLink) => ({
    link: link.code, campaign: link.campaign, source: link.platform || 'instagram', medium: link.placement || 'post', content: '', term: '', landing: '/', referrer: link.platform ? `l.${link.platform}.com` : '', first_link: link.code, first_at: null,
  })

  /* ---- Which campaign runs when ---- */
  const spend: any[] = []
  const perWeek = new Map<string, { brand: BrandId; week: Day; channel: string; parts: Map<string, number> }>()
  const committed: any[] = []
  let entry = 4100
  let payment = 610
  const charge = (row: any) => {
    const full = { id: `txn:${entry++}`, brand: '', month: monthOf(row.day), channel: '', counted: true, why: '', state: 'posted', source: 'accounting', allocations: [], no_campaign: false, ...row }
    if (full.day >= from && full.day <= today) spend.push(full)
    return full
  }
  for (const brand of Object.keys(SHOPS) as BrandId[]) {
    const shop = SHOPS[brand]
    for (const day of days) for (let n = howMany(shop.plain * mood(day)); n > 0; n--) makeOrder(brand, day, null)
    const own = campaigns.filter((c) => c.brand === brand && c.status !== 'draft').sort((a, b) => (a.code < b.code ? -1 : 1))
    const sells = (c: FakeCampaign) => links.filter((l) => l.campaign === c.code && (l.kind === 'page' || l.kind === 'url'))
    const onSite = own.filter((c) => sells(c).length)
    let place = 0
    onSite.forEach((c, i) => {
      const fate = c.status === 'ended' ? OVER : FATES[place++ % FATES.length]
      const creator = fate.ads > 0 && links.some((l) => l.campaign === c.code && l.placement === 'creator')
      const size = SIZE[brand]
      const start = c.startsOn && c.startsOn > from ? c.startsOn : from
      const stop = c.status === 'paused' ? addDays(today, -9) : c.endsOn && c.endsOn < today ? c.endsOn : today
      const running = days.filter((d) => d >= start && d <= stop)
      const mine = sells(c)
      for (const day of running) {
        // A campaign needs a few days to start and gets a bit tired later.
        const life = Math.min(1, 0.35 + (Math.round((at(day) - at(start)) / DAY) + 1) / 9)
        for (let n = howMany(fate.orders * size.orders * life * mood(day)); n > 0; n--) {
          const link = mine[Math.floor(roll() * roll() * mine.length)]
          const said = claim(link)
          const order = makeOrder(brand, day, roll() < 0.06 ? { ...said, link: '' } : said, roll() < 0.7 ? 0 : between(0.2, 21))
          if (link.placement === 'creator') order.affiliate = roll() < 0.8
        }
        if (fate.ads) {
          const week = running.find((d) => d >= addDays(day, -((new Date(at(day) + 7 * HOUR).getUTCDay() + 6) % 7))) ?? day
          const channel = i % 3 === 2 ? 'tiktok' : 'meta'
          const id = `${brand}|${week.slice(0, 7)}|${addDays(day, -((new Date(at(day) + 7 * HOUR).getUTCDay() + 6) % 7))}|${channel}`
          const row = perWeek.get(id) ?? { brand, week: day, channel, parts: new Map<string, number>() }
          row.week = day
          row.parts.set(c.code, (row.parts.get(c.code) ?? 0) + Math.round((fate.ads * size.ads * life * between(0.86, 1.14)) / 100) * 100)
          perWeek.set(id, row)
        }
      }
      if (creator && running.length > 12) {
        // One invoice of a creator, paid in two parts. Each part counts on its own day, and the invoice itself never does.
        const total = Math.round((1_500_000 * size.ads) / 100_000) * 100_000
        const first = addDays(today, -23) < start ? start : addDays(today, -23)
        const name = `Kreator resep ${NAMES[brand]}`
        charge({ id: `billpay:${payment++}`, brand, day: first, kind: 'campaign_cost', channel: 'creator', label: `${name}, bagian 1 dari 2`, amount: total / 2, allocations: [{ campaign: c.code, brand, amount: total / 2 }] })
        charge({ id: `billpay:${payment++}`, brand, day: addDays(first, 14) > today ? today : addDays(first, 14), kind: 'campaign_cost', channel: 'creator', label: `${name}, bagian 2 dari 2`, amount: total / 2, allocations: [{ campaign: c.code, brand, amount: total / 2 }] })
        committed.push({ id: `bill:${payment}`, brand, label: `${name}, video berikutnya`, amount: Math.round(total * 0.6), due: addDays(today, 11), allocations: [{ campaign: c.code, brand, amount: Math.round(total * 0.6) }] })
      }
    })
    /* Ads on a marketplace. The orders there cannot be traced, so most of these charges have no campaign. */
    const market = own.filter((c) => links.some((l) => l.campaign === c.code && l.kind === 'marketplace'))
    const each = Math.round((shop.channels.shopee.perDay * 14_000) / 1000) * 1000
    for (let back = 6; back < days.length; back += 7) {
      const day = addDays(today, -back)
      const amount = Math.round((each * 7 * between(0.9, 1.1)) / 1000) * 1000
      const target = market.find((c) => (!sells(c).length || c.status === 'ended') && c.startsOn && day >= c.startsOn && (!c.endsOn || day <= addDays(c.endsOn, 7)))
      charge({ brand, day, kind: 'ads', channel: 'shopee', label: `Iklan Shopee ${NAMES[brand]}`, amount, allocations: target ? [{ campaign: target.code, brand, amount }] : [] })
    }
  }
  for (const w of perWeek.values()) {
    const given = [...w.parts].map(([campaign, amount]) => ({ campaign, brand: w.brand, amount }))
    const sum = given.reduce((total, a) => total + a.amount, 0)
    // Now and then a part of an invoice has no campaign yet.
    const loose = roll() < 0.28 ? Math.round((sum * between(0.05, 0.14)) / 1000) * 1000 : 0
    const label = `${w.channel === 'meta' ? 'Meta Ads' : 'TikTok Ads'} ${NAMES[w.brand]}`
    charge({ brand: w.brand, day: w.week, kind: 'ads', channel: w.channel, label, amount: sum + loose, allocations: given })
    charge({ brand: w.brand, day: w.week, kind: 'tax', channel: w.channel, label: `PPN 11% ${label}`, amount: Math.round((sum + loose) * 0.11), allocations: given.map((a) => ({ ...a, amount: Math.floor(a.amount * 0.11) })) })
  }

  /* ---- The cases that go wrong in simple reports ---- */
  const lead = (brand: BrandId) => campaigns.filter((c) => c.brand === brand && c.status === 'active').sort((a, b) => (a.code < b.code ? -1 : 1))[0]
  const zero = lead('zero')
  const zfit = lead('zfit')
  // A shared bill. A part is divided, the rest belongs to no brand yet.
  const both = [zero && { campaign: zero.code, brand: 'zero', amount: 900_000 }, zfit && { campaign: zfit.code, brand: 'zfit', amount: 600_000 }].filter(Boolean)
  charge({ brand: '', day: addDays(today, -16), kind: 'campaign_cost', channel: 'other', label: 'Booth Pasar Sehat Yogyakarta', amount: 2_100_000, allocations: both })
  charge({ brand: '', day: addDays(today, -48), kind: 'campaign_cost', channel: 'other', label: 'Foto produk bersama', amount: 1_200_000, allocations: [] })
  // Money that only moved into an ad wallet. The ads that it pays for are booked on their own.
  charge({ brand: 'zero', day: addDays(today, -12), kind: 'deposit', channel: 'meta', label: 'Isi saldo Meta Ads ZERO', amount: 5_000_000, counted: false, why: DEPOSIT })
  charge({ brand: 'jenang-gemi', day: addDays(today, -19), kind: 'deposit', channel: 'tiktok', label: 'Isi saldo TikTok Ads Jenang Gemi', amount: 3_000_000, counted: false, why: DEPOSIT })
  // Entered twice and voided.
  charge({ brand: 'zero', day: addDays(today, -9), kind: 'ads', channel: 'meta', label: 'Meta Ads ZERO (dobel)', amount: 1_310_000, counted: false, state: 'void', why: 'Removed in Accounting.', allocations: zero ? [{ campaign: zero.code, brand: 'zero', amount: 1_310_000 }] : [] })
  charge({ brand: 'zero', day: addDays(today, -5), kind: 'campaign_cost', channel: 'creator', label: 'Sampel untuk kreator', amount: 385_000 })
  charge({ brand: 'zero', day: addDays(today, -1), kind: 'ads', channel: 'google', label: 'Google Ads ZERO', amount: 640_000, counted: false, state: 'pending', why: 'Not posted in Accounting yet.' })
  charge({ brand: 'jenang-gemi', day: addDays(today, -6), kind: 'campaign_cost', channel: 'other', label: 'Cetak brosur bazar', amount: 450_000 })
  // Paid straight from a marketplace wallet and not booked yet.
  charge({ id: `wallet:zero-shopee:${addDays(today, -21)}`, brand: 'zero', day: addDays(today, -21), kind: 'ads', channel: 'shopee', label: 'Shopee wallet: Paid ads', amount: 875_000, counted: false, source: 'wallet', why: 'Paid from the wallet, but not booked in Accounting yet.' })
  // Paid at the start of this month, but Profit and Loss counts it in the month before. Somebody said that it belongs to no campaign.
  charge({ brand: 'zero', day: `${monthOf(today)}-01`, month: monthOf(addDays(`${monthOf(today)}-01`, -1)), kind: 'campaign_cost', channel: 'other', label: 'Desain label promosi', amount: 520_000, no_campaign: true })

  // Links that ran out, links that nobody knows, and two orders that came through a chat.
  const some = links.find((l) => l.brand === 'zero' && l.kind !== 'marketplace' && l.kind !== 'whatsapp')
  if (some) for (const back of [3, 11, 17]) makeOrder('zero', addDays(today, -back), claim(some), 33 + back)
  makeOrder('zero', addDays(today, -4), { ...claim({ code: 'zzz999', campaign: '', brand: 'zero', kind: 'url', platform: 'instagram', placement: 'post', label: '' }) }, 1)
  // A product that Executive does not know the brand of.
  const odd = makeOrder('zero', addDays(today, -8), null)
  odd.lines.push({ brand: '', sku: 'HMP-CUSTOM', name: 'Hampers custom kantor', quantity: 2, net: 310_000, cost: null, packing: 2000, variable: 0 })
  odd.net += 310_000

  /* ---- Refunds, on the day they were paid back ---- */
  const refunds: any[] = []
  let refund = 880
  for (const order of orders) {
    if (roll() > 0.021) continue
    const day = addDays(dayOf(order.paid_at), whole(2, 12))
    if (day > today) continue
    const full = roll() < 0.6
    refunds.push({ id: `txn:9${refund++}`, order_id: order.order_id, brand: '', day, amount: full ? order.net : Math.round((order.net * 0.4) / 1000) * 1000, label: full ? 'Paket rusak, uang kembali' : 'Sebagian produk bocor' })
    order.returned_units = full ? order.lines.reduce((sum: number, l: any) => sum + l.quantity, 0) : 1
  }
  refunds.push({ id: `txn:9${refund++}`, order_id: '', brand: 'zero', day: addDays(today, -7), amount: 178_000, label: 'Refund tanpa nomor pesanan' })
  refunds.push({ id: `txn:9${refund++}`, order_id: '', brand: 'jenang-gemi', day: addDays(today, -13), amount: 96_000, label: 'Refund bazar' })
  refunds.push({ id: `txn:9${refund++}`, order_id: 'SPX-20931', brand: '', day: addDays(today, -15), amount: 64_000, label: 'Refund toko' })

  /* ---- Sales per day and channel. The website rows are the orders added up. ---- */
  const sales: any[] = []
  const site = new Map<string, any>()
  for (const order of orders) {
    const day = dayOf(order.paid_at)
    const counted = new Set<string>()
    for (const l of order.lines) {
      const id = `${day}|${l.brand}`
      const row = site.get(id) ?? { day, brand: l.brand, channel: 'website', orders: 0, units: 0, net: 0, cost: 0, packing: 0, variable: 0 as number | null, units_without_cost: 0 }
      if (!counted.has(l.brand)) row.orders++
      counted.add(l.brand)
      row.units += l.quantity
      row.net += l.net
      row.cost += l.cost ?? 0
      row.packing += l.packing
      row.variable = row.variable === null || l.variable === null ? null : row.variable + l.variable
      row.units_without_cost += l.cost === null ? l.quantity : 0
      site.set(id, row)
    }
  }
  sales.push(...site.values())
  for (const brand of Object.keys(SHOPS) as BrandId[])
    for (const [channel, c] of Object.entries(SHOPS[brand].channels))
      for (const day of days) {
        const share = day === today ? Math.min(1, (now - at(today)) / DAY) : 1
        const count = howMany(c.perDay * mood(day) * share)
        if (!count) continue
        const row = { day, brand, channel, orders: count, units: 0, net: 0, cost: 0, packing: 0, variable: 0, units_without_cost: 0 }
        for (let n = Math.max(count, Math.round(count * SHOPS[brand].units)); n > 0; n--) {
          const p = pick(brand, day)
          row.units++
          row.net += Math.round((p.price * c.keep * between(0.9, 1)) / 100) * 100
          row.cost += p.cost ?? 0
          row.packing += 1000
          if (p.cost === null) row.units_without_cost++
        }
        sales.push(row)
      }

  /* ---- Profit and Loss of the company, from the same records ---- */
  const months = [...new Set(days.map(monthOf))].map((month) => {
    const sum = (list: any[], field: string) => list.reduce((total, r) => total + (r[field] ?? 0), 0)
    const sold = sales.filter((s) => monthOf(s.day) === month)
    const back = refunds.filter((r) => monthOf(r.day) === month)
    const cost = spend.filter((s) => s.month === month && s.counted && s.state === 'posted')
    const running = month === monthOf(today)
    const part = running ? Number(today.slice(8)) / 30 : 1
    const revenue = sum(sold, 'net') - sum(back, 'amount')
    const product_cost = sum(sold, 'cost')
    const packing = sum(sold, 'units') * 1000
    const ads = sum(cost.filter((s) => s.kind !== 'campaign_cost'), 'amount')
    const other_marketing = sum(cost.filter((s) => s.kind === 'campaign_cost'), 'amount')
    const payroll = Math.round((31_500_000 * (running ? (part > 0.8 ? 1 : 0) : 1)) / 1000) * 1000
    const operations = Math.round((11_800_000 * part) / 1000) * 1000
    const fees = Math.round((640_000 * part) / 1000) * 1000 + sum(sold, 'variable')
    const gross_profit = revenue - product_cost - packing
    return { month, complete: !running, why: running ? 'This month is not over yet.' : '', revenue, product_cost, packing, gross_profit, ads, other_marketing, payroll, operations, fees, net_profit: gross_profit - ads - other_marketing - payroll - operations - fees }
  })
  // The wallet of one month has ads that nobody booked yet; the month before was never imported.
  const unbooked = monthOf(addDays(today, -21)), missing = monthOf(addMonths(monthStart(addDays(today, -21)), -1))
  const waiting = orders.filter((o) => o.lines.some((l: any) => l.variable === null)).length
  return {
    from, to: today, orders: orders.sort((a, b) => a.paid_at - b.paid_at), refunds, sales, spend, committed, months,
    gaps: [
      { id: `wallet:zero-shopee:${missing}`, brand: 'zero', source: 'Shopee wallet', month: missing, note: 'Nothing of this wallet was imported for this month. Ads that were paid from it are missing.' },
      { id: `wallet-ads:zero-shopee:${unbooked}`, brand: 'zero', source: 'Shopee wallet', month: unbooked, note: 'Rp 875.000 was paid for ads from the wallet and is not booked in Accounting yet, so it is not in the costs.' },
      { id: 'payment-fees', brand: 'zero', source: 'Online payments', month: '', note: `What the payment provider keeps is not recorded for ${waiting} online orders, so it is not in the costs of those orders.` },
    ],
  }
}

/** The campaigns of the demo database, so that orders point to links that really exist. */
function readCampaigns(home: string): { campaigns: FakeCampaign[]; links: FakeLink[] } {
  const file = join(home, 'marketing.sqlite')
  if (!existsSync(file)) return { campaigns: [], links: [] }
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const campaigns = db.prepare('SELECT code, brand_id AS brand, name, status, starts_on AS startsOn, ends_on AS endsOn, id FROM campaigns ORDER BY code').all() as any[]
    const code = new Map(campaigns.map((c) => [c.id, c.code]))
    const links = (db.prepare('SELECT code, campaign_id, brand_id AS brand, dest_kind AS kind, platform, placement, label FROM links ORDER BY code').all() as any[]).map((l) => ({ ...l, campaign: code.get(l.campaign_id)! }))
    return { campaigns, links }
  } catch {
    return { campaigns: [], links: [] }
  } finally {
    db.close()
  }
}

export type FakeExecutive = {
  url: string
  close(): Promise<void>
  /** What it serves. Tests change it to see how the sync reacts. */
  world: World
  /** Actions that answer with an error, for example new Set(['spend']). */
  broken: Set<string>
  /** The campaign list that Marketing sent. */
  campaigns: Map<string, any>
  calls: string[]
}

export async function start(port: number, given: { world?: World; now?: () => number } = {}): Promise<FakeExecutive> {
  const now = given.now ?? Date.now
  let world: World | null = given.world ?? null
  let known = ''
  const current = () => {
    if (given.world) return (world = given.world)
    const { campaigns, links } = readCampaigns(resolve(process.env.APP_HOME || '.demo'))
    // Orders are made once. A campaign that somebody adds in the demo starts without orders, as in real life.
    if (!world || (!known && campaigns.length)) {
      world = makeWorld(now(), campaigns, links)
      known = campaigns.map((c) => c.code).join()
    }
    return world
  }
  const fake: Omit<FakeExecutive, 'url' | 'close' | 'world'> = { broken: new Set(), campaigns: new Map(), calls: [] }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const say = (status: number, body: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    const action = url.searchParams.get('action') ?? ''
    if (!url.pathname.startsWith('/api/marketing')) {
      return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><meta name="viewport" content="width=device-width"><title>Executive (demo)</title><body style="font:16px system-ui;padding:40px;max-width:46ch;line-height:1.5"><h1 style="font-size:20px">Executive (demo)</h1><p>In the real Executive, this page lists every charge without a campaign, and a person gives it one.</p>')
    }
    fake.calls.push(action)
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '')
    if (token !== (req.method === 'POST' ? WRITE_TOKEN : READ_TOKEN)) return void say(401, { ok: false, error: 'unauthorized' })
    if (fake.broken.has(action)) return void say(500, { ok: false, error: 'broken' })
    const w = current()
    const from = url.searchParams.get('from') ?? ''
    const to = url.searchParams.get('to') ?? '9999'
    if (req.method === 'POST' && action === 'campaigns') {
      let text = ''
      req.on('data', (part) => (text += part))
      return void req.on('end', () => {
        const list = JSON.parse(text).campaigns as any[]
        if (list.some((c) => !c.name.trim() || (c.starts_on && c.ends_on && c.ends_on < c.starts_on))) return void say(422, { ok: false, error: 'A campaign ends before it starts.' })
        for (const c of list) if ((fake.campaigns.get(c.code)?.version ?? 0) <= c.version) fake.campaigns.set(c.code, c)
        say(200, { ok: true, saved: list.length, versions: Object.fromEntries(list.map((c) => [c.code, fake.campaigns.get(c.code).version])) })
      })
    }
    if (action === 'status') return void say(200, { ok: true, build: 'demo', now: now(), brands: ['zero', 'jenang-gemi', 'zfit'], gaps: w.gaps })
    if (action === 'orders') {
      const all = w.orders.filter((o) => dayOf(o.paid_at) >= from && dayOf(o.paid_at) <= to)
      const start = Number(url.searchParams.get('cursor') ?? 0)
      return void say(200, { ok: true, orders: all.slice(start, start + 400), next: start + 400 < all.length ? String(start + 400) : null })
    }
    const inside = (day: string) => day >= from && day <= to
    if (action === 'refunds') return void say(200, { ok: true, refunds: w.refunds.filter((r) => inside(r.day)) })
    if (action === 'sales') return void say(200, { ok: true, sales: w.sales.filter((r) => inside(r.day)) })
    if (action === 'spend') return void say(200, { ok: true, spend: w.spend.filter((r) => inside(r.month)), committed: w.committed })
    if (action === 'company') return void say(200, { ok: true, months: w.months.filter((r) => inside(r.month)) })
    say(404, { ok: false, error: 'unknown_action' })
  })
  await new Promise<void>((done, wrong) => server.once('error', wrong).listen(port, '127.0.0.1', done))
  server.unref()
  return Object.assign(fake, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))),
    get world() {
      return current()
    },
    set world(next: World) {
      given.world = next
    },
  }) as FakeExecutive
}
