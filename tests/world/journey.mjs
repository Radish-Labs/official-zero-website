// From an idea to the profit it made, with the real code of all four systems: a campaign link of Marketing, the real shop of ZERO,
// payment through the stand-in for DOKU, ad costs and a refund in the real Executive, and the result back in Marketing.
//
//   node tests/world/journey.mjs                       starts everything, takes a few minutes
//   node tests/world/journey.mjs --join 4300           uses a world that already runs (node tests/world/world.mjs)
//   node tests/world/journey.mjs --pictures <folder>   also keeps pictures
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEVICES, check, person, picture, playwright, until } from '../e2e/kit.mjs'
import { joinWorld, prepare, startWorld, withoutNetwork } from './world.mjs'

const args = process.argv.slice(2)
const option = (name) => { const at = args.indexOf('--' + name); return at < 0 ? undefined : args[at + 1] }
const self = fileURLToPath(import.meta.url)
const joined = Number(option('join') || 0)
if (!joined && !process.env.WORLD_ALONE) await prepare()
if (!joined && withoutNetwork(self, args)) await new Promise(() => {})

const shots = option('pictures')
const says = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()
let step = ''
const at = (words) => { step = words; console.log(`  ${words}`) }
const world = joined ? joinWorld({ port: joined }) : await startWorld()
const { chromium } = await playwright()
const browser = await chromium.launch()
const open = []

/** Somebody who shops, with a browser that remembers. Nothing outside this computer can be reached. */
async function buyer(device, customer) {
  const context = await browser.newContext({ ...DEVICES[device], reducedMotion: 'reduce', timezoneId: 'Asia/Jakarta', locale: 'id-ID' })
  open.push(context)
  context.setDefaultTimeout(8000)
  const problems = []
  await context.route((url) => url.hostname !== 'localhost', (route) => route.abort())
  const visit = async (address) => {
    const page = await context.newPage()
    page.on('pageerror', (error) => problems.push(String(error).slice(0, 300)))
    page.on('response', (r) => r.status() >= 400 && /localhost/.test(r.url()) && !/favicon|\.(png|webp|jpg|mp4)/.test(r.url()) && problems.push(`${r.status()} ${r.url().slice(0, 140)}`))
    await page.goto(address, { waitUntil: 'domcontentloaded' })
    return page
  }
  const add = async (page) => {
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('zero_products_cart_v1') || '[]').length)
    await page.getByRole('button', { name: /^(Add To Cart|Tambah ke keranjang)/i }).first().click()
    await page.waitForFunction((n) => JSON.parse(localStorage.getItem('zero_products_cart_v1') || '[]').length > n, before)
  }
  /** The checkout as somebody fills it in, up to "Payment received". */
  const pay = async (page, name) => {
    if (!(await page.locator('#zero-cart-checkout').isVisible())) await page.locator('#syrup-cart-bubble').click()
    await page.locator('#zero-cart-checkout').click()
    await page.locator('#zero-checkout-dialog[open]').waitFor()
    for (const [field, value] of Object.entries(customer)) await page.locator(`#zero-cart-${field}`).fill(value)
    await page.locator('#zero-cart-area-search').fill('Bandung')
    await page.getByRole('option', { name: /Bandung/ }).first().click()
    await page.waitForFunction(() => /Rp/.test(document.querySelector('#zero-online-pay').textContent))
    if (shots) await picture(page, shots, `${name}-checkout`)
    await page.locator('#zero-online-pay').click()
    await page.waitForURL(/\/pay\//)
    await page.getByRole('button', { name: 'Pay', exact: true }).click()
    await page.waitForURL(/payment-status/)
    await page.getByText(/Payment received|Pembayaran diterima/i).first().waitFor()
    if (shots) await picture(page, shots, `${name}-paid`)
    return new URL(page.url()).searchParams.get('order')
  }
  return { visit, add, pay, problems }
}

