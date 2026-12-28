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
