import { app, check, fits, until } from './kit.mjs'

/**
 * Brands stay apart: in the menu, in the address, in the data and for apps. A brand that somebody does not belong to answers exactly
 * like a brand that does not exist, so not even its name leaks out.
 */
export const name = 'brands stay apart, for people and for apps'

const PARTS = ['board?from=2026-01-01&to=2026-02-01', 'counts', 'posts', 'accounts', 'assets', 'campaigns', 'pages', 'live', 'analytics', 'profit', 'connections', 'team', 'activity', 'voice']

export async function run({ demo, as, phone, picture }) {
  // Putri only works for ZERO: no other brand in the menu, and nothing behind the address of one.
  const putri = await as('putri')
  await putri.goto('/zero/calendar')
  await putri.locator('[data-day] [data-post]').first().waitFor()
  if (!phone) check((await putri.getByRole('button', { name: /Change brand/ }).count()) === 0, 'with one brand there is nothing to choose')
  putri.expect(/^404 /)
  for (const brand of ['jenang-gemi', 'zfit', 'not-a-brand']) {
    const answers = await Promise.all(PARTS.map((part) => putri.api(`/api/b/${brand}/${part}`)))
    const wrong = answers.map((a, i) => [PARTS[i], a.status, JSON.stringify(a.body)]).filter(([, status]) => status !== 404)
    check(!wrong.length, `${brand} is closed for Putri`, wrong)
    check(new Set(answers.map((a) => JSON.stringify(a.body))).size === 1, 'every part gives the same answer', answers.map((a) => a.body))
  }
  await putri.goto('/jenang-gemi/calendar')
  await putri.getByText(/no page here|not found/i).first().waitFor()
  check(!/Jenang Gemi/.test(await putri.locator('body').innerText()), 'the page does not say the name of the brand')
  await picture(putri, '1-closed')

  // She sees sales, but no costs and no profit.
  const seen = JSON.stringify((await putri.api('/api/b/zero/profit')).body)
  check(!/product_cost|contribution|"margin"|break_even/.test(seen), 'costs and margins stay on the server', seen.slice(0, 300))
  putri.expect(/^403 /)
  const refused = await Promise.all([
    putri.api('/api/b/zero/team', 'POST', { name: 'Orang Baru', role: 'manager' }),
    putri.api('/api/b/zero/accounts/ac_zero_ig/auto-publish', 'POST', { on: true }),
    putri.api('/api/b/zero/connections', 'POST', { key: 'x'.repeat(24) }),
  ])
  check(refused.every((r) => r.status === 403), 'a creator changes no team, no account and no connection', refused)

  // The owner sees them next to each other. What belongs to no brand has a column of its own, so every row adds up to its total.
  const owner = await as('owner')
  await owner.goto('/')
  const table = owner.getByRole('table', { name: 'Side by side' })
  const row = async (label) => (await table.getByRole('row', { name: new RegExp(`^${label}`) }).locator('td.num').allInnerTexts()).map((text) => Number(text.split('\n')[0].replace(/\D/g, '')))
  await table.waitFor()
  for (const label of ['Net sales', 'Ad spend', 'Other campaign costs']) {
    const parts = await row(label)
    const total = parts.pop()
    check(parts.length === 4 && total > 0 && parts.reduce((a, b) => a + b) === total, `${label} adds up over the brands`, { parts, total })
  }
  const orders = await row('Paid orders')
  const together = orders.pop()
  check(together > 0 && together < orders.reduce((a, b) => a + b), 'an order with products of two brands counts once in the total', { orders, together })

  // A campaign that loses money gets the same sentence on the overview as on the Profit page.
  await owner.goto('/zero')
  const advice = await owner.getByRole('region', { name: 'What lost money' }).getByText(/^Stop or change/).first().innerText()
  await owner.goto('/zero/profit')
  await owner.getByText(advice, { exact: true }).first().waitFor()

  // Sari works for two brands. An address of one brand never opens something of the other.
  const sari = await as('sari')
  sari.expect(/^404 /)
  const zero = (await sari.api('/api/b/zero/posts?limit=1')).body.items[0]
  const file = (await sari.api('/api/b/zero/assets?limit=1')).body
  const asset = (file.items ?? file.assets ?? file)[0]
  const crossed = await Promise.all([
    sari.api(`/api/b/zfit/posts/${zero.id}`),
    sari.api(`/api/b/zfit/assets/${asset.id}/file`),
    sari.api(`/api/b/zfit/posts/${zero.id}/approve`, 'POST', { version: 1, revision: 1 }),
    sari.api('/api/b/zfit/posts', 'POST', { posts: [{ accountId: 'ac_zero_ig', caption: 'Salah merek' }] }),
  ])
  check(crossed.every((r) => r.status === 404), 'nothing crosses over', crossed.map((r) => [r.status, r.body]))
  // The start page belongs to no brand. The settings open there too, and ask for one where they need it.
  await sari.goto('/')
  await sari.getByRole('button', { name: 'Settings' }).first().click()
  const settings = sari.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('tab', { name: 'Team' }).click()
  await settings.getByText('Putri').first().waitFor()
  await settings.getByRole('group', { name: 'Which brand?' }).getByRole('button', { name: 'ZFIT' }).click()
  await settings.getByText('Rani').first().waitFor()
  check((await settings.getByText('Putri').count()) === 0, 'the team of ZFIT is not the one of ZERO')
  await picture(sari, '2-settings-without-a-brand')
  await settings.getByRole('tab', { name: 'Claude & ChatGPT' }).click()
  await settings.getByRole('button', { name: 'Brand voice' }).click()
  await settings.getByRole('group', { name: 'Which brand?' }).getByRole('button', { name: 'ZFIT', pressed: true }).waitFor()

  // The menu of brands also works without a mouse: it takes the focus, and gives it back.
  await sari.goto('/zero/calendar')
  const change = sari.getByRole('button', { name: 'Change brand. Now: ZERO' })
  const focus = () => sari.evaluate(() => document.activeElement.getAttribute('role') ?? document.activeElement.getAttribute('aria-label'))
  if (phone) await change.click()
  else {
    await change.focus()
    await sari.keyboard.press('Enter')
    await until('the menu has the focus', async () => (await focus()) === 'menuitem')
    await sari.keyboard.press('Escape')
    await until('the button has it again', async () => (await focus()) === 'Change brand. Now: ZERO')
    await sari.keyboard.press('Enter')
  }
  await picture(sari, '3-choose-a-brand')
  await sari.getByRole('menuitem', { name: 'ZFIT' }).click()
  await sari.waitForURL(/\/zfit/)

  // Every page says which brand it is, and everything on it fits and can be pressed: on a phone, and on a tablet that stands upright. Indonesian
  // is longer.
  const small = await as('sari', { lang: 'id' })
  if (!phone) await small.setViewportSize({ width: 768, height: 1024 })
  for (const part of ['', '/calendar', '/library', '/campaigns', '/pages', '/live', '/analytics', '/profit', '/connections']) {
    await small.goto(`/zfit${part}`)
    await small.getByRole('button', { name: 'Ganti brand. Sekarang: ZFIT' }).waitFor()
    await small.waitForLoadState('networkidle')
    await fits(small, `/zfit${part}`)
  }
  await picture(small, '4-connections')
  // The longest names and numbers there are, on the smallest phone and on computers of every size. In both languages, because the words decide
  // how wide a column is.
  await Promise.all(['en', 'id'].map(async (lang) => {
    const everything = await as('owner', { lang })
    for (const path of ['/zero/campaigns', '/zero/campaigns/ca_zero_ramadan', '/zfit/campaigns/ca_zfit_acv', '/jenang-gemi/campaigns', '/zero/pages', '/zero/live', '/zero/analytics', '/zero/profit', '/zfit/profit']) {
      await everything.goto(path)
      await everything.waitForLoadState('networkidle')
      for (const [width, height] of phone ? [[360, 740]] : [[1440, 900], [1366, 768], [1280, 800], [1180, 820]]) {
        await everything.setViewportSize({ width, height })
        await fits(everything, `${path} (${lang}) at ${width} px`)
      }
    }
    if (!phone) return
    // What lies on top of a page there: the bar for chosen pictures, a list from below, a post to review and its form.
    const [choose, change] = lang === 'id' ? ['Pilih beberapa', 'Ubah posting'] : ['Choose several', 'Change post']
    await everything.goto('/zero/library')
    await everything.getByRole('button', { name: choose }).click()
    await everything.locator('.lib-tile').first().waitFor()
    await fits(everything, `the bar before a picture is chosen (${lang}) at 360 px`)
    for (const n of [0, 1]) await everything.locator('.lib-tile').nth(n).click()
    await fits(everything, `chosen pictures (${lang}) at 360 px`)
    await everything.goto('/zero/analytics?panel=sources')
    await everything.locator('.an-source').first().waitFor()
    await fits(everything, `where the numbers come from (${lang}) at 360 px`)
    await everything.goto('/jenang-gemi/review')
    await everything.waitForURL(/review\/po_/)
    await everything.waitForLoadState('networkidle')
    await fits(everything, `a post to review (${lang}) at 360 px`)
    await everything.keyboard.press('e')
    await everything.getByRole('dialog', { name: change }).locator('textarea').first().waitFor()
    // A day of another year also says the year. The demo has such days only at the end of one, so the longest day is written in here.
    const longest = () => everything.locator('.day-field .clip').evaluateAll((all, day) => all.map((one) => (one.firstChild.nodeValue = day)).length, lang === 'id' ? 'Sen, 22 Mar 2027' : 'Mon, 22 Mar 2027')
    check((await longest()) > 0, 'the form of a post has a day')
    await fits(everything, `the form of a post (${lang}) at 360 px`)
    await everything.goto('/zero/analytics?panel=type')
    await everything.locator('.day-field .clip').waitFor()
    check((await longest()) > 0, 'typed numbers have a day')
    await fits(everything, `typed numbers (${lang}) at 360 px`)
  }))
  // So does what opens on top: chosen pictures, one of them with its tags, and the question that an app asks.
  await small.goto('/zero/library')
  await small.getByRole('button', { name: 'Pilih beberapa' }).click()
  for (const n of [0, 1]) await small.locator('.lib-tile').nth(n).click()
  await small.getByText('2 dipilih').waitFor()
  await fits(small, 'the bar for chosen pictures')
  await small.goto('/zero/library/' + (await small.api('/api/b/zero/assets?q=reel')).body.items[0].id)
  await small.getByRole('button', { name: /^Hapus / }).first().waitFor()
  await fits(small, 'a picture of the library')
  // Somebody sends a photo that is here already, under another name. The page says which one it is and opens it.
  await small.goto('/zero/library')
  const { items: photos } = (await small.api('/api/b/zero/assets?kind=image&limit=100')).body
  const old = photos.at(-1)
  const same = await small.evaluate(async (id) => [...new Uint8Array(await (await fetch(`/api/b/zero/assets/${id}/file`)).arrayBuffer())], old.id)
  await small.locator('.lib-page input[type=file]').setInputFiles({ name: 'IMG_2044.jpg', mimeType: old.mime, buffer: Buffer.from(same) })
  const said = small.getByRole('status').filter({ hasText: `“${old.title}” sudah ada di pustaka` })
  await said.locator('img').waitFor()
  await picture(small, '5-already-there')
  await said.getByRole('button', { name: 'Buka' }).click()
  await small.getByRole('dialog').getByRole('heading', { name: old.title }).waitFor()
  check((await small.api('/api/b/zero/assets?kind=image&limit=100')).body.items.length === photos.length, 'nothing was added twice')
  // Every account says when its numbers were read, and somebody who does not want to wait reads them again.
  await small.goto('/zero/analytics?panel=sources')
  const reads = small.locator('.an-source')
  await reads.first().waitFor()
  check((await reads.allInnerTexts()).every((text) => /dibaca/.test(text)), 'numbers that are there were read', await reads.allInnerTexts())
  await small.getByRole('button', { name: 'Baca sekarang' }).click()
  await until('every account was read again', async () => (await reads.allInnerTexts()).every((text) => /dibaca baru saja/.test(text)))
  await fits(small, 'where the numbers come from')
  // On a slow line the old table stays until the new one is there, with the names that belong to it.
  await small.goto('/zero/analytics')
  const aside = small.getByRole('region', { name: 'Berdampingan' })
  await aside.getByRole('button', { name: 'Kampanye' }).click()
  await aside.getByText('Segar tanpa gula').first().waitFor()
  await small.route('**/analytics/table?*', async (route) => {
    const response = await route.fetch()
    await new Promise((r) => setTimeout(r, 700))
    await route.fulfill({ response }).catch(() => {})
  })
  await aside.getByRole('button', { name: 'Format' }).click()
  const between = []
  await until('the table of the formats is there', async () => (between.push(await aside.innerText()), /Reel/.test(between.at(-1))))
  check(!between.some((text) => /\bca_\w/.test(text)), 'an id is no name', between[0])
  const doors = await (await fetch(`${demo.url}/.well-known/oauth-authorization-server`)).json()
  const redirect_uri = 'http://127.0.0.1:9/callback'
  const { client_id } = await (await fetch(doors.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none' }) })).json()
  await small.goto(`${doors.authorization_endpoint}?${new URLSearchParams({ response_type: 'code', client_id, redirect_uri, scope: 'read write', state: 'x', resource: `${demo.url}/mcp`, code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' })}`)
  await small.getByRole('button', { name: 'Pakai akun lain' }).waitFor()
  await fits(small, 'the question of an app')
  await sari.goto('/zfit/calendar')
  await sari.locator('[data-day] [data-post]').first().waitFor()
  check(!/zerofoods\.demo/.test(await sari.locator('main, .so-main, body').first().innerText()), 'the calendar of ZFIT has no ZERO account')

  // An app has the brands and rights that the person gave it, and no more.
  const [narrow, reader] = await Promise.all([app(demo, 'sari', { brands: 'zero' }), app(demo, 'dimas', { brands: 'zero,zfit', scopes: 'read' })])
  check((await narrow.call('posts_list', { limit: 1 })).posts.length === 1, 'the app reads its brand')
  const other = await narrow.refused('posts_list', { brand: 'zfit' })
  check(!/zfit/i.test(other.replace('brand: zfit', '')) || /zero/i.test(other), 'the app gets no other brand', other)
  const allowed = await reader.tools()
  check(allowed.includes('posts_list') && !allowed.includes('posts_create'), 'an app that may only read has no tools to write', allowed)
  await reader.refused('posts_create', { brand: 'zero', caption: 'Tidak boleh', accounts: [{ account_id: 'ac_zero_ig' }] })
  // “read” shows sales and spend. Product costs, margins and what is left need a right of their own.
  const { result } = await reader.call('profit_brand', { brand: 'zero' })
  check(result.net_sales > 0 && !['product_cost', 'packing', 'earned', 'contribution', 'margin', 'break_even_roas'].some((key) => key in result), 'profit needs its own right', Object.keys(result))

  // One button ends it, at once.
  const connections = (await sari.api('/api/agents')).body
  const list = connections.items ?? connections.agents ?? connections.connections ?? connections
  check(list.length >= 1, 'the settings list the connection', connections)
  for (const one of list) await sari.api(`/api/agents/${one.id}`, 'DELETE')
  const ended = await narrow.refused('posts_list', { limit: 1 })
  check(/ended|connect again|401|invalid/i.test(ended), 'a connection that was ended does nothing more', ended)

  // Somebody who leaves the team is out at once, also with the page still open.
  const team = (await sari.api('/api/b/zero/team')).body
  const member = (team.members ?? team).find((m) => m.name === 'Putri')
  await sari.api(`/api/b/zero/team/${member.id}`, 'DELETE')
  putri.expect(/^40[134] /)
  await until('Putri is out', async () => [401, 404].includes((await putri.api('/api/b/zero/posts')).status))
}
