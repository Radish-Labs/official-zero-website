import { check, until } from './kit.mjs'

/**
 * When publishing goes wrong. The network refuses a post, an answer of Buffer gets lost, and somebody changes a post that already
 * waits at Buffer. Each time the screen must say what is true, and nothing may go out twice.
 */
export const name = 'a refused post, a lost answer, and a change after scheduling'

export async function run({ demo, as, phone, picture }) {
  const control = `http://127.0.0.1:${demo.port + 12}/_control`
  const tell = (body) => fetch(control, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  /** What Buffer holds with these words. The dashboard is not asked. */
  const atBuffer = async (words) => (await (await fetch(control)).json()).posts.filter((p) => p.text.includes(words))

  const dimas = await as('dimas')
  const read = async (id) => (await dimas.api(`/api/b/zero/posts/${id}`)).body
  /** Lets time pass until this moment, for the dashboard and for Buffer. */
  let ahead = 0
  const goTo = async (moment) => { const ms = moment - Date.now() - ahead; ahead += ms; await demo.later(ms) }
  const find = async (title) => (await dimas.api('/api/b/zero/posts?limit=200')).body.items.find((p) => p.title === title)
  const work = (what, ask) => until(what, async () => { await demo.tick(); return ask() }, { timeout: 30_000, every: 300 })

  // 1. TikTok refused a video an hour ago. The first page says so, and the reason is in the words of the network.
  const refused = await find('Es kopi susu versi dapur kantor')
  const reason = 'TikTok does not allow the music in this video. Upload it with other music and ask for approval again.'
  // Whoever wrote it hears about it too, and comes straight to the button that helps. Only an approver may send it once more.
  const writer = await as('putri')
  await writer.goto('/zero')
  await writer.getByText('“Es kopi susu versi dapur kantor” was not published').click()
  await writer.waitForURL(new RegExp(`/zero/review/${refused.id}`))
  await writer.locator(phone ? '.rv-acts' : '.rv-out').getByText(reason).waitFor()
  await writer.locator('.rv-acts .btn.is-main').filter({ hasText: 'Edit' }).waitFor()
  check(!(await writer.getByRole('button', { name: 'Try again' }).count()), 'a writer cannot send it')
  await picture(writer, '0-writer')
  await dimas.goto('/zero')
  await dimas.getByText('“Es kopi susu versi dapur kantor” was not published').waitFor()
  await picture(dimas, '1-overview')
  await dimas.goto('/zero/connections')
  const row = (title) => dimas.locator('.cn-delivery', { hasText: title }).first()
  await row(refused.title).scrollIntoViewIfNeeded()
  await row(refused.title).locator('.cn-hit').click()
  await dimas.getByRole('dialog').getByText('TikTok says: “The music in this video is not available for business accounts.”').waitFor()
  await picture(dimas, '2-reason')
  // For everybody who reads Indonesian the first page says what to do about it, and English words carry the name of who wrote them.
  const sari = await as('sari', { lang: 'id' })
  await sari.goto('/zero')
  await sari.getByText('TikTok tidak mengizinkan musik di video ini. Unggah video dengan musik lain, lalu minta persetujuan lagi.').waitFor()
  await sari.goto(`/zero/connections?delivery=${refused.id}`)
  await sari.getByRole('dialog').getByText('Kata TikTok: “The music in this video is not available for business accounts.”').waitFor()
  const before = await atBuffer('dapur kantor')
  check(before.length === 1 && before[0].status === 'error', 'Buffer has it once, as a failure', before)
  // Only another video helps, so that comes first. The same video once more is a rare choice, and TikTok refuses it again.
  const retry = async () => {
    await dimas.getByRole('dialog').getByRole('button', { name: 'More' }).click()
    await dimas.getByRole('menuitem', { name: 'Try again' }).click()
  }
  await dimas.getByRole('dialog').locator('.btn.is-main').filter({ hasText: 'Edit' }).waitFor()
  await retry()
  await until('Buffer has it again', async () => (await read(refused.id)).delivery !== 'failed')
  await work('it is refused again', async () => (await read(refused.id)).delivery === 'failed')
  check((await atBuffer('dapur kantor')).length === 1, 'it is still the same post', await atBuffer('dapur kantor'))
  // TikTok has changed its mind.
  await tell({ refusals: [] })
  await dimas.goto(`/zero/connections?delivery=${refused.id}`)
  await retry()
  await work('the next attempt is live', async () => (await read(refused.id)).delivery === 'live')
  const after = await atBuffer('dapur kantor')
  check(after.length === 1 && after[0].id === before[0].id && after[0].status === 'sent', 'every attempt sent the same post, not another one', after)

  // 2. Buffer takes a post, and its answer gets lost on the way. The screen does not claim anything before it has looked.
  // The next approved post that nobody scheduled yet. Not one of today, because its hour may have passed, and not a story, which has no
  // words to find it by.
  const waiting = (await dimas.api('/api/b/zero/posts?board=approved&limit=200')).body.items.sort((a, b) => a.scheduledAt - b.scheduledAt)
  const post = waiting.find((p) => p.platform === 'instagram' && p.format !== 'story' && p.delivery === 'none' && p.scheduledAt > Date.now() + 86_400_000)
  check(post, 'the demo has an approved post that waits to be scheduled', waiting.map((p) => [p.title, p.platform, p.delivery]))
  const words = post.excerpt.slice(0, 24)
  await dimas.goto(`/zero/review/${post.id}?from=calendar`)
  // On a phone the card about publishing is below the edge, so the bar at the bottom offers the same step.
  const schedule = () => dimas.locator(phone ? '.rv-acts' : '.rv-out').getByRole('button', { name: 'Schedule' })
  await schedule().waitFor()
  await tell({ fail: { op: 'createPost', how: 'mute' } })
  await schedule().click()
  const lost = await until('it left for Buffer', async () => { const p = await read(post.id); return p.delivery !== 'none' && p })
  check(lost.delivery !== 'live', 'nothing is live yet', lost.delivery)
  await work('the dashboard found it at Buffer', async () => (await read(post.id)).delivery === 'scheduled')
  check((await atBuffer(words)).length === 1, 'Buffer has it exactly once', await atBuffer(words))
  await dimas.reload()
  await picture(dimas, '3-scheduled')

  // 3. A writer changes the text while it waits there. It comes back first, and it needs a new approval.
  const putri = await as('putri')
  await putri.goto(`/zero/review/${post.id}?from=calendar`)
  await putri.getByRole('button', { name: /^Edit/ }).or(putri.getByRole('link', { name: /^Edit/ })).first().click()
  const composer = putri.getByRole('dialog').last()
  await composer.getByText('Buffer already has it. When you change text or files, it is taken back and needs a new approval.').waitFor()
  await picture(putri, '4-edit')
  await composer.getByLabel('Caption', { exact: true }).fill('Rasa aren, tanpa gula tambahan. Botol 250 ml.')
  await composer.getByRole('button', { name: 'Save and ask for approval' }).click()
  await putri.getByRole('dialog', { name: 'Take it back and change it?' }).getByRole('button', { name: 'Change it' }).click()
  const back = await until('it waits for a review again', async () => { const p = await read(post.id); return p.status === 'review' && p })
  check(back.delivery === 'none', 'and it is not scheduled any more', back.delivery)
  check(!(await atBuffer(words)).length && !(await atBuffer('Botol 250 ml')).length, 'Buffer has neither the old text nor the new one')
  await picture(putri, '5-back-in-review')

  // The approver sees that it changed, approves the new text, and schedules it. It goes out once, with the new text.
  await dimas.goto(`/zero/review/${post.id}?from=calendar`)
  const decide = (label) => dimas.locator('.rv-acts').getByRole('button', { name: new RegExp(`^${label}`) })
  await decide('Approve').click()
  await until('the new text is approved', async () => (await read(post.id)).status === 'approved')
  await dimas.goto(`/zero/review/${post.id}?from=calendar`)
  await schedule().click()
  await work('Buffer has the new text', async () => (await read(post.id)).delivery === 'scheduled')
  const waits = await read(post.id)
  await goTo(waits.scheduledAt + 5 * 60_000)
  await work('it is live', async () => (await read(post.id)).delivery === 'live')
  const sent = await atBuffer('Botol 250 ml')
  check(sent.length === 1 && sent[0].status === 'sent' && !(await atBuffer(words)).length, 'the new text went out once, the old one never', sent)
  await dimas.goto('/zero/connections')
  await row(post.title).scrollIntoViewIfNeeded()
  await picture(dimas, '6-published')

  // 4. Somebody rewrites a scheduled post inside Buffer, minutes before it goes out. It is live with words that nobody approved,
  // so the first page says that, and the post shows them until somebody has seen it.
  const third = await find('Kirim sebelum jam dua')
  await dimas.goto(`/zero/review/${third.id}?from=calendar`)
  await schedule().click()
  await work('Buffer has the third post', async () => (await read(third.id)).delivery === 'scheduled')
  const [there] = await atBuffer(third.excerpt.slice(0, 24))
  await goTo(third.scheduledAt - 3 * 60_000)
  await tell({ post: { id: there.id, text: 'DISKON 90% HARI INI SAJA' } })
  await goTo(third.scheduledAt + 5 * 60_000)
  await work('the third post is live', async () => (await read(third.id)).delivery === 'live')
  await dimas.goto('/zero')
  await dimas.getByText('“Kirim sebelum jam dua” is online with other words than the approved ones').click()
  const card = dimas.locator('.rv-out')
  // On a phone the card lies in the sheet below the preview, and the bar leads there.
  if (phone) await dimas.locator('.rv-acts').getByRole('button', { name: 'Publishing' }).click()
  await card.getByText('DISKON 90% HARI INI SAJA').waitFor()
  await picture(dimas, '7-other-words')
  await card.getByRole('button', { name: 'I have seen it' }).click()
  await card.getByText('DISKON 90% HARI INI SAJA').waitFor({ state: 'detached' })
  check((await read(third.id)).events.some((event) => event.note === 'DISKON 90% HARI INI SAJA'), 'the history keeps the words')

  // 5. Shopee is posted by hand. Somebody marks the wrong post, corrects the link, and then takes the mark back.
  const wulan = await as('wulan')
  const byHand = (await wulan.api('/api/b/jenang-gemi/posts?limit=200')).body.items.find((p) => p.title === 'Cara seduh yang benar')
  await wulan.goto(`/jenang-gemi/review/${byHand.id}?from=calendar`)
  const panel = wulan.locator('.rv-out')
  const sheet = () => wulan.getByRole('dialog').last()
  if (phone) await wulan.getByRole('button', { name: 'Show the details' }).click()
  await panel.getByRole('button', { name: 'Mark as posted' }).click()
  await sheet().getByLabel('Link to the post').fill('https://shopee.co.id/salah')
  await sheet().getByRole('button', { name: 'It is live' }).click()
  await panel.getByRole('button', { name: 'Change the link or time' }).click()
  await sheet().getByLabel('Link to the post').fill('https://shopee.co.id/benar')
  await sheet().getByRole('button', { name: 'Save' }).click()
  await panel.locator('a[href="https://shopee.co.id/benar"]').waitFor()
  await picture(wulan, '8-marked')
  await panel.getByRole('button', { name: 'It is not online' }).click()
  await panel.getByRole('button', { name: 'Mark as posted' }).waitFor()
}
