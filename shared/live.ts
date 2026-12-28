import { PLATFORMS, type Platform } from './platforms.ts'
import type { MetricKey } from './metrics.ts'
import type { Stamp } from './types.ts'

/**
 * planned   – only in our own plan
 * created   – exists at the platform, no picture arrives
 * ready     – the platform says that it receives the picture of the encoder
 * live      – the platform says that it is on air. Nothing else ever leads here
 * ended     – the platform, or a person for a phone app, says that it is over
 */
export type LiveState = 'planned' | 'created' | 'ready' | 'live' | 'ended' | 'cancelled' | 'failed'
export type LivePlatform = 'youtube' | 'facebook' | 'tiktok' | 'instagram' | 'shopee'
export const LIVE_PLATFORMS: LivePlatform[] = ['youtube', 'facebook', 'tiktok', 'instagram', 'shopee']
export const isLivePlatform = (value: unknown): value is LivePlatform => LIVE_PLATFORMS.includes(value as LivePlatform)
export type LivePrivacy = 'public' | 'unlisted' | 'private'

/**
 * yes    – works from this dashboard
 * hand   – a person does it in the app of the platform
 * no     – the platform does not offer it to anybody
 * access – the platform offers it, but only after it gave us access. Switched off here
 */
export type Ability = 'yes' | 'hand' | 'no' | 'access'
export const ABILITIES = ['create', 'schedule', 'address', 'start', 'health', 'viewers', 'end', 'results', 'products'] as const
export type AbilityKey = (typeof ABILITIES)[number]
export const ABILITY_LABEL: Record<AbilityKey, string> = {
  create: 'Create the live',
  schedule: 'Announce it ahead of time',
  address: 'Address and key for OBS',
  start: 'Go live',
  health: 'Check the picture',
  viewers: 'See how many people watch',
  end: 'End the live',
  results: 'Read the results',
  products: 'Show products',
}

export type LiveRule = {
  platform: LivePlatform
  name: string
  /** api: this dashboard runs the live. app: a person runs it in the app, and this dashboard helps around it. */
  mode: 'api' | 'app'
  /** What sends the picture. */
  sends: string
  title: number
  description: number
  privacy: LivePrivacy[]
  /** The longest live in minutes, when the platform has a limit. */
  longest: number | null
  /** How many hours before the start it can be made at the platform at the earliest. */
  opensHours: number | null
  abilities: Record<AbilityKey, { can: Ability; note: string }>
  /** What the platform asks for before the first live. */
  needs: string[]
  /** Steps on the day, for a live that a person runs in an app. */
  steps: string[]
  /** The personal checklist that a new live starts with. */
  checks: string[]
  /** Results that the platform gives us. The others are typed in by a person. */
  gives: MetricKey[]
}

const COMMON = ['Products and stock are ready', 'The host has confirmed', 'The light is checked', 'The sound is checked', 'The internet is fast and stable']

