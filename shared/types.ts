/** Shapes that travel between the server and the page. */

/** Who did something. For an agent, `userName` is the person whose connection it used. */
export type Stamp = { type: 'user' | 'agent' | 'system'; id: string; name: string; userId?: string; userName?: string }

export type Asset = {
  id: string
  kind: 'image' | 'video' | 'document'
  mime: string
  bytes: number
  width: number | null
  height: number | null
  durationMs: number | null
  codec: string | null
  audio: boolean | null
  title: string
  alt: string
  tags: string[]
  thumb: boolean
  poster: boolean
  by: Stamp
  createdAt: number
  archived: boolean
  uses: number
  /** Where it is used. Only in lists. */
  platforms?: import('./platforms.ts').Platform[]
  /** Only as the answer to an upload: this very file was in the library before, so nothing new was added. */
  already?: boolean
}

export type Account = {
  id: string
  platform: import('./platforms.ts').Platform
  platformName: string
  handle: string
  name: string
  url: string
  /** Approved posts go out by themselves. Off unless a brand manager switched it on. */
  auto: boolean
  /** Usual posting times, such as 19:00. */
  slots: string[]
  connection: { id: string; provider: string; label: string; state: string; trouble: string } | null
  /** The channel at the provider is chosen, so posts can really be sent. */
  linked: boolean
  channel: Record<string, unknown>
  archived: boolean
}

/** Something that needs a person. Every part of the app can report these, and the overview puts them in order. */
export type Attention = {
  /** Stable, so the same thing never shows twice. */
  key: string
  level: 'red' | 'amber' | 'info'
  /** An English sentence that is also the translation key. {when} stands for `at` and {day} for `day`, written for whoever reads it. */
  title: string
  vars?: Record<string, string | number>
  day?: string
  note?: string
  /** Where to fix it, inside the brand: '/calendar?status=failed'. */
  to: string
  /** What the button says: 'Open', 'Review'. */
  action?: string
  at?: number
  /** Only for people with this permission. */
  need?: import('./access.ts').Need
}

/** What a page may show to somebody who opened an invitation or a link for a new password, before they are signed in. */
export type Invitation = {
  kind: 'join' | 'reset'
  login: string
  name: string
  brands: { id: import('./brands.ts').BrandId; role: import('./access.ts').Role }[]
}
