import { PLATFORMS, isPlatform } from './platforms.ts'
import type { LinkKind, Placement } from './campaigns.ts'
import { cut } from './text.ts'

/**
 * The rules for tracking links, used by the builder while somebody types and by the server before it saves.
 * Section 1 to 3 of docs/CONTRACTS.md are the agreement with the websites.
 */

/** No letters that look alike in print: i, l, o, 0 and 1 are missing. */
export const LINK_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
export const isLinkCode = (value: unknown): value is string => typeof value === 'string' && value.length === 6 && [...value].every((c) => LINK_LETTERS.includes(c))

/* ---- The address that people copy ---- */

/** Fields that describe one click. They never belong to a destination, because each link brings its own. */
const CLICK_FIELD = /^(utm_\w+|mk|fbclid|gclid|gbraid|wbraid|dclid|ttclid|msclkid|igsh|igshid|srsltid|_gl|mc_cid|mc_eid)$/i

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '))
  } catch {
    return text
  }
}

/** Adds fields to an address. What was already in its query stays exactly as it was, and an anchor stays at the end. */
export function withFields(address: string, fields: Record<string, string>): string {
  const hash = address.indexOf('#')
  const anchor = hash < 0 ? '' : address.slice(hash)
  const base = hash < 0 ? address : address.slice(0, hash)
  const mark = base.indexOf('?')
  const path = mark < 0 ? base : base.slice(0, mark)
  const kept = mark < 0 ? [] : base.slice(mark + 1).split('&').filter((part) => part && !CLICK_FIELD.test(decode(part.split('=')[0])))
  const ours = Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
  const query = [...kept, ...ours].join('&')
  return path + (query ? '?' + query : '') + anchor
}
export const withoutFields = (address: string) => withFields(address, {})

/* ---- UTM fields ---- */

/** Small letters, digits, dots and dashes, so that 'Promo Lebaran!' and 'promo lebaran' are one name in every other tool. */
export function cleanUtm(text: string, max = 60): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, '-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-*([._])-*/g, '$1')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, max)
    .replace(/[-._]+$/, '')
}

export type Utm = { source: string; medium: string; campaign: string; content: string; term: string }

/**
 * source: the network, or the way it is shared. medium: the kind of placement. campaign: the campaign code, always.
 * content: the creative, or the account when there is none.
 */
export function utmFor(input: { placement: Placement; platform: string; campaignCode: string; creative?: string; account?: string; label?: string }): Utm {
  const content = [input.creative, input.account, input.placement === 'creator' || input.placement === 'other' ? input.label : ''].find((v) => v && cleanUtm(v))
  return {
    source: cleanUtm(input.platform) || input.placement,
    medium: input.placement,
    campaign: input.campaignCode,
    content: content ? cleanUtm(content, 40) : '',
    term: '',
  }
}

/* ---- Where a link leads ---- */

export type Checked = { ok: true; url: string } | { ok: false; message: string; vars?: Record<string, string | number> }
const no = (message: string, vars?: Record<string, string | number>): Checked => ({ ok: false, message, vars })
const LONGEST = 1500