export const LIVE_RULES: Record<LivePlatform, LiveRule> = {
  youtube: {
    platform: 'youtube',
    name: 'YouTube',
    mode: 'api',
    sends: 'OBS or another encoder',
    title: 100,
    description: 5000,
    privacy: ['public', 'unlisted', 'private'],
    longest: null,
    opensHours: null,
    abilities: {
      create: { can: 'yes', note: 'From here, as soon as the channel is connected.' },
      schedule: { can: 'yes', note: 'YouTube shows a page with the time, and people can set a reminder.' },
      address: { can: 'yes', note: 'YouTube makes a new key for each live.' },
      start: { can: 'yes', note: 'With a button here, after YouTube receives the picture.' },
      health: { can: 'yes', note: 'YouTube says whether picture and sound are good.' },
      viewers: { can: 'yes', note: 'During the live, every half minute.' },
      end: { can: 'yes', note: 'With a button here. An ended live cannot start again.' },
      results: { can: 'yes', note: 'Views, likes and comments right after the live, and YouTube’s own peak about three days later.' },
      products: { can: 'hand', note: 'Add products in YouTube Studio. There is no way to do it from another app.' },
    },
    needs: [
      'The channel is verified, and live streaming is switched on in YouTube Studio. The first time this can take 24 hours.',
      'The channel had no live restriction in the last 90 days.',
      'A computer with OBS or another encoder. For a live with the YouTube phone app the channel needs 50 subscribers.',
    ],
    steps: [],
    checks: COMMON,
    gives: ['views', 'likes', 'comments', 'live_peak', 'live_minutes'],
  },
  facebook: {
    platform: 'facebook',
    name: 'Facebook',
    mode: 'api',
    sends: 'OBS or another encoder',
    title: 100,
    description: 5000,
    privacy: ['public'],
    longest: 480,
    opensHours: 24,
    abilities: {
      create: { can: 'yes', note: 'On the day itself, at most 24 hours before the start. First as a hidden preview.' },
      schedule: { can: 'no', note: 'Facebook has switched off planned lives for other apps. Announce it with a normal post.' },
      address: { can: 'yes', note: 'The address works for 24 hours.' },
      start: { can: 'yes', note: 'With a button here, after Facebook receives the picture.' },
      health: { can: 'yes', note: 'Facebook says whether picture and sound arrive.' },
      viewers: { can: 'yes', note: 'During the live, every half minute.' },
      end: { can: 'yes', note: 'With a button here. Facebook also ends it when no picture arrives for some minutes.' },
      results: { can: 'yes', note: 'Views during the live. Facebook deletes the recording after 30 days, so download it before.' },
      products: { can: 'no', note: 'Put the link in the description instead.' },
    },
    needs: ['The Page is at least 60 days old and has 100 followers or more.', 'Meta has approved our app for live video. Until then only people with a role in the app see the live.', 'A computer with OBS or another encoder.'],
    steps: [],
    checks: COMMON,
    gives: ['views', 'live_peak', 'live_minutes'],
  },
  tiktok: {
    platform: 'tiktok',
    name: 'TikTok',
    mode: 'app',
    sends: 'The TikTok app or TikTok LIVE Studio',
    title: 100,
    description: 2000,
    privacy: ['public'],
    longest: null,
    opensHours: null,
    abilities: {
      create: { can: 'hand', note: 'Only in the TikTok app or in LIVE Studio.' },
      schedule: { can: 'hand', note: 'Make a LIVE Event in the TikTok app, so that people can sign up.' },
      address: { can: 'hand', note: 'In the TikTok app choose “Cast on PC” and copy the address into OBS. It works for one live only.' },
      start: { can: 'hand', note: 'TikTok has no way to start a live from another app.' },
      health: { can: 'no', note: 'Look at the picture in the TikTok app.' },
      viewers: { can: 'no', note: 'TikTok shows them in its own app only.' },
      end: { can: 'hand', note: 'In the TikTok app.' },
      results: { can: 'access', note: 'TikTok Shop has a report for each live. It needs access to the TikTok Shop Partner Center for our shop. Until then a person types in the numbers.' },
      products: { can: 'hand', note: 'Fill the LIVE bag in the TikTok app or in LIVE Manager.' },
    },
    needs: ['The person who goes live is 18 or older.', 'The account usually needs 1,000 followers.'],
    steps: ['Open TikTok and tap the plus, then LIVE.', 'Choose the cover and copy the title from here.', 'Add the products to the LIVE bag.', 'Go live in TikTok. Then press “We have started” here, so that the clock and the rundown run along.'],
    checks: [...COMMON, 'The LIVE bag in TikTok is filled'],
    gives: [],
  },
  instagram: {
    platform: 'instagram',
    name: 'Instagram',
    mode: 'app',
    sends: 'The Instagram app',
    title: 100,
    description: 2000,
    privacy: ['public'],
    longest: 60,
    opensHours: null,
    abilities: {
      create: { can: 'access', note: 'Instagram opened this to other apps in November 2026. It needs access from Meta, so it is switched off here.' },
      schedule: { can: 'hand', note: 'Plan it in the Instagram app, from 1 hour to 90 days ahead.' },
      address: { can: 'hand', note: 'On instagram.com choose Create, then Live video, and copy the address into OBS.' },
      start: { can: 'hand', note: 'A person presses “Go live” in Instagram.' },
      health: { can: 'access', note: 'Look at the picture in Instagram.' },
      viewers: { can: 'access', note: 'Instagram shows them in its own app.' },
      end: { can: 'hand', note: 'In Instagram.' },
      results: { can: 'hand', note: 'Type in the numbers that Instagram shows after the live.' },
      products: { can: 'hand', note: 'Talk about them, and put the link in the bio.' },
    },
    needs: ['The account is public.', 'Accounts with fewer than 1,000 followers often cannot go live.', 'A live can last 1 hour at most.'],
    steps: ['Open Instagram, tap the plus and choose Live.', 'Copy the title from here.', 'Go live in Instagram. Then press “We have started” here, so that the clock and the rundown run along.'],
    checks: COMMON,
    gives: [],
  },
  shopee: {
    platform: 'shopee',
    name: 'Shopee',
    mode: 'app',
    sends: 'The Shopee app',
    title: 100,
    description: 200,
    privacy: ['public'],
    longest: null,
    opensHours: null,
    abilities: {
      create: { can: 'access', note: 'Possible with access to “Livestream Management” from Shopee Open Platform. Switched off here.' },
      schedule: { can: 'no', note: 'Shopee has no way to announce a live from another app. Tell people with a normal post.' },
      address: { can: 'hand', note: 'Shopee must first allow OBS for the shop. Ask for it in the Shopee app at the latest on Wednesday evening.' },
      start: { can: 'hand', note: 'In the Shopee app.' },
      health: { can: 'no', note: 'Look at the picture in the Shopee app.' },
      viewers: { can: 'access', note: 'Shopee shows them in its own app.' },
      end: { can: 'hand', note: 'In the Shopee app. A live that started there can only end there.' },
      results: { can: 'access', note: 'Shopee gives numbers only while the live runs, and only with access. Write them down before you end it.' },
      products: { can: 'hand', note: 'Add them to the live in the Shopee app.' },
    },
    needs: ['The shop has no open violation.', 'The host is on camera. Showing a recording as a live is a serious violation at Shopee.'],
    steps: ['Open the Shopee app, then Live, and make a new stream.', 'Choose the cover and copy the title from here.', 'Add the products and the vouchers.', 'Go live in Shopee. Then press “We have started” here, so that the clock and the rundown run along.', 'Before you end it, write down viewers, orders and sales.'],
    checks: [...COMMON, 'Products and vouchers are in the Shopee live'],
    gives: [],
  },
}
export const liveRule = (platform: Platform | string): LiveRule | null => (isLivePlatform(platform) ? LIVE_RULES[platform] : null)