/** What the feed says about one order. Marketing gets exactly this. */
const feed = async (query) => {
  const answer = await fetch(`${world.url.executive}/api/marketing/?action=${query}`, { headers: { Authorization: `Bearer ${world.tokens.read}` } })
  check(answer.ok, `Executive answers ${query}`, await answer.clone().text())
  return answer.json()
}

async function run(device) {
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
  const demo = { url: world.url.marketing, home: world.home }
  const admin = await world.admin()
  const start = await bookkeeping()
  const books = (action, body) => admin.ask(`/api/accounting/${body ? '' : '?action=' + action}`, body && { action, ...body })

  at('The team of ZERO makes a campaign with two links')
  const putri = await person(browser, demo, 'putri', device)
  open.push(putri.context())
  await putri.goto('/zero/campaigns')
  await putri.getByRole('button', { name: 'New campaign' }).first().click()
  const sheet = putri.getByRole('dialog', { name: 'New campaign' })
  const main = (label) => sheet.getByRole('button', { name: label }).last()
  const title = `Syrup week ${device}`
  await sheet.getByLabel('Name').fill(title)
  await sheet.getByLabel('Budget').fill('100 rb')
  await main('Next').click()
  await sheet.getByRole('radio', { name: /Home page/ }).click()
  await main('Next').click()
  const row = (platform) => sheet.locator('li', { hasText: platform })
  await row('Instagram').getByRole('button', { name: /Story/ }).first().click()
  await row('TikTok').getByRole('button').first().click()
  await main(/Create with 2 links/).click()
  const done = putri.getByRole('dialog', { name: 'Your links are ready' })
  await done.waitFor()
  await done.getByRole('link', { name: 'Open the campaign' }).or(done.getByRole('button', { name: 'Open the campaign' })).click()
  await putri.waitForURL(/\/zero\/campaigns\/[a-z]{2}_/)
  const id = putri.url().split('/campaigns/')[1].split(/[?/]/)[0]
  const { campaign, links } = (await putri.api(`/api/b/zero/campaigns/${id}`)).body
  const story = links.find((l) => /story/i.test(l.label + l.placement))
  const mk = new URL(story.url).searchParams.get('mk')
  check(story.url.startsWith(world.url.zero), 'the link opens the shop', story.url)

  at('Executive knows the campaign without anybody typing it there')
  await until('the campaign arrived in Executive', async () => JSON.stringify(await books('marketing_campaigns')).includes(campaign.code), { timeout: 20_000, every: 500 })

  const sari = await person(browser, demo, 'sari', device)
  open.push(sari.context())
  /** Visits, carts and checkouts of one brand on its website today. For one campaign, or for everybody. */
  const counted = async (name, code = '') => {
    const { rows } = (await sari.api(`/api/b/${name}/analytics/table?from=${today}&to=${today}&measures=visits,carts,checkouts&by=${code ? 'campaign' : 'none'}`)).body
    const { values } = rows.find((row) => !code || row.label.startsWith(code)) ?? { values: {} }
    return ['visits', 'carts', 'checkouts'].map((key) => values[key]?.value ?? 0)
  }
  const seen = { zero: await counted('zero'), zfit: await counted('zfit') }

  at('Somebody opens the link, looks at a syrup, and comes back later without it')
  const before = await feed(`orders&from=${today}&to=${today}`)
  const first = await buyer(device, { 'full-name': 'Pembeli Satu', phone: device === 'phone' ? '081200000011' : '081200000012', email: 'satu@example.com', address: 'Jl. Contoh No. 1' })
  await (await first.visit(story.url)).waitForTimeout(400)
  const syrup = await first.visit(`${world.url.zero}/zero-syrup/`)
  await first.add(syrup)
  const other = await first.visit(`${world.url.zero}/zfit/`)
  await first.add(other)
  const mixed = await first.pay(other, `${device}-1`)

  at('Somebody else buys without any link')
  const second = await buyer(device === 'phone' ? 'computer' : 'phone', { 'full-name': 'Pembeli Dua', phone: device === 'phone' ? '081200000021' : '081200000022', email: 'dua@example.com', address: 'Jl. Contoh No. 2' })
  const drops = await second.visit(`${world.url.zero}/zero-drops/`)
  await second.add(drops)
  const plain = await second.pay(drops, `${device}-2`)
  check(first.problems.length + second.problems.length === 0, 'the shop has no errors', [...first.problems, ...second.problems])

  const { orders } = await feed(`orders&from=${today}&to=${today}`)
  check(orders.length === before.orders.length + 2, 'two paid orders arrived', orders.map((o) => o.order_id))
  const [one, two] = [mixed, plain].map((number) => orders.find((o) => o.order_id === number))
  check(one.attribution?.link === mk && one.attribution.campaign === campaign.code, 'the first order kept the link of the first visit', one.attribution)
  check(!two.attribution?.link, 'the second one has none', two.attribution)
  check(one.lines.length === 2 && new Set(one.lines.map((l) => l.brand)).size === 2, 'the first order has a line of ZERO and one of ZFIT', one.lines)

  at('Marketing counted everybody who came, also without a link')
  // The first one had three tabs open, the second one had one. What the first one bought of ZFIT makes one of the tabs a visit of ZFIT too.
  const grown = async (name, code) => (await counted(name, code)).map((n, i) => n - (code ? 0 : seen[name][i])).join()
  for (const [name, code, wanted, what] of [['zero', '', '4,2,2', 'ZERO'], ['zfit', '', '1,1,1', 'ZFIT'], ['zero', campaign.code, '3,1,1', 'the campaign']])
    await until(`${what} has ${wanted} visits, carts and checkouts more`, async () => (await grown(name, code)) === wanted, { timeout: 5000 }).catch(async (error) => { throw new Error(`${error.message}, found ${await grown(name, code)}`) })

  at('DOKU sends the same message again: nothing is counted twice')
  const repeated = await Promise.all([1, 2, 3].map(() => tellPaid(mixed)))
  check(repeated.every((code) => code === 200), 'Executive accepts the repeated message', repeated)
  const still = await feed(`orders&from=${today}&to=${today}`)
  check(still.orders.length === orders.length && still.orders.find((o) => o.order_id === mixed).net === one.net, 'there is still one paid order', still.orders.length)

  at('Finance books the ads: one for the campaign, one shared, and one as a bill')
  const context = await browser.newContext({ ...DEVICES[device], timezoneId: 'Asia/Jakarta', locale: 'en-GB' })
  open.push(context)
  context.setDefaultTimeout(8000)
  const money = await context.newPage()
  const wrong = []
  money.on('pageerror', (error) => wrong.push(String(error).slice(0, 300)))
  await money.goto(`${world.url.executive}/fixture-session?to=/profit-loss/`)
  const entry = money.locator('#accounting-entry')
  const host = money.locator('[data-accounting-campaign]')
  const mode = (value) => entry.locator('[data-accounting-mode-select]').selectOption(value)
  // On a phone the brand and the order number are behind "More details".
  const details = async (field) => {
    if (!(await field.isVisible())) await entry.getByText('More details').click()
    return field
  }
  const brand = async (name) => (await details(entry.locator('[data-accounting-seg="brand"] button', { hasText: name }))).click()
  const category = async (name) => {
    const box = entry.locator('[data-accounting-category-combobox]').first()
    await box.locator('[data-accounting-category-trigger]').click()
    await box.locator('[data-accounting-category-option]', { hasText: name }).first().click()
  }
  const choose = async (words, row = host) => {
    await row.locator('[data-campaign-trigger]').first().click()
    await money.keyboard.type(words)
    await money.keyboard.press('Enter')
  }
  const save = async () => {
    const answer = money.waitForResponse((r) => r.url().includes('/api/accounting/') && r.request().method() === 'POST')
    await entry.locator('[data-accounting-save]').click()
    const response = await answer
    check(response.ok(), 'Executive saved it', await response.text())
  }
  const spent = async (vendor, amount) => {
    await entry.locator('[data-accounting-amount]').fill(String(amount))
    await entry.locator('[name="counterparty_name"]').fill(vendor)
  }
  await entry.locator('[data-accounting-account-select] option').nth(1).waitFor({ state: 'attached' })
  await mode('expense_paid')
  await category('Meta Ads')
  await brand('ZERO')
  await spent('Meta Platforms', 20000)
  await entry.locator('[data-accounting-account-select]').first().selectOption({ index: 1 })
  await entry.locator('[data-accounting-save]').click()
  await host.locator('[data-campaign-error]').waitFor()
  check(/campaign/i.test(await says(host.locator('[data-campaign-error]'))), 'Executive asks for the campaign')
  await choose(campaign.code)
  if (shots) await picture(money, shots, `${device}-3-ad-cost`)
  await save()

  await category('Google Ads')
  await brand('Shared')
  await spent('Google Asia Pacific', 30000)
  await entry.locator('[data-accounting-account-select]').first().selectOption({ index: 1 })
  await host.locator('[data-campaign-mode="split"]').click()
  await choose(campaign.code, host.locator('[data-campaign-row="0"]'))
  await host.locator('[data-campaign-row="0"] [data-campaign-amount]').fill('10000')
  check((await says(host.locator('[data-campaign-rest]'))).endsWith('20.000'), 'the rest stays visible', await says(host.locator('[data-campaign-rest]')))
  await save()

  await mode('bill_received')
  await category('TikTok Ads')
  await brand('ZERO')
  await spent('TikTok Pte Ltd', 12000)
  await entry.locator('[name="due_date"]').fill(today)
  await choose(campaign.code)
  await save()
  const owed = await feed(`spend&from=${today.slice(0, 7)}&to=${today.slice(0, 7)}`)
  const mine = (rows) => rows.filter((r) => (r.allocations ?? r.campaigns ?? []).some((a) => (a.campaign ?? a.campaign_code ?? a.code) === campaign.code))
  check(mine(owed.committed).length === 1 && mine(owed.spend).length === 2, 'an unpaid bill is not spend yet', { committed: owed.committed, spend: owed.spend })
  await mode('pay_bill')
  await entry.locator('[data-accounting-bill-trigger]').click()
  await entry.locator('[data-accounting-bill-option]').first().check()
  await entry.locator('[data-accounting-bill-trigger]').click()
  await entry.locator('[data-accounting-account-select]').first().selectOption({ index: 1 })
  await save()
  const paid = await feed(`spend&from=${today.slice(0, 7)}&to=${today.slice(0, 7)}`)
  check(mine(paid.committed).length === 0 && mine(paid.spend.filter((r) => r.counted)).length === 3, 'the paid bill counts once', { committed: paid.committed, spend: paid.spend })

  at('EZkart passes the money on, and keeps the fee of DOKU')
  await money.goto(`${world.url.executive}/online-payments/`)
  await money.locator('[data-online-record]').click()
  const transfer = money.locator('[data-online-record-dialog]')
  await transfer.locator('[data-online-sum] dd').first().waitFor()
  const gross = Number((await says(transfer.locator('[data-online-sum] dd').first())).replace(/\D/g, ''))
  await transfer.locator('[name="provider_fee"]').fill('8000')
  await transfer.locator('[name="amount_received"]').fill(String(gross - 8000))
  if (shots) await picture(money, shots, `${device}-4-transfer`)
  await transfer.getByRole('button', { name: 'Save transfer' }).click()
  await transfer.waitFor({ state: 'hidden' })

  at('One buyer gets part of the money back')
  await money.goto(`${world.url.executive}/profit-loss/`)
  await entry.locator('[data-accounting-account-select] option').nth(1).waitFor({ state: 'attached' })
  await mode('customer_refund')
  await category('Refund Paid')
  await entry.locator('[data-accounting-amount]').fill('15000')
  await entry.locator('[data-accounting-account-select]').first().selectOption({ index: 1 })
  await entry.locator('[name="counterparty_name"]').fill('Pembeli Satu')
  await brand('ZERO')
  await (await details(entry.locator('[name="order_no"]'))).fill(mixed)
  if (shots) await picture(money, shots, `${device}-5-refund`)
  await save()
  check(wrong.length === 0, 'the pages of Executive have no errors', wrong)

  at('Marketing shows what the campaign really earned')
  await sari.goto('/zero/profit')
  const refreshed = await sari.api('/api/b/zero/profit/refresh', 'POST', {})
  check(refreshed.status === 200 && refreshed.body.state === 'ok', 'Marketing read Executive again', refreshed)
  const profitOf = async (name) => (await sari.api(`/api/b/${name}/profit?from=${today}&to=${today}`)).body
  const [zero, zfit, after, now] = await Promise.all([profitOf('zero'), profitOf('zfit'), bookkeeping(), feed(`orders&from=${today}&to=${today}`)])
  const own = zero.campaigns.find((c) => c.code === campaign.code)
  const syrupLine = now.orders.find((o) => o.order_id === mixed).lines.find((l) => l.brand === 'zero')
  const fee = Math.round(syrupLine.variable)
  same(own.result, {
    sold: 45000, refunds: 15000, net_sales: 30000, product_cost: 12000, packing: syrupLine.packing, variable_costs: fee, ad_spend: 42000, orders: 1,
    contribution: 30000 - 12000 - syrupLine.packing - fee - 42000,
  }, 'the campaign')
  check(fee > 0 && fee < 8000, 'the campaign carries its part of the fee, not all of it', fee)
  same(own.others, { sold: 129000, orders: 1 }, 'the product of ZFIT stands beside the campaign, not in it')

  at('Nothing was lost or counted twice between Executive and Marketing')
  const grew = (name) => after[name] - start[name]
  same({ ads: grew('ads'), fees: grew('fees'), refunds: grew('refunds') }, { ads: 62000, fees: 8000, refunds: 15000 }, 'the books of Executive')
  for (const [name, page] of [['zero', zero], ['zfit', zfit]]) {
    const { sales, spend, refunds } = after.brands[name]
    same(page.result, { sold: sales.net, product_cost: sales.cost, packing: sales.packing, variable_costs: sales.variable, ad_spend: spend, refunds, contribution: sales.net - refunds - sales.cost - sales.packing - sales.variable - spend }, `all of ${name}`)
    const sum = (key) => page.sources.reduce((total, source) => total + source.result[key], 0)
    check(sum('sold') === page.result.sold && sum('contribution') === page.result.contribution, `the sources of ${name} add up to its result`, page.sources)
  }
  check(after.brands.zero.sales.variable + after.brands.zfit.sales.variable === after.fees, 'the fee of DOKU is in the orders once', after)
  check(zero.unassigned.nobody.spend.amount === after.ads - after.brands.zero.spend - after.brands.zfit.spend && zero.unassigned.nobody.spend.amount >= 20000, 'the shared rest stays visible', zero.unassigned)
  check(zero.unassigned.orders.sold >= 39000 && zfit.unassigned.others.sold >= 129000, 'orders without a link, and orders through another brand, are visible', { zero: zero.unassigned, zfit: zfit.unassigned })

  if (shots) {
    await sari.reload()
    await sari.getByText('From sales to what is left').waitFor()
    await picture(sari, shots, `${device}-6-profit`)
  }
  await sari.goto(`/zero/campaigns/${id}`)
  await sari.getByText(campaign.code).first().waitFor()
  if (shots) { await sari.waitForTimeout(600); await picture(sari, shots, `${device}-7-campaign`) }
  check(sari.problems.length + putri.problems.length === 0, 'Marketing has no errors', [...sari.problems, ...putri.problems])
}

