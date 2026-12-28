import { app, check, fits } from './kit.mjs'

/**
 * A landing page that Claude writes and people decide about. The website only ever sees the version that a person published, and an
 * older version is back with one button. `feed` reads what the website reads.
 */
export const name = 'landing page by Claude, review, publish, back to the old version'

const TITLE = 'Es kopi rumahan tanpa gula'

export async function run({ demo, as, phone, picture }) {
  const claude = await app(demo, 'putri', { brands: ['zero'] })
  const tools = await claude.tools()
  check(tools.includes('pages_submit') && !tools.some((tool) => /approve|publish_page|pages_(publish|approve|roll)/.test(tool)), 'an app can hand in, not approve or publish', tools.filter((tool) => tool.startsWith('page')))

  // Claude reads the guide, writes a draft and hands it in.
  const guide = await claude.call('page_guide', { brand: 'zero' })
  const product = guide.products[0].key ?? guide.products[0].id
  const blocks = [
    { type: 'hero', eyebrow: 'Resep', title: TITLE, text: 'Tiga bahan, lima menit, dan manisnya tetap terasa.', buttons: [{ label: 'Lihat produk', kind: 'product', value: product }] },
    { type: 'steps', title: 'Cara membuat', items: [{ title: 'Seduh', text: 'Seduh dua sendok kopi dengan 60 ml air panas.' }, { title: 'Campur', text: 'Tambahkan es, susu, dan sirup ZERO.' }] },
    { type: 'products', title: 'Pilih produk Anda', keys: [product] },
  ]
  const made = await claude.call('pages_create', { brand: 'zero', kind: 'landing', title: TITLE, slug: 'es-kopi-rumahan', summary: 'Resep es kopi susu tanpa gula untuk di rumah.', blocks })
  const id = made.id ?? made.page?.id
  const sent = await claude.call('pages_submit', { brand: 'zero', page_id: id, version: made.version ?? made.page?.version, note: 'Mohon cek langkahnya.' })
  check(/review/.test(JSON.stringify(sent)), 'the draft waits for a person', sent)

  const feed = async () => {
    const res = await fetch(`${demo.url}/api/site/zero/page?kind=landing&slug=es-kopi-rumahan`)
    return { status: res.status, page: res.ok ? (await res.json()).page : null }
  }
  check((await feed()).status === 404, 'the website does not know a draft')

  // Sari finds it in the list and sends it back.
  const sari = await as('sari')
  const button = (name) => sari.getByRole('button', { name, exact: true }).first()
  await sari.goto('/zero/pages?status=review')
  await sari.getByText(TITLE).first().click()
  await sari.waitForURL(new RegExp(id))
  await sari.frameLocator('iframe').first().getByText('Tiga bahan').waitFor()
  await picture(sari, '1-review')
  await button('Send back').click()
  const back = sari.getByRole('dialog', { name: 'Send back' })
  await back.getByLabel('What should change?').fill('Tulis takaran sirupnya juga.')

  // While she writes, Claude changes the page. Her note is about other words then, so she looks at the new ones first.
  // What arrives in the first moment after opening counts as loaded late, so this waits as long as somebody who reads.
  await sari.waitForTimeout(1600)
  const open = await claude.call('pages_get', { brand: 'zero', page_id: id })
  await claude.call('pages_save', { brand: 'zero', page_id: id, version: open.version, blocks: open.page.blocks.map((block) => (block.type === 'hero' ? { ...block, eyebrow: 'Resep rumahan' } : block)) })
  const news = sari.getByRole('dialog', { name: 'What changed just now' })
  const seen = async (words) => {
    await news.locator('ins').filter({ hasText: words }).first().waitFor()
    await news.getByRole('button', { name: 'I have seen it' }).click()
    await news.waitFor({ state: 'detached' })
  }
  await sari.evaluate(() => window.dispatchEvent(new Event('focus')))
  await sari.getByText('This page changed while you were looking at it.').first().waitFor()
  await back.getByRole('button', { name: 'Send back' }).click()
  await seen('rumahan')
  await button('Send back').click()
  check((await back.getByLabel('What should change?').inputValue()) === 'Tulis takaran sirupnya juga.', 'the note is still there')
  await back.getByRole('button', { name: 'Send back' }).click()
  await back.waitFor({ state: 'detached' })

  // Claude reads the note, changes only that, and hands it in again.
  const read = await claude.call('pages_get', { brand: 'zero', page_id: id })
  check(JSON.stringify(read).includes('takaran sirup'), 'Claude can read what the reviewer wants', read)
  const old = read.blocks ?? read.page?.blocks
  const next = old.map((block) => (block.type === 'steps' ? { ...block, items: [block.items[0], { title: 'Campur', text: 'Tambahkan es, 150 ml susu, dan 15 ml sirup ZERO.' }] } : block))
  const saved = await claude.call('pages_save', { brand: 'zero', page_id: id, version: read.version ?? read.page?.version, blocks: next, note: 'Takaran susu dan sirup sudah ditulis.' })
  await claude.call('pages_submit', { brand: 'zero', page_id: id, version: saved.version ?? saved.page?.version, note: 'Takaran sudah ada.' })

  // Approved is not published yet.
  await sari.goto('/zero/pages?status=review')
  await sari.getByText(TITLE).first().click()
  await sari.frameLocator('iframe').first().getByText('15 ml sirup').waitFor()
  await picture(sari, '2-changed')
  await button('Approve').click()
  await button('Publish…').waitFor()
  check((await feed()).status === 404, 'approved is not published')
  await button('Publish…').click()
  await picture(sari, '3-publish')
  await sari.getByRole('button', { name: /^Publish on / }).click()
  await sari.getByRole('dialog').waitFor({ state: 'detached' })
  const first = await feed()
  check(first.status === 200 && first.page.html.includes('15 ml sirup') && first.page.brand === 'zero', 'the website gets the published version', first)

  // A new version by Claude does not touch what is online, and a person has to approve it again.
  const now = await claude.call('pages_get', { brand: 'zero', page_id: id })
  const newer = (now.blocks ?? now.page?.blocks).map((block) => (block.type === 'hero' ? { ...block, text: 'Empat bahan, dan busa susu di atasnya.' } : block))
  const again = await claude.call('pages_save', { brand: 'zero', page_id: id, version: now.version ?? now.page?.version, blocks: newer, note: 'Pembuka baru.' })
  check((await feed()).page.html.includes('Tiga bahan'), 'a change does not touch what is online')
  sari.expect(/^409 POST .*\/publish/)
  const early = await sari.api(`/api/b/zero/pages/${id}/publish`, 'POST', { version: again.version ?? again.page?.version, revision: (await sari.api(`/api/b/zero/pages/${id}`)).body.revision })
  check(early.status === 409, 'a new version cannot be published without a new approval', early)
  await claude.call('pages_submit', { brand: 'zero', page_id: id, version: again.version ?? again.page?.version, note: 'Pembuka baru.' })

  // Sari still has the page open. The new words arrive by themselves, and she cannot approve them before she looked at them.
  await sari.waitForTimeout(1600)
  await sari.evaluate(() => window.dispatchEvent(new Event('focus')))
  await sari.getByText('This page changed while you were looking at it.').first().waitFor()
  check((await button('Approve').count()) === 0, 'nobody approves words that came while they were reading others')
  await picture(sari, '4-replaced')
  await button('See what changed').click()
  await seen('Empat')
  await button('Approve').click()
  await button('Publish…').click()
  await sari.getByRole('button', { name: /^Publish on / }).click()
  await sari.getByRole('dialog').waitFor({ state: 'detached' })
  check((await feed()).page.html.includes('Empat bahan'), 'the new version is online')

  // One button brings the old version back.
  if (phone) {
    await sari.getByRole('button', { name: /^More/ }).first().click()
    await sari.getByRole('menuitem', { name: 'Versions and history' }).click()
  } else await button('History').click()
  const versions = sari.locator('.pg-versions li')
  await versions.filter({ hasNotText: 'Online' }).filter({ hasText: 'Approved' }).first().getByRole('button', { name: /^More/ }).click()
  await sari.getByRole('menuitem', { name: 'Put this version online again' }).click()
  await picture(sari, '5-back')
  await sari.getByRole('button', { name: 'Put it online' }).click()
  await sari.getByText(/is online again/).first().waitFor()
  check((await feed()).page.html.includes('Tiga bahan'), 'the old version is online again')

  // The real website has no pages of the demo. The link to it shows our own drawing of what is online, not an error page.
  await sari.goto(`/zero/editor/${id}`)
  await sari.getByRole('button', { name: /^More/ }).first().click()
  const [website] = await Promise.all([sari.context().waitForEvent('page'), sari.getByRole('menuitem', { name: 'See it on the website' }).click()])
  await website.getByText('Tiga bahan').waitFor()
  check(new URL(website.url()).origin === new URL(demo.url).origin, 'nothing opens the real website', website.url())
  await picture(website, '5b-website')
  await website.close()

  // Taken off the website: gone, not only missing, so that the website throws its copy away.
  const page = (await sari.api(`/api/b/zero/pages/${id}`)).body
  const off = await sari.api(`/api/b/zero/pages/${id}/offline`, 'POST', { version: page.version })
  check(off.status === 200 && (await feed()).status === 410, 'an offline page is gone for the website', [off.status, (await feed()).status])

  // A page by hand. Its address comes from the title, and Putri sees it and chooses another one, also on a phone.
  const putri = await as('putri')
  await putri.goto('/zero/pages')
  await putri.getByRole('button', { name: 'New page' }).first().click()
  const fresh = putri.getByRole('dialog', { name: 'New page' })
  await fresh.getByRole('radio', { name: /^Promo/ }).click()
  await fresh.getByLabel('Title').fill('Paket hemat untuk kantor')
  const address = fresh.getByLabel('Address', { exact: true })
  check((await address.inputValue()) === 'paket-hemat-untuk-kantor', 'the title gives the address', await address.inputValue())
  await address.scrollIntoViewIfNeeded()
  await picture(putri, '6-address')
  await fits(putri, 'the new page')
  await address.fill('paket kantor')
  await fresh.getByRole('button', { name: 'Create and open' }).click()
  await putri.waitForURL(/\/editor\//)
  const own = (await putri.api(`/api/b/zero/pages/${putri.url().match(/editor\/([^/?]+)/)[1]}`)).body
  check(own.doc.slug === 'paket-kantor' && own.title === 'Paket hemat untuk kantor', 'the page has the address that was typed', [own.doc.slug, own.title])

  // A step that she left empty shows her a pale example. Whoever decides sees the page without it, as visitors will.
  const three = [
    { id: 'pembuka', type: 'hero', title: own.title, text: 'Untuk rapat pagi.', buttons: [{ label: 'Lihat produk', kind: 'product', value: product }] },
    { id: 'langkah', type: 'steps', title: 'Cara pesan', items: [{ title: 'Pilih rasa', text: 'Lima rasa.' }, { title: 'Isi alamat', text: 'Alamat kantor.' }, { title: '', text: '' }] },
  ]
  const filled = await putri.api(`/api/b/zero/pages/${own.id}`, 'PATCH', { version: own.version, summary: 'Paket untuk kantor.', blocks: three })
  check(filled.status === 200, 'the page has three steps', filled)
  const handed = await putri.api(`/api/b/zero/pages/${own.id}/submit`, 'POST', { version: filled.body.version })
  check(handed.status === 200, 'it waits for a review', handed)
  const thirdStep = async (who) => {
    await who.goto(`/zero/editor/${own.id}`)
    const list = who.frameLocator('iframe').first().locator('[data-block=langkah] li')
    await list.getByText('Alamat kantor.').waitFor()
    return list.count()
  }
  check((await thirdStep(putri)) === 3, 'the writer sees where something is still empty')
  await picture(putri, '7-writer')
  check((await thirdStep(sari)) === 2, 'the approver sees only what goes online')
  await picture(sari, '8-approver')
  await claude.leave()
}