/** What to type into OBS. Both networks accept these. The second one is for a slow connection. */
export type Preset = { label: string; size: string; fps: number; video: number; audio: number; upload: number }
export const PRESETS: Preset[] = [
  { label: 'Good internet', size: '1920 × 1080', fps: 30, video: 6000, audio: 128, upload: 12 },
  { label: 'Slow internet', size: '1280 × 720', fps: 30, video: 3000, audio: 128, upload: 6 },
]
/** Seconds between two full pictures. Both networks ask for exactly this. */
export const KEYFRAME = 2

export type RundownItem = { at: number; what: string; sku: string }
export type CheckItem = { id: string; text: string; done: { by: Stamp; at: number } | null }

/** The results that a live can have, in the order in which they show. */
export const RESULT_KEYS = ['live_viewers', 'views', 'live_peak', 'live_minutes', 'comments', 'likes', 'est_orders', 'est_sales'] as const satisfies readonly MetricKey[]
export type ResultKey = (typeof RESULT_KEYS)[number]
/**
 * How a number came about when nobody typed it and no platform reported it as a result.
 * 'seen': the highest one among the moments when we asked, so the real one can be higher. 'clock': the time between two buttons.
 */
export type HowKnown = 'seen' | 'clock'
export type LiveResult = {
  value: number
  source: string
  at: number
  /** Who typed it. */
  by?: Stamp
  how?: HowKnown
  /** What the platform said, while the number of a person stands in its place. It comes back when the person clears that number. */
  said?: Omit<LiveResult, 'said' | 'by'>
}
export type LiveResults = Partial<Record<ResultKey, LiveResult>>

