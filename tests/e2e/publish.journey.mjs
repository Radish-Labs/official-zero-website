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
  const find = async (title) => (await dimas.api('/api/b/zero/posts?limit=200')).body.items.find((p) => p.title === title)
  const work = (what, ask) => until(what, async () => { await demo.tick(); return ask() }, { timeout: 30_000, every: 300 })

  // 1. TikTok refused a video an hour ago. The first page says so, and the reason is in the words of the network.
  const refused = await find('Es kopi susu versi dapur kantor')
  await dimas.goto('/zero')
  await dimas.getByText('“Es kopi susu versi dapur kantor” was not published').waitFor()
  await picture(dimas, '1-overview')
  await dimas.goto('/zero/connections')
  const row = (title) => dimas.locator('.cn-delivery', { hasText: title }).first()
  await row(refused.title).scrollIntoViewIfNeeded()
  await row(refused.title).locator('.cn-hit').click()
  await dimas.getByRole('dialog').getByText('The music in this video is not available for business accounts.').waitFor()
  await picture(dimas, '2-reason')
  const before = await atBuffer('dapur kantor')
  check(before.length === 1 && before[0].status === 'error', 'Buffer has it once, as a failure', before)
  await dimas.getByRole('dialog').getByRole('button', { name: 'Try again' }).click()
  await work('the second attempt is live', async () => (await read(refused.id)).delivery === 'live')
  const after = await atBuffer('dapur kantor')
  check(after.length === 1 && after[0].id === before[0].id && after[0].status === 'sent', 'the second attempt sent the same post, not another one', after)

  // 2. Buffer takes a post, and its answer gets lost on the way. The screen does not claim anything before it has looked.
  // Any approved post that nobody scheduled yet. Not one of today, because its hour may have passed, and not a story, which has no words
  // to find it by.
  const waiting = (await dimas.api('/api/b/zero/posts?board=approved&limit=200')).body.items
  const post = waiting.find((p) => p.platform === 'instagram' && p.format === 'feed' && p.delivery === 'none' && p.scheduledAt > Date.now() + 86_400_000)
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
  await demo.later(waits.scheduledAt - Date.now() + 5 * 60_000)
  await work('it is live', async () => (await read(post.id)).delivery === 'live')
  const sent = await atBuffer('Botol 250 ml')
  check(sent.length === 1 && sent[0].status === 'sent' && !(await atBuffer(words)).length, 'the new text went out once, the old one never', sent)
  await dimas.goto('/zero/connections')
  await row(post.title).scrollIntoViewIfNeeded()
  await picture(dimas, '6-published')
}
