import type { App } from '../../../core/app.ts'
import type { Health, LivePrivacy, LiveRule, ResultKey } from '../../../../shared/live.ts'

/** What we want the platform to show. */
export type Plan = {
  id: string
  title: string
  description: string
  startsAt: number
  privacy: LivePrivacy
  cover: { type: string; body: Buffer } | null
}

/** What exists at the platform. It is saved after every step, so an interruption never leads to a second live. */
export type Made = {
  externalId?: string
  /** YouTube keeps the address and key in an object of its own. */
  streamId?: string
  bound?: boolean
  /** The start that we sent, to find the live again after an unclear answer. */
  sentStart?: number
  server?: string
  key?: string
  /** Until when the address works. */
  until?: number | null
  watchUrl?: string
  /** 'sent', or why the cover did not arrive. A live works without it. */
  cover?: 'sent' | 'failed'
  /** The recording at Facebook has its own id. */
  videoId?: string
}

/**
 * waiting   – exists, not on air
 * armed     – public as soon as a picture arrives (Facebook)
 * starting  – the platform is putting it on air
 * live      – on air. Only the platform's own word leads here
 * ending    – the platform is closing it
 * ended     – over
 * gone      – the platform does not have it any more
 * revoked   – taken down by the platform
 * unknown   – an answer that we do not understand. It changes nothing
 */
export type Broadcast = 'waiting' | 'armed' | 'starting' | 'live' | 'ending' | 'ended' | 'gone' | 'revoked' | 'unknown'
export type Reading = {
  broadcast: Broadcast
  /** Does a picture arrive? null: the platform did not say. */
  signal: boolean | null
  health: Health | null
  viewers: number | null
  startedAt: number | null
  endedAt: number | null
  /** For an ended live: was it ever on air? Left out when the platform does not say. */
  aired?: boolean
  watchUrl?: string
  videoId?: string
  /** The platform's own word, for the history. */
  word: string
}

/** One connected channel or Page. */
export type Link = {
  app: App
  /** The channel or Page id. */
  external: string
  token(fresh?: boolean): Promise<string>
}

/**
 * The same questions for every platform. An adapter for a platform without a usable API has `rule.mode` 'app' and answers each of
 * these with a refusal in words, so nothing can pretend to work.
 */
export type Adapter = {
  rule: LiveRule
  /** Why this channel may not go live, or '' when nothing speaks against it. */
  allowed(link: Link): Promise<string>
  /** Makes the live and its address. `save` is called after each step that the platform confirmed. */
  make(link: Link, plan: Plan, made: Made, save: (made: Made) => void): Promise<void>
  /** Looks for a live whose creation had no clear answer. 'unknown': this platform cannot tell. */
  find(link: Link, plan: Plan, made: Made): Promise<Made | 'none' | 'unknown'>
  change(link: Link, plan: Plan, made: Made, what: { words: boolean; time: boolean; privacy: boolean; cover: boolean }): Promise<Made>
  read(link: Link, made: Made): Promise<Reading>
  start(link: Link, made: Made): Promise<void>
  end(link: Link, made: Made): Promise<void>
  remove(link: Link, made: Made): Promise<void>
  /** Numbers after the live. What the platform does not report is left out. */
  results(link: Link, made: Made, live: { startedAt: number; endedAt: number; now: number }): Promise<Partial<Record<ResultKey, number>>>
}