/** The length alone is no result: the clock writes that down by itself. */
export const hasResults = (results: LiveResults) => Object.keys(results).some((key) => key !== 'live_minutes')

/** One check that the dashboard makes by itself. ok null: nobody can know yet. */
export type AutoCheck = {
  key: 'connected' | 'allowed' | 'title' | 'cover' | 'time' | 'created' | 'signal'
  label: string
  ok: boolean | null
  /** A live can go on without it. */
  soft?: boolean
  note: string
  vars?: Record<string, string | number>
}

export type Health = {
  level: 'good' | 'ok' | 'bad' | 'none'
  /** Sentences that are translation keys. */
  issues: { text: string; vars?: Record<string, string | number> }[]
  width: number | null
  height: number | null
  fps: number | null
}

/** What people see at the platform before the live begins. */
export type Shown = { title: string; description: string; startsAt: number; privacy: LivePrivacy }

export type LiveCard = {
  id: string
  title: string
  platform: LivePlatform
  platformName: string
  mode: 'api' | 'app'
  accountId: string
  handle: string
  startsAt: number
  minutes: number
  state: LiveState
  /** We asked the platform for something and wait until it confirms. */
  asked: '' | 'create' | 'start' | 'end'
  /** A code from server/modules/live/words.ts, or nothing. */
  trouble: string
  cover: { assetId: string; kind: 'image' | 'video' | 'document'; thumb: boolean } | null
  host: string
  campaign: { id: string; code: string; name: string } | null
  privacy: LivePrivacy
  startedAt: number | null
  endedAt: number | null
  /** 'person' when somebody pressed “We have started” for an app that tells us nothing. */
  clock: 'platform' | 'person' | null
  watchUrl: string
  viewers: number | null
  /** Done and all, automatic checks and personal ones together. */
  ready: { done: number; all: number }
  results: LiveResults
  updatedAt: number
  version: number
}

export type LiveEvent = { id: number; kind: string; by: Stamp; note: string; data: Record<string, unknown> | null; at: number }

export type LiveFull = LiveCard & {
  description: string
  linkId: string | null
  /** The address for the description or the pinned comment, with our tracking. */
  link: { url: string; label: string } | null
  rundown: RundownItem[]
  /** Where the team is in the rundown, when somebody moved it on by hand. */
  step: { n: number; at: number; by: Stamp } | null
  checks: CheckItem[]
  auto: AutoCheck[]
  /** What went wrong, as a sentence that is a translation key. */
  problem: { text: string; vars: Record<string, string | number>; fix: '' | 'connect' | 'look' | 'create' | 'studio' } | null
  /** The page of this live in YouTube Studio or in Facebook's Live Producer. */
  studioUrl: string
  /** What the platform shows and this plan says otherwise, until the live is on air. Somebody changed it there. */
  differs: Partial<Shown> | null
  /** Who may cancel it: an approver, as soon as the platform has it or may have it. */
  cancel: 'create' | 'approve'
  encoder: {
    /** The key is made. It only shows on request. */
    made: boolean
    server: string
    until: number | null
  } | null
  health: Health | null
  /** Did the platform say that a picture arrives? null: not known. */
  signal: boolean | null
  peak: number | null
  samples: [at: number, viewers: number][]
  /** When the platform last answered us. */
  checkedAt: number | null
  connection: { id: string; name: string; state: string } | null
  notes: string
  createdBy: Stamp
  createdAt: number
  events: LiveEvent[]
}