export type Marketplace = { id: 'shopee' | 'tokopedia' | 'tiktok'; name: string; hosts: string[] }
export const MARKETPLACES: Marketplace[] = [
  { id: 'shopee', name: 'Shopee', hosts: ['shopee.co.id', 'shp.ee', 'shope.ee'] },
  { id: 'tokopedia', name: 'Tokopedia', hosts: ['tokopedia.com', 'tokopedia.link'] },
  { id: 'tiktok', name: 'TikTok Shop', hosts: ['shop.tiktok.com', 'vt.tiktok.com', 'www.tiktok.com', 'tiktok.com'] },
]
const inside = (host: string, base: string) => host === base || host.endsWith('.' + base)
export const marketplaceOf = (address: string): Marketplace | null => {
  const host = hostOf(address)
  return MARKETPLACES.find((m) => m.hosts.some((base) => (m.id === 'tiktok' ? host === base : inside(host, base)))) ?? null
}
export const hostOf = (address: string): string => {
  try {
    return new URL(address).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Reads what somebody pasted. Refuses everything that only looks like an address. */
function readAddress(text: string, base?: string): URL | Checked {
  const raw = text.trim()
  if (!raw) return no('Paste the link first.')
  if (raw.length > LONGEST) return no('This link is too long.')
  if (/[\s\u0000-\u001f\u007f"'<>\\^`{|}]/.test(raw)) return no('This link does not look right. Copy it again from the address bar.')
  if (raw.startsWith('//')) return no('This link does not look right. Copy it again from the address bar.')
  let full = raw
  if (raw.startsWith('/') && base) full = base + raw
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(raw) || /^[\w.-]+\.[a-z]{2,}:\d+/i.test(raw)) full = 'https://' + raw
  let url: URL
  try {
    url = new URL(full)
  } catch {
    return no('This link does not look right. Copy it again from the address bar.')
  }
  if (url.username || url.password || !url.hostname || url.hostname.endsWith('.')) return no('This link does not look right. Copy it again from the address bar.')
  if (!/^https?:$/.test(url.protocol)) return no('This link does not look right. Start it with https://')
  return url
}

/** A shop or website address can hold another address that it sends people on to. Every one of them must be allowed as well. */
function sendsAway(url: URL, allowed: (host: string) => boolean): boolean {
  const parts = [...[...url.searchParams.values()], url.hash.slice(1), decode(url.pathname)]
  for (const part of parts) {
    let text = part
    for (let i = 0; i < 3; i++) {
      for (const match of text.matchAll(/(?:^|[^a-z0-9])(?:https?:)?[\\/]{2,}([^\\/?#&\s]+)/gi)) {
        const host = (match[1].split('@').at(-1) ?? '').split(':')[0].toLowerCase()
        if (host.includes('.') && !allowed(host)) return true
      }
      const next = decode(text)
      if (next === text) break
      text = next
    }
  }
  return false
}

/** A page of the brand's own website. `site` is its address, `hosts` are the names it answers to. */
export function ownAddress(text: string, site: string, hosts: string[]): Checked {
  const home = new URL(site)
  const url = readAddress(text, home.origin)
  if (!(url instanceof URL)) return url
  const host = url.hostname.toLowerCase()
  const known = host === home.hostname || hosts.includes(host)
  if (!known) {
    if (marketplaceOf(url.href)) return no('This link leads to {place}. Choose “Marketplace” for it.', { place: marketplaceOf(url.href)!.name })
    if (isWhatsApp(host)) return no('This link leads to WhatsApp. Choose “WhatsApp” for it.')
    return no('This link leads to {host}. Only pages of {site} can be tracked here.', { host, site: home.hostname })
  }
  if (host === home.hostname ? url.port !== home.port : !!url.port) return no('This link does not look right. Copy it again from the address bar.')
  // www and http lead to the same website, so every link uses its one main address.
  const out = home.origin + url.pathname + url.search + url.hash
  if (/^\/(go|api|admin)(\/|$)/i.test(decode(url.pathname))) return no('This page is not meant for visitors. Choose another one.')
  if (sendsAway(url, (other) => other === home.hostname || hosts.includes(other))) return no('This link sends people on to another website, so it cannot be used.')
  return { ok: true, url: withoutFields(out) }
}

/** A product or shop on Shopee, Tokopedia or TikTok Shop, and nothing else. */
export function shopAddress(text: string): Checked {
  const url = readAddress(text)
  if (!(url instanceof URL)) return url
  const host = url.hostname.toLowerCase()
  const place = marketplaceOf(url.href)
  if (!place || url.port) return no('Use a link to a product or shop on Shopee, Tokopedia or TikTok Shop.')
  if (/^(seller|affiliate|partner|ads|banhang|mitra)[.-]/.test(host)) return no('This is a page for sellers. Open the product as a customer and copy that link.')
  if (place.id === 'tiktok' && /(^|\.)tiktok\.com$/.test(host) && !/^(shop|vt)\./.test(host) && !/^\/(view\/product|shop)\//.test(url.pathname)) return no('Use a link to a product or shop on Shopee, Tokopedia or TikTok Shop.')
  if (sendsAway(url, (other) => !!marketplaceOf('https://' + other))) return no('This link sends people on to another website, so it cannot be used.')
  url.protocol = 'https:'
  return { ok: true, url: url.href }
}

const isWhatsApp = (host: string) => ['wa.me', 'api.whatsapp.com', 'web.whatsapp.com', 'whatsapp.com', 'www.whatsapp.com'].includes(host)

/** '0812-3456-7890', '+62 812…' and '62812…' are the same number. Returns digits with the country, or an empty text. */
export function cleanPhone(text: string): string {
  let digits = text.replace(/[\s().\-\u2010-\u2015]/g, '').replace(/^\+/, '').replace(/^00/, '')
  if (!/^\d+$/.test(digits)) return ''
  if (digits.startsWith('0')) digits = '62' + digits.slice(1)
  else if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 12) digits = '62' + digits
  if (digits.startsWith('620')) digits = '62' + digits.slice(3)
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : ''
}
export const MESSAGE_MAX = 600
export function whatsAppAddress(phone: string, message = ''): Checked {
  const number = cleanPhone(phone)
  if (!number) return no('Write the WhatsApp number with its country, for example 0812 3456 7890.')
  const words = message.normalize('NFC').replace(/\r\n?/g, '\n').trim()
  if ([...words].length > MESSAGE_MAX) return no('The message can have {max} characters at most.', { max: MESSAGE_MAX })
  return { ok: true, url: `https://wa.me/${number}${words ? '?text=' + encodeURIComponent(words) : ''}` }
}
/** The other way round, for editing: also reads links that somebody pasted. */
export function readWhatsApp(address: string): { phone: string; message: string } | null {
  try {
    const url = new URL(address.trim())
    if (!isWhatsApp(url.hostname.toLowerCase())) return null
    return { phone: cleanPhone(url.pathname.replace(/\D/g, '') || url.searchParams.get('phone') || ''), message: url.searchParams.get('text') ?? '' }
  } catch {
    return null
  }
}

export const kindOf = (address: string): LinkKind => (!address ? 'url' : isWhatsApp(hostOf(address)) ? 'whatsapp' : marketplaceOf(address) ? 'marketplace' : 'url')

/** Short words for a destination: 'zerofoods.id/p/kopi', 'Shopee', '+62 812 3456 7890'. */
export function placeName(address: string): string {
  const wa = readWhatsApp(address)
  if (wa) return wa.phone.startsWith('62') ? '+62 ' + wa.phone.slice(2).replace(/^(\d{3})(\d{4})(\d+)$/, '$1 $2 $3') : '+' + wa.phone
  const shop = marketplaceOf(address)
  if (shop) return shop.name
  return address.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
}

/** 'Instagram bio', 'WhatsApp', 'Creator'. The words are translation keys. */
export const PLACEMENT_WORDS: Record<Placement, string> = {
  bio: 'Bio',
  post: 'Post',
  story: 'Story',
  live: 'Live',
  ad: 'Ad',
  creator: 'Creator',
  whatsapp: 'WhatsApp',
  email: 'Email',
  print: 'Print',
  other: 'Somewhere else',
}
/** The name that a link gets when nobody writes one: 'Instagram story: Es kopi'. */
export function defaultLabel(input: { placement: Placement; platform: string; creative?: string }): string {
  const network = isPlatform(input.platform) ? PLATFORMS[input.platform].name : ''
  const word = PLACEMENT_WORDS[input.placement]
  const name = !network ? word : input.placement === 'other' ? network : `${network} ${word.toLowerCase()}`
  return cut(name + (input.creative ? `: ${input.creative}` : ''), 80)
}