/** The same facts as Executive's own books have them: its Profit and Loss, and its orders and costs per brand. */
async function bookkeeping() {
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
  const month = today.slice(0, 7)
  const [company, sales, spend, refunds] = await Promise.all([feed(`company&from=${month}&to=${month}`), feed(`sales&from=${today}&to=${today}`), feed(`spend&from=${month}&to=${month}`), feed(`refunds&from=${today}&to=${today}`)])
  const add = (rows, key) => rows.reduce((sum, row) => sum + Number(row[key]), 0)
  const brands = Object.fromEntries(['zero', 'zfit'].map((brand) => {
    const rows = sales.sales.filter((row) => row.brand === brand)
    const given = spend.spend.filter((row) => row.counted).flatMap((row) => {
      const parts = row.allocations.map((part) => ({ brand: part.brand || row.brand, amount: part.amount }))
      return [...parts, { brand: row.brand, amount: row.amount - add(parts, 'amount') }]
    })
    return [brand, {
      sales: { net: add(rows, 'net'), cost: add(rows, 'cost'), packing: add(rows, 'packing'), variable: add(rows, 'variable') },
      spend: add(given.filter((part) => part.brand === brand), 'amount'),
      refunds: add(refunds.refunds.filter((row) => row.brand === brand), 'amount'),
    }]
  }))
  return { ads: company.months[0].ads, fees: company.months[0].fees, refunds: add(refunds.refunds, 'amount'), brands }
}