/** This long after the planned end somebody has to say what happened. */
export const GRACE = 30 * 60_000
/** The word that people see. `prepared`, `overtime` and `over` come from the clock, everything else from the state. */
export type LivePhase = 'planned' | 'prepared' | 'created' | 'ready' | 'starting' | 'live' | 'ending' | 'running' | 'overtime' | 'over' | 'ended' | 'cancelled' | 'failed'
export function phaseOf(live: Pick<LiveCard, 'state' | 'asked' | 'clock' | 'startsAt' | 'startedAt' | 'minutes' | 'endedAt'>, now: number): LivePhase {
  const length = live.minutes * 60_000 + GRACE
  if (live.state === 'live') return live.asked === 'end' ? 'ending' : 'live'
  // The app of a platform tells us nothing, so a live that nobody ended here would run for ever.
  if (live.state === 'planned' && live.clock === 'person' && !live.endedAt) return now > (live.startedAt ?? now) + length ? 'overtime' : 'running'
  if ((live.state === 'created' || live.state === 'ready') && live.asked === 'start') return 'starting'
  // While the picture arrives, a live can still begin, however late it is.
  if (['planned', 'created', 'failed'].includes(live.state) && now > live.startsAt + length) return 'over'
  // Days before the live nobody waits for a picture yet.
  if (live.state === 'created' && live.startsAt - now > SIGNAL_FROM) return 'prepared'
  return live.state
}
/** From this long before the start a missing picture is worth a word. */
export const SIGNAL_FROM = 2 * 3_600_000
export const PHASE_LABEL: Record<LivePhase, string> = {
  planned: 'Planned',
  prepared: 'Prepared',
  created: 'Waiting for the picture',
  ready: 'Picture arrives',
  starting: 'Going live',
  live: 'Live now',
  ending: 'Ending',
  running: 'Running',
  overtime: 'Still running?',
  over: 'Time has passed',
  ended: 'Ended',
  cancelled: 'Cancelled',
  failed: 'Failed',
}

/** On air, or said to be. */
export const isRunning = (phase: LivePhase) => ['live', 'ending', 'running', 'overtime'].includes(phase)

/** The one thing to do next. The page turns it into its main button. */
export type NextStep = { key: 'connect' | 'make' | 'early' | 'checks' | 'encoder' | 'start' | 'wait' | 'end' | 'begin' | 'finish' | 'stopped' | 'late' | 'results' | 'again' | 'none'; text: string; vars: Record<string, string | number> }
export type Rights = { create: boolean; approve: boolean; manage: boolean }
const ALL_RIGHTS: Rights = { create: true, approve: true, manage: true }

