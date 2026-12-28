import type { BrandId } from './brands.ts'

/**
 * What a person may do inside one brand. Each role includes the ones before it.
 * viewer  – look at everything except profit
 * creator – write posts, pages and campaigns, and send them for review
 * approver – approve, send back, hold, schedule and publish
 * manager – also accounts, connections and the brand's team
 */
export type Role = 'viewer' | 'creator' | 'approver' | 'manager'
export const ROLES: Role[] = ['viewer', 'creator', 'approver', 'manager']

/** What an action asks for. `profit` is a separate permission, because margins are not for everybody. */
export type Need = 'view' | 'create' | 'approve' | 'manage' | 'profit'

export type Membership = { role: Role; profit: boolean }
export type Memberships = Partial<Record<BrandId, Membership>>

const rank: Record<Role, number> = { viewer: 1, creator: 2, approver: 3, manager: 4 }
const asks: Record<Exclude<Need, 'profit'>, number> = { view: 1, create: 2, approve: 3, manage: 4 }

export function allows(member: Membership | undefined, need: Need): boolean {
  if (!member) return false
  return need === 'profit' ? member.profit : rank[member.role] >= asks[need]
}

/** What the person lets Claude or ChatGPT do. An agent never gets more than its person has. */
export type Scope =
  | 'read'
  | 'content.write'
  | 'assets.write'
  | 'campaigns.write'
  | 'pages.write'
  | 'live.write'
  | 'metrics.write'
  | 'profit.read'

export const SCOPES: { id: Scope; label: string; about: string; need: Need }[] = [
  { id: 'read', label: 'Look at posts, campaigns, pages and results', about: 'Needed for everything else', need: 'view' },
  { id: 'content.write', label: 'Write and revise posts', about: 'They always come back to a person for review', need: 'create' },
  { id: 'assets.write', label: 'Add photos and videos to the library', about: 'And change their names, descriptions and tags. Up to 1 GB a file', need: 'create' },
  { id: 'campaigns.write', label: 'Create campaigns and tracking links', about: 'Also gives an order without a link to its campaign. Budgets are plans, nothing is bought', need: 'create' },
  { id: 'pages.write', label: 'Write landing pages and articles', about: 'A person approves before anything goes online', need: 'create' },
  { id: 'live.write', label: 'Plan live streams', about: 'It cannot start or stop a broadcast', need: 'create' },
  { id: 'metrics.write', label: 'Save own numbers and formulas', about: 'Numbers you read out to it, and formulas over what is there', need: 'create' },
  { id: 'profit.read', label: 'Read campaign profit', about: 'Only for brands where you can see profit yourself', need: 'profit' },
]
export const isScope = (value: unknown): value is Scope => SCOPES.some((s) => s.id === value)