function same(found, wanted, what) {
  const wrong = Object.entries(wanted).filter(([key, value]) => Math.abs((found[key] ?? NaN) - value) > 0.5 || found[key] === undefined).map(([key, value]) => `${key} is ${found[key]}, should be ${value}`)
  check(wrong.length === 0, what, wrong.join('; '))
}

/** The message DOKU sends when somebody has paid, signed the way DOKU describes it. */
async function tellPaid(invoice) {
  const { createHash, createHmac, randomUUID } = await import('node:crypto')
  const { readFileSync } = await import('node:fs')
  const payment = JSON.parse(readFileSync(join(world.home, 'payments/payments', `${invoice}.json`), 'utf8'))
  const target = '/api/zero-commerce/doku/'
  const time = new Date().toISOString().replace(/\.\d+/, '')
  const request = randomUUID()
  const body = JSON.stringify({ order: { invoice_number: invoice, amount: payment.amount }, transaction: { status: 'SUCCESS', date: time }, service: { id: 'VIRTUAL_ACCOUNT' }, channel: { id: 'VIRTUAL_ACCOUNT_BCA' } })
  const digest = createHash('sha256').update(body).digest('base64')
  const text = `Client-Id:WORLD-SHOP\nRequest-Id:${request}\nRequest-Timestamp:${time}\nRequest-Target:${target}\nDigest:${digest}`
  const signature = `HMACSHA256=${createHmac('sha256', 'world-doku-secret').update(text).digest('base64')}`
  const answer = await fetch(world.url.executive + target, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Client-Id': 'WORLD-SHOP', 'Request-Id': request, 'Request-Timestamp': time, Signature: signature }, body })
  return answer.status
}

try {
  for (const device of (option('device') || 'computer,phone').split(',')) {
    console.log(`\n${device}`)
    const began = Date.now()
    await run(device)
    console.log(`✓ from the campaign to its profit (${device})  ${((Date.now() - began) / 1000).toFixed(0)} s`)
  }
} catch (error) {
  console.log(`✗ ${step}\n    ${String(error.stack ?? error).split('\n').slice(0, 12).join('\n    ')}`)
  for (const context of open) for (const [i, page] of context.pages().entries()) if (shots) await picture(page, shots, `failed-${open.indexOf(context)}-${i}`).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  await world.stop()
}