/** One sentence and one button. Whoever may not press the button reads who does. */
export function nextStep(live: LiveFull, now: number, may: Rights = ALL_RIGHTS): NextStep {
  const step = (key: NextStep['key'], text: string, vars: NextStep['vars'] = {}): NextStep => ({ key, text, vars: { platform: live.platformName, ...vars } })
  const phase = phaseOf(live, now)
  const rule = LIVE_RULES[live.platform]
  const open = live.ready.all - live.ready.done
  const near = live.startsAt - now < 60 * 60_000
  switch (phase) {
    case 'cancelled':
      return step('none', 'This live was cancelled.')
    case 'failed':
      return step('again', may.approve ? 'This live cannot go on. Make it again, or cancel it.' : 'This live cannot go on. A reviewer or manager makes it again, or cancels it.')
    case 'ended':
      if (live.connection?.state === 'ok' && rule.gives.some((key) => !(key in live.results)) && now - (live.endedAt ?? 0) < 60 * 60_000) return step('none', 'The live is over. {platform} sends its numbers in a few minutes.')
      return hasResults(live.results) ? step('none', 'The live is over, and the results are in.') : step('results', may.create ? 'Write down the results while they are fresh.' : 'The live is over. Its results are still missing.')
    case 'live':
      return step('end', 'You are live on {platform}.')
    case 'ending':
      return step('wait', '{platform} is ending the live.')
    case 'starting':
      return step('wait', '{platform} is putting the live on air.')
    case 'running':
      return step('finish', may.create ? 'The live is running in {platform}. Press the button when it is over.' : 'The live is running in {platform}.')
    case 'overtime':
      return step('stopped', may.create ? 'The planned time is over. Is the live still running in {platform}? If not, say when it ended.' : 'The planned time is over. Nobody has said yet when the live ended.')
    case 'over':
      return step('late', may.create ? 'The time has passed. Did the live take place?' : 'The time has passed. Nobody wrote down yet whether the live took place.')
    case 'ready':
      return step('start', may.approve ? 'The picture arrives. Go live when everybody is ready.' : 'The picture arrives. A reviewer or manager goes live.')
    case 'prepared':
    case 'created':
      if (near) return step('encoder', 'Start the stream in OBS. Nobody sees it until you go live.')
      return open > 0 && !(open === 1 && live.auto.some((c) => c.key === 'signal' && !c.ok)) ? step('checks', 'Finish the checklist. Start OBS half an hour before the live.') : step('checks', 'Everything is prepared. Start OBS half an hour before the live.')
    case 'planned':
      if (rule.mode === 'app') return near ? step('begin', may.create ? 'Go live in the {platform} app. Then press the button, so that the clock runs along.' : 'This live starts in the {platform} app.') : step('checks', open ? 'Finish the checklist before the live starts.' : 'Everything is prepared. On the day, go live in the {platform} app.')
      if (live.asked === 'create') return step('wait', 'We are asking {platform} whether it has this live.')
      if (!live.connection || live.connection.state === 'trouble') return step('connect', may.manage ? 'Connect {platform} first. Then the live can be made from here.' : 'A manager connects {platform} first. Then the live can be made from here.')
      if (rule.opensHours !== null && live.startsAt - now > rule.opensHours * 3_600_000) return step('early', '{platform} makes a live on the day itself. Finish the checklist until then.')
      if (!may.approve) return step('make', 'A reviewer or manager makes this live at {platform}. Finish the checklist until then.')
      return step('make', rule.abilities.schedule.can === 'yes' ? 'Make the live at {platform}. People can then see it and set a reminder.' : 'Make the live at {platform}. It stays hidden until you go live.')
  }
}

/** The rundown item that belongs to this minute. -1 before the first one. */
export function itemAt(rundown: RundownItem[], minute: number): number {
  let found = -1
  rundown.forEach((item, i) => {
    if (item.at <= minute) found = i
  })
  return found
}

export type LiveConnection = {
  id: string
  provider: 'youtube' | 'facebook'
  /** The account of this brand that it belongs to. */
  accountId: string | null
  handle: string
  /** The name of the channel or Page at the platform. */
  name: string
  url: string
  state: 'new' | 'ok' | 'trouble'
  /** What is wrong. `fix` is 'connect' when connecting again helps; otherwise it has to be put right at the platform. */
  problem: { text: string; vars: Record<string, string | number>; fix: '' | 'connect' | 'look' | 'create' | 'studio' } | null
  /** Pages to choose from, while nobody chose one. */
  choices: { id: string; name: string; allowed: boolean }[]
  /** Lives that exist at the platform right now. While there are some, the connection has to stay. */
  open: number
  checkedAt: number | null
  by: string
  createdAt: number
}
export type LiveService = {
  provider: 'youtube' | 'facebook'
  /** Our own app at Google or Meta is entered in the settings of the server. */
  configured: boolean
  /** The address that Google or Meta must know. */
  redirect: string
  settings: string[]
  accounts: { id: string; handle: string }[]
  connections: LiveConnection[]
}

/** What other pages show of a live. */
export type StreamItem = { id: string; title: string; platform: LivePlatform; handle: string; startsAt: number; minutes: number; state: LiveState; cover: LiveCard['cover'] }

export const platformName = (platform: Platform) => PLATFORMS[platform].name
