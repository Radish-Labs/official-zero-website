import { app, check, fits, until } from './kit.mjs'

/**
 * A campaign from the idea to its links: every place gets its own address, visits and handoffs are counted for exactly that place,
 * and the numbers of the shop and of the platforms stay apart. The sale itself is followed in tests/world, with the real shops.
 */
export const name = 'campaign, links for every place, visits'

export async function run({ demo, as, phone, picture }) {
  const page = await as('putri')
  await page.goto('/zero/campaigns')
  const add = page.getByRole('button', { name: 'New campaign' }).first()
  const sheet = page.getByRole('dialog', { name: 'New campaign' })
  // Closing it again gives the focus back to the button, for everybody who works with the keyboard.
  await add.focus()
  await page.keyboard.press('Enter')
  await sheet.waitFor()
  await page.keyboard.press('Escape')
  await until('the button has the focus again', () => add.evaluate((el) => el === document.activeElement))
  await add.click()
  const main = (label) => sheet.getByRole('button', { name: label }).last()

  // The plan. Only the name is needed.
  await main('Next').click()
  await sheet.getByLabel('Name').fill('Ramadan tanpa gula')
  await sheet.getByLabel('Budget').fill('5 jt')
  await picture(page, '1-plan')
  await main('Next').click()

  // Where people land, then where it is shared.
  await sheet.getByRole('radio', { name: /Home page/ }).click()
  await picture(page, '2-landing')
  await main('Next').click()
  const row = (platform) => sheet.locator('li', { hasText: platform })
  await row('Instagram').getByRole('button', { name: /Story/ }).first().click()
  await row('Instagram').getByRole('button', { name: /Bio/ }).first().click()
  await row('TikTok').getByRole('button').first().click()
  await sheet.getByRole('button', { name: /Creator/ }).click()
  await sheet.getByLabel('Name of the link').last().fill('Dapur Rina')
  await picture(page, '3-places')
  await main(/Create with 4 links/).click()

  // Four links, all different, all with the campaign and their own code.
  const done = page.getByRole('dialog', { name: 'Your links are ready' })
  await done.waitFor()
  await picture(page, '4-links')
  await done.getByRole('link', { name: 'Open the campaign' }).or(done.getByRole('button', { name: 'Open the campaign' })).click()
  await page.waitForURL(/\/zero\/campaigns\/[a-z]{2}_/)
  const id = page.url().split('/campaigns/')[1].split(/[?/]/)[0]
  const { campaign, links } = (await page.api(`/api/b/zero/campaigns/${id}`)).body
  check(/^ZERO-\d{4}$/.test(campaign.code) && links.length === 4, 'the campaign has a code and four links', [campaign.code, links.length])
  const seen = links.map((l) => new URL(l.url))
  check(new Set(seen.map((u) => u.searchParams.get('mk'))).size === 4, 'every link has its own code', links.map((l) => l.url))
  check(seen.every((u) => u.hostname === 'zerofoods.id' && u.searchParams.get('utm_campaign') && u.searchParams.get('utm_source')), 'every link says where it is', links.map((l) => l.url))
  await page.getByText(campaign.code).first().waitFor()

  // Visitors come through two of them. A page that sends the same visit again, or another website, changes nothing.
  const story = links.find((l) => /story/i.test(l.label + l.placement))
  const creator = links.find((l) => l.label === 'Dapur Rina')
  const send = (code, mark, origin = 'https://zerofoods.id') => fetch(`${demo.url}/api/site/zero/collect`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8', Origin: origin },
    body: JSON.stringify({ events: [{ event: 'visit', brand: 'zero', page: '/', link: code, mark }] }),
  })
  const answers = await Promise.all([
    send(story.code, 'visit-one-0000000001'), send(story.code, 'visit-two-0000000002'), send(creator.code, 'visit-three-00000003'),
    send(story.code, 'visit-four-00000004', 'https://example.com'),
  ])
  answers.push(await send(story.code, 'visit-one-0000000001'))
  check(answers.every((r) => r.status === 204), 'the shop always gets the same quiet answer', answers.map((r) => r.status))
  const after = await until('the visits are there', async () => {
    const data = (await page.api(`/api/b/zero/campaigns/${id}`)).body
    return data.links.some((l) => l.values?.visits) && data
  })
  const visits = Object.fromEntries(after.links.map((l) => [l.label, l.values?.visits ?? null]))
  check(visits[story.label] === 2 && visits['Dapur Rina'] === 1, 'each place has its own visits, without copies', visits)
  await page.reload()
  await page.getByText(campaign.code).first().waitFor()
  await picture(page, '5-campaign')

  // The ads manager gives a file. Its rows find the campaign by the code in their names, a person looks at it, and only then it is saved.
  const claims = page.locator('.cp-claims')
  await claims.getByText('Results of its ads come from a file of the ads manager, or are typed in.').waitFor()
  await claims.getByRole('button', { name: 'Add results of ads' }).click()
  const ads = page.getByRole('dialog', { name: 'Results of ads' })
  const rows = [['Day', 'Campaign name', 'Ad set name', 'Reach', 'Impressions', 'Link clicks', 'Purchases', 'Purchases conversion value'], [after.span.to, `${campaign.code} | Ramadan`, 'Baru', 700, 900, 21, 2, 190_000], [after.span.to, `${campaign.code} | Ramadan`, 'Lama', 250, 300, 9, '', ''], [after.span.to, 'Iklan lain', 'Umum', 50, 60, 1, '', '']]
  await ads.locator('input[type=file]').setInputFiles({ name: 'Meta.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.map((r) => r.join(',')).join('\n')) })
  await ads.getByText('2 rows, found by its code').waitFor()
  await ads.getByText('1 row, not found by code or name').waitFor()
  await picture(page, '6-ads')
  const estimates = async () => (await page.api(`/api/b/zero/campaigns/${id}`)).body.estimates
  check((await estimates()).readAt === null, 'nothing is saved while somebody looks', await estimates())
  await ads.getByRole('button', { name: 'Save 4 numbers' }).click()
  await claims.getByText('1.200', { exact: true }).waitFor()
  // What another network says can be typed. It is added up, marked, and still no order.
  await claims.getByRole('button', { name: 'Add results of ads' }).click()
  await ads.getByRole('button', { name: 'Type numbers' }).click()
  const type = page.getByRole('dialog', { name: 'Type numbers' })
  await type.getByLabel('Where the ads ran').selectOption({ label: 'TikTok Ads' })
  await type.getByLabel('Day').click()
  await page.locator(`[data-day="${after.span.to}"]`).click()
  await type.getByLabel('Impressions').fill('300')
  await type.getByLabel('Orders, says the platform').fill('1')
  await type.getByRole('button', { name: 'Save' }).click()
  await claims.getByText(/^1\.500/).waitFor()
  const told = (await page.api(`/api/b/zero/campaigns/${id}`)).body
  check(told.estimates.ads.est_orders === 3 && !told.values.orders && told.estimates.typedAds.join() === 'est_orders,impressions', 'two networks are added up, and none of it is a paid order', [told.estimates, told.values.orders])
  await claims.getByText('They claim more orders than we really got from these links. Meta Ads, TikTok Ads · ').waitFor()
  // In Analytics somebody says that the file is about ads. So it is read as one, also when it names no campaign and could be about an account.
  await page.goto('/zero/analytics')
  await page.getByRole('button', { name: 'Add numbers' }).click()
  await page.getByRole('dialog', { name: 'Where the numbers come from' }).getByRole('button', { name: 'Import numbers' }).click()
  const whole = page.getByRole('dialog', { name: 'Import numbers' })
  await whole.getByRole('button', { name: 'Ads', exact: true }).click()
  await whole.locator('input[type=file]').setInputFiles({ name: 'Laporan iklan TikTok.csv', mimeType: 'text/csv', buffer: Buffer.from(`Tanggal,Biaya,Impresi,Klik (tujuan),Konversi\n${after.span.to},150000,21000,310,9\nTotal dari 1 hasil,150000,21000,310,9`) })
  await whole.getByLabel('Our campaign for The whole file').selectOption({ label: `${campaign.code} ${campaign.name}` })
  await whole.getByText(/^2 numbers replace older ones: what Putri .*typed in for /).waitFor()
  await whole.getByText('One file has to hold all TikTok Ads of these days.').waitFor()
  await whole.getByText('1 row is the sum of the others, so it is left out.').waitFor()
  await picture(page, '7-whole-file')
  await whole.getByRole('button', { name: 'Save 3 numbers' }).click()
  const { ads: now } = await until('the file is saved', async () => { const read = await estimates(); return read.ads.impressions === 22_200 && read })
  check(now.est_orders === 11, 'the file takes the place of what was typed, and Meta still counts', now)
  await page.goto(`/zero/campaigns/${id}`)

  // Two people change the campaign at the same time, each another part of it. Both changes stay.
  await page.getByRole('button', { name: 'More', exact: true }).last().click()
  await page.getByRole('menuitem', { name: 'Edit campaign' }).click()
  const form = page.getByRole('dialog', { name: 'Edit campaign' })
  await form.getByLabel('Name').fill('Ramadan manis tanpa gula')
  const sari = await as('sari')
  await sari.api(`/api/b/zero/campaigns/${id}`, 'PATCH', { version: (await sari.api(`/api/b/zero/campaigns/${id}`)).body.campaign.version, budget: 7_000_000 })
  await Promise.all([page.waitForResponse((r) => r.url().includes(`/campaigns/${id}`)), page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))])
  await page.waitForTimeout(300)
  await form.getByRole('button', { name: 'Save' }).click()
  const both = await until('the new name is saved', async () => { const { campaign } = (await page.api(`/api/b/zero/campaigns/${id}`)).body; return campaign.name === 'Ramadan manis tanpa gula' && campaign })
  check(both.budget === 7_000_000, 'and the budget of the other person stays', both.budget)

  // Claude can answer the question behind all of this, and keeps what is not known apart from zero.
  const claude = await app(demo, 'putri', { brands: ['zero'] })
  const answer = await claude.call('campaigns_get', { campaign: campaign.code }).catch(() => claude.call('campaigns_get', { campaign_id: id }))
  check(JSON.stringify(answer).includes('Dapur Rina'), 'Claude sees the same links', answer)
  await claude.leave()

  // A campaign that has been selling for weeks. Its links and what came without one are together the total, and a bill that waits is there.
  await sari.goto('/zero/campaigns/ca_zero_kopi')
  const selling = (await sari.api('/api/b/zero/campaigns/ca_zero_kopi')).body
  const rest = selling.values.orders - selling.links.reduce((sum, l) => sum + (l.values.orders ?? 0), 0)
  check(rest > 1 && selling.costs.pending > 0, 'the demo has orders without a link and a bill that waits', [rest, selling.costs.pending])
  await sari.getByText(new RegExp(`^${rest} more paid orders \\(Rp[\\d.]+\\) belong to this campaign`)).waitFor()
  const waits = await sari.getByRole('listitem').filter({ hasText: 'Waiting in Executive, not paid yet' }).innerText()
  check(waits.includes(`Rp${String(selling.costs.pending).replace(/\B(?=(\d{3})+$)/g, '.')}`), 'the page says how much waits', waits)
  // What Executive wrote about a missing part stands there in the language of the reader, like on the page Profit.
  const reader = await as('sari', { lang: 'id' })
  await reader.goto('/zero/campaigns/ca_zero_kopi')
  await reader.getByText(/^Saldo Shopee, .+: Iklan Rp875\.000 dibayar dari saldo toko dan belum dibukukan di Akuntansi/).waitFor()
  await fits(reader, 'the page of a campaign')
  // Without the profit right nobody sees a margin. That the ads cost more than they sell is no secret, and Putri can stop them.
  await page.goto('/zero')
  await page.getByText('The ads of “Segar tanpa gula” cost more than they sell').waitFor()
  await page.goto('/zero/campaigns')
  await page.locator('.t-red', { hasText: 'The ads cost more than they sell' }).first().waitFor()

  // The team of another brand sees nothing of it.
  const wulan = await as('wulan')
  wulan.expect(/^404 /)
  check((await wulan.api(`/api/b/jenang-gemi/campaigns/${id}`)).status === 404, 'another brand cannot open it')
}
