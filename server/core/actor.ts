import { allows, type Memberships, type Need, type Scope } from '../../shared/access.ts'
import type { BrandId } from '../../shared/brands.ts'
import { Problem, check, missing } from './errors.ts'

/** Who is doing this. Every service function gets one, so the same rules hold for the browser, for Claude and for the clock. */
export type Actor =
  | { type: 'user'; id: string; name: string; owner: boolean; memberships: Memberships; sessionId: string }
  | {
      type: 'agent'
      /** The connection that the person can take back at any time. */
      id: string
      /** 'Claude', 'ChatGPT' or whatever the app calls itself. */
      name: string
      userId: string
      userName: string
      /** Already cut down to the brands and permissions that both the connection and its person have. */
      memberships: Memberships
      scopes: Scope[]
    }
  | { type: 'system'; id: 'system'; name: string }

/** Kept beside everything that an actor writes. */
export type Stamp = { type: Actor['type']; id: string; name: string; userId?: string; userName?: string }

export const stampOf = (actor: Actor): Stamp =>
  actor.type === 'agent'
    ? { type: 'agent', id: actor.id, name: actor.name, userId: actor.userId, userName: actor.userName }
    : { type: actor.type, id: actor.id, name: actor.name }

/** For sentences and files that the server writes, the same in every language: Claude (Putri). */
export const nameOfStamp = (by: Stamp): string => (by.userName ? `${by.name} (${by.userName})` : by.name)

export function can(actor: Actor, brand: BrandId, need: Need): boolean {
  if (actor.type === 'system') return true
  if (actor.type === 'user' && actor.owner) return true
  return allows(actor.memberships[brand], need)
}

const REFUSALS: Record<Need, string> = {
  view: 'You do not have this brand.',
  create: 'You can look at this brand, but not change it. Ask its manager for access.',
  approve: 'Only an approver can do this. Ask one of them, or ask the brand manager for access.',
  manage: 'Only the brand manager can do this.',
  profit: 'You cannot see profit for this brand. Ask the owner for access.',
}

export function requireBrand(actor: Actor, brand: BrandId | undefined, need: Need): asserts brand is BrandId {
  // A brand that somebody does not have looks the same as one that does not exist.
  if (!brand || !can(actor, brand, 'view')) throw missing('This brand')
  if (!can(actor, brand, need)) throw new Problem(403, REFUSALS[need], {}, need === 'profit' ? 'no-profit' : 'no-permission')
}

/**
 * Approving, publishing, switching on auto-publish and handling keys are for a signed-in person only. There is no scope that
 * opens these for an agent, and no setting that turns this check off.
 */
export function requirePerson(actor: Actor): asserts actor is Extract<Actor, { type: 'user' }> {
  check(actor.type === 'user', 'Only a person can do this, in the marketing dashboard.', 403, {}, 'person-only')
}

export function requireScope(actor: Actor, scope: Scope) {
  if (actor.type !== 'agent') return
  check(actor.scopes.includes(scope), 'This connection does not include that. Its owner can change it under Connections.', 403, {}, 'no-scope')
}

export const isAgent = (actor: Actor): actor is Extract<Actor, { type: 'agent' }> => actor.type === 'agent'

/** What an approver decided stands until an approver changes it. An app never decides, whoever it belongs to. */
export const mayDecide = (ctx: { actor: Actor; brand: BrandId }) => can(ctx.actor, ctx.brand, 'approve') && !isAgent(ctx.actor)
