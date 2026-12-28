import { audit, guard, touch, type Ctx } from '../../core/ctx.ts'
import { requirePerson, stampOf } from '../../core/actor.ts'
import { check } from '../../core/errors.ts'
import { json } from '../../core/db.ts'
import type { Stamp } from '../../../shared/types.ts'

/** How a brand writes, in the words of its manager. Every app that works for the brand reads this first. */
export type Voice = { text: string; by: Stamp | null; at: number | null }
export const LONGEST_VOICE = 4000

export function getVoice(ctx: Ctx): Voice {
  guard(ctx, 'view', 'read')
  const row = ctx.db.get("SELECT value, updated_at FROM settings WHERE brand_id=? AND name='voice'", ctx.brand)
  const saved = json<{ text?: string; by?: Stamp }>(row?.value, {})
  return { text: saved.text ?? '', by: saved.by ?? null, at: row?.updated_at ?? null }
}

/** Only a person may write this. An app that could change it could give orders to the next one. */
export function setVoice(ctx: Ctx, input: { text: string }): Voice {
  guard(ctx, 'manage')
  requirePerson(ctx.actor)
  const text = input.text.normalize('NFC').replace(/\r\n?/g, '\n').trim()
  check([...text].length <= LONGEST_VOICE, 'This text is too long. {max} characters is the limit.', 400, { max: LONGEST_VOICE })
  ctx.db.tx(() => {
    ctx.db.run(
      "INSERT INTO settings (brand_id, name, value, updated_at) VALUES (?, 'voice', ?, ?) ON CONFLICT (brand_id, name) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
      ctx.brand,
      JSON.stringify({ text, by: stampOf(ctx.actor) }),
      ctx.now,
    )
    audit(ctx, 'brand.voice', { type: 'brand', id: ctx.brand })
    touch(ctx, 'agents')
  })
  return getVoice(ctx)
}
