import type { Row } from '../../core/db.ts'
import { MINUTE } from '../../../shared/time.ts'
import type { Health, LiveFull, LiveState, Shown } from '../../../shared/live.ts'
import type { Made, Reading } from './adapters/index.ts'

/** streams.external: what we asked the platform for, and what it last said. The address and the key are not in here. */
export type External = {
  made?: Omit<Made, 'server' | 'key'>
  asked?: '' | 'create' | 'start' | 'end'
  askedAt?: number
  signal?: boolean | null
  health?: Health | null
  viewers?: number | null
  peak?: number | null
  samples?: [at: number, viewers: number][]
  checkedAt?: number
  word?: string
  clock?: 'platform' | 'person'
  /** We did not see the moment itself, for example because the server was asleep. Then no length is worked out. */
  rough?: boolean
  misses?: number
  step?: LiveFull['step']
}
export type Situation = { state: LiveState; trouble: string; startedAt: number | null; endedAt: number | null; external: External }
export type Happened = { kind: 'ready' | 'lost' | 'live' | 'ended' | 'failed'; note?: string }

/** How long a platform may take to do what a person asked before we say that something is odd. */
export const PATIENCE = 3 * MINUTE
/** Reading once more is enough to forget these. */
const PASSING = new Set(['connection', 'key', 'busy', 'quota', 'offline', 'unsure-create', 'unsure-start', 'unsure-end', 'armed', 'no-picture', 'other', 'live-off', 'blocked', 'rights'])
const SAMPLE_EVERY = 55_000
const SAMPLES = 400

/**
 * Turns the platform's word into our state. This is the only place where a live becomes `live`, and it takes the platform to say so:
 * a click, a sent request or a picture from OBS never does.
 */
export function settle(before: Situation, reading: Reading, now: number, platform: string): Situation & { happened: Happened[] } {
  const ex: External = { ...before.external, checkedAt: now, word: reading.word, misses: 0 }
  let { state, trouble, startedAt, endedAt } = before
  const happened: Happened[] = []
  const open = state === 'created' || state === 'ready'
  const late = !!ex.askedAt && now - ex.askedAt > PATIENCE
  const seen = !!before.external.checkedAt && now - before.external.checkedAt < 5 * MINUTE
  const done = () => ({ state, trouble, startedAt, endedAt, external: ex, happened })
  const close = () => Object.assign(ex, { asked: '', signal: null, health: null, viewers: null })
  if (!open && state !== 'live') return done()
  if (['waiting', 'armed', 'starting', 'live'].includes(reading.broadcast)) {
    ex.signal = reading.signal
    ex.health = reading.health
  }

  switch (reading.broadcast) {
    case 'unknown':
      return { ...before, external: { ...before.external, checkedAt: now, word: reading.word }, happened }

    case 'waiting': {
      // A platform does not take back a live that was on air, so this would be an odd answer. The next one decides.
      if (state === 'live') return { ...before, happened }
      const next = reading.signal ? 'ready' : 'created'
      if (next !== state) happened.push({ kind: next === 'ready' ? 'ready' : 'lost' })
      state = next
      if (ex.asked === 'start' && late) {
        ex.asked = ''
        trouble = platform === 'facebook' ? 'not-on-air' : 'slow-start'
      } else if (ex.asked !== 'start' && PASSING.has(trouble)) trouble = ''
      break
    }

    case 'armed':
      if (state === 'live') trouble = 'no-picture'
      else {
        state = 'created'
        ex.asked = 'start'
        ex.askedAt ??= now
        trouble = 'armed'
      }
      break

    case 'starting':
      if (state === 'live') return { ...before, happened }
      if (ex.asked !== 'start') Object.assign(ex, { asked: 'start', askedAt: now })
      else if (late) trouble = 'slow-start'
      if (reading.signal) state = 'ready'
      break

    case 'live': {
      if (state !== 'live') {
        happened.push({ kind: 'live' })
        ex.rough = !reading.startedAt && !seen
        ex.clock = 'platform'
      }
      startedAt = reading.startedAt ?? startedAt ?? now
      state = 'live'
      if (ex.asked === 'end' && late) {
        ex.asked = ''
        trouble = 'slow-end'
      } else if (ex.asked !== 'end') {
        ex.asked = ''
        trouble = trouble === 'slow-end' ? trouble : ''
      }
      if (reading.signal === false) trouble = 'no-picture'
      ex.viewers = reading.viewers
      if (reading.viewers !== null) {
        ex.peak = Math.max(ex.peak ?? 0, reading.viewers)
        const samples = [...(ex.samples ?? [])]
        if (!samples.length || now - samples[samples.length - 1][0] >= SAMPLE_EVERY) samples.push([now, reading.viewers])
        // A long live keeps every second reading, so the curve stays complete and the row stays small.
        ex.samples = samples.length > SAMPLES ? samples.filter((_, i) => i % 2 === 0) : samples
      }
      break
    }

    case 'ending':
      if (state === 'live' && ex.asked !== 'end') Object.assign(ex, { asked: 'end', askedAt: now })
      break

    case 'ended': {
      close()
      const aired = reading.aired ?? (state === 'live' || startedAt !== null)
      if (aired) {
        if (state !== 'live' && !reading.startedAt) ex.rough = true
        startedAt = reading.startedAt ?? startedAt
        endedAt = reading.endedAt ?? (seen ? now : null)
        ex.clock = 'platform'
        state = 'ended'
        trouble = ''
        happened.push({ kind: 'ended' })
      } else {
        state = 'failed'
        trouble = 'never-live'
        happened.push({ kind: 'failed', note: trouble })
      }
      break
    }

    case 'gone':
    case 'revoked': {
      close()
      trouble = reading.broadcast
      if (state === 'live') {
        state = 'ended'
        endedAt = seen ? now : null
        happened.push({ kind: 'ended', note: trouble })
      } else {
        state = 'failed'
        happened.push({ kind: 'failed', note: trouble })
      }
      break
    }
  }
  return done()
}

/**
 * Where the platform shows something else than the plan, with what it shows. A part that the platform did not name is no difference,
 * and neither are spaces and line breaks, because platforms tidy them up.
 */
export function differences(plan: Row, shown: Partial<Shown> = {}): Partial<Shown> {
  const plain = (text: string) => text.replace(/\s+/g, ' ').trim()
  const out: Partial<Shown> = {}
  if (shown.title !== undefined && plain(shown.title) !== plain(plan.title)) out.title = shown.title
  if (shown.description !== undefined && plain(shown.description) !== plain(plan.description)) out.description = shown.description
  if (shown.startsAt !== undefined && Math.floor(shown.startsAt / MINUTE) !== Math.floor(plan.starts_at / MINUTE)) out.startsAt = shown.startsAt
  if (shown.privacy !== undefined && shown.privacy !== plan.privacy) out.privacy = shown.privacy
  return out
}

/** Which way a live may go. Every change of `state` in the service passes here. */
const WAYS: Record<LiveState, LiveState[]> = {
  planned: ['created', 'ended', 'cancelled', 'failed'],
  created: ['ready', 'live', 'ended', 'cancelled', 'failed'],
  ready: ['created', 'live', 'ended', 'cancelled', 'failed'],
  live: ['ended'],
  ended: [],
  cancelled: [],
  failed: ['created', 'ended', 'cancelled', 'planned'],
}
export const mayGo = (from: LiveState, to: LiveState) => from === to || WAYS[from].includes(to)
