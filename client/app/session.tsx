import { createContext, useContext } from 'react'
import { BRANDS, type Brand, type BrandId } from '../../shared/brands.ts'
import { allows, type Need, type Role } from '../../shared/access.ts'

export type Me = {
  id: string
  name: string
  login: string
  lang: string
  owner: boolean
  brands: { id: BrandId; name: string; role: Role; profit: boolean }[]
}
export type Session = { me: Me; mode: 'live' | 'local' | 'demo' | 'test'; build: string; /** The accounts page in Executive, when people sign in with their account from there. */ accounts: string | null }

export const SessionContext = createContext<Session | null>(null)
export const BrandContext = createContext<BrandId | null>(null)

export const useSession = () => {
  const session = useContext(SessionContext)
  if (!session) throw new Error('No session')
  return session
}
export const useMe = () => useSession().me

/** The brand of this page. Every address, request and file belongs to exactly one brand. */
export const useBrandId = (): BrandId => {
  const id = useContext(BrandContext)
  if (!id) throw new Error('No brand')
  return id
}
export const useBrand = (): Brand => BRANDS[useBrandId()]

/** May this person do it in this brand? The server decides again; this only hides what would be refused. */
export function useCan() {
  const me = useMe()
  const brand = useContext(BrandContext)
  const member = me.brands.find((b) => b.id === brand)
  return (need: Need) => allows(member && { role: member.role, profit: member.profit }, need)
}
/** Puts the brand in front of an address: go('/calendar') gives '/zero/calendar'. */
export const useGo = () => {
  const brand = useBrandId()
  return (path: string) => `/${brand}${path}`
}
/** Puts the brand in front of an API address: at('/posts') gives '/api/b/zero/posts'. */
export const useAt = () => {
  const brand = useBrandId()
  return (path: string) => `/api/b/${brand}${path}`
}
