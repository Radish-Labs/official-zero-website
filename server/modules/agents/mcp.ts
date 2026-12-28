import type { App } from '../../core/app.ts'
import { Reply } from '../../core/http.ts'
import { Problem } from '../../core/errors.ts'
import { digestOf } from '../../core/ids.ts'
import { limit } from '../../core/limits.ts'
import { can } from '../../core/actor.ts'
import { json } from '../../core/db.ts'
import { accept, LARGEST, LARGEST_BOTH, sizeOf as size, WithPictures, type Tool } from '../../core/tools.ts'
import { allows, SCOPES, type Scope } from '../../../shared/access.ts'
import { BRANDS, isBrand, type BrandId } from '../../../shared/brands.ts'
import { s, toJsonSchema, type Schema } from '../../../shared/schema.ts'
import { MINUTE } from '../../../shared/time.ts'
import { GUIDE, INSTRUCTIONS } from './guide.ts'
import { type Live } from './grants.ts'
import { resourceMetadataUrl } from './oauth.ts'

/**
 * The one address that Claude and ChatGPT talk to. One JSON message in, one JSON answer out: no sessions and no streams, so it does not
 * matter when the host stops and starts the program. It speaks both generations of the protocol: since 2026-07-28 every request
 * describes itself, and before that a connection starts with `initialize`.
 */
export const MODERN = ['2026-07-28']
export const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26']
const VERSIONS = [...MODERN, ...LEGACY]
const FIRST_MODERN = '2026-07-28'

const LONGEST = 45_000
const REPEAT = 5 * MINUTE
const PER_MINUTE = 120
const WRITES_PER_MINUTE = 40
/** Beyond this an app has lost its way. It gets a plain refusal, and the history does not fill up with it. */
const FLOOD = 400

type Id = string | number | null
type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: unknown }
type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const answer = (id: Id, result: Json) => ({ jsonrpc: '2.0', id, result })
const failure = (id: Id, code: number, message: string, data?: Json) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } })
const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Reply(body === null ? null : JSON.stringify(body), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }, status)

/* ---- Letting somebody in ---- */

export const challenge = (app: App, scopes: Scope[], problem?: { error: string; about: string }) =>
  'Bearer ' +
  [problem && `error="${problem.error}"`, problem && `error_description="${problem.about}"`, `scope="${scopes.join(' ')}"`, `resource_metadata="${resourceMetadataUrl(app)}"`].filter(Boolean).join(', ')

/** No key, an old one, or one that was taken back. A real 401 is what makes the apps show their sign-in again. */
export function unauthorized(app: App, had: boolean) {
  const scopes = SCOPES.filter((one) => one.id !== 'profit.read').map((one) => one.id)
  return reply(failure(null, -32001, had ? 'This connection has ended. Connect again.' : 'Connect first.'), 401, {
    'WWW-Authenticate': challenge(app, scopes, had ? { error: 'invalid_token', about: 'This connection has ended. Connect again.' } : undefined),
  })
}

/** Browsers send where a page comes from. Only the two apps and our own pages may call; programs send nothing. */
const ORIGINS = ['https://claude.ai', 'https://claude.com', 'https://chatgpt.com']
export function originAllowed(app: App, origin: string | undefined) {
  return !origin || ORIGINS.includes(origin) || origin === app.config.origin
}

/* ---- Messages ---- */

export async function handle(app: App, live: Live, headers: Record<string, string | string[] | undefined>, body: unknown): Promise<Reply> {
  const header = (name: string) => (typeof headers[name] === 'string' ? (headers[name] as string).trim() : undefined)
  const stated = header('mcp-protocol-version')
  if (Array.isArray(body)) {
    // Only the oldest generation may send several messages at once.
    if (stated && stated !== '2025-03-26') return reply(failure(null, -32600, 'Send one message at a time.'), 400)
    if (!body.length || body.length > 20) return reply(failure(null, -32600, 'Send between 1 and 20 messages.'), 400)
    const out: unknown[] = []
    for (const one of body) {
      const done = await legacy(app, live, '2025-03-26', one)
      if (done.body) out.push(done.body)
    }
    return out.length ? reply(out) : reply(null, 202)
  }
  if (!isObject(body) || body.jsonrpc !== '2.0') return reply(failure(null, -32600, 'Send one JSON-RPC 2.0 message.'), 400)
  const message = body as Message
  const meta = isObject(message.params) && isObject(message.params._meta) ? message.params._meta : {}
  const own = meta['io.modelcontextprotocol/protocolVersion']
  if (own !== undefined || (stated && /^\d{4}-\d{2}-\d{2}$/.test(stated) && stated >= FIRST_MODERN)) return modern(app, live, message, meta, own, header)
  if (stated && !LEGACY.includes(stated) && message.method !== 'initialize') {
    return reply(failure(idOf(message), -32000, `Unsupported protocol version. Supported: ${VERSIONS.join(', ')}`, { supported: VERSIONS, requested: stated }), 400)
  }
  const done = await legacy(app, live, stated ?? '2025-03-26', message)
  return done.body ? reply(done.body, done.status, done.headers) : reply(null, 202)
}

const idOf = (message: Message): Id => (typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null)
/** A notification, or an answer to something that we never ask. Neither gets a reply. */
const isNote = (message: Message) => message.id === undefined || (typeof message.method !== 'string' && (message.result !== undefined || message.error !== undefined))

type Done = { body: Json | null; status?: number; headers?: Record<string, string> }

/** Before 2026-07-28. */
async function legacy(app: App, live: Live, version: string, raw: unknown): Promise<Done> {
  if (!isObject(raw) || raw.jsonrpc !== '2.0') return { body: failure(null, -32600, 'Send JSON-RPC 2.0 messages.') }
  const message = raw as Message
  if (isNote(message)) return { body: null }
  const id = idOf(message)
  if (typeof message.method !== 'string') return { body: failure(id, -32600, 'This message names no method.'), status: 400 }
  const params = isObject(message.params) ? message.params : {}
  switch (message.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      return {
        body: answer(id, {
          protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0],
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: serverInfo(app),
          instructions: INSTRUCTIONS,
        }),
      }
    }
    case 'ping':
      return { body: answer(id, {}) }
    default:
      return common(app, live, id, message.method, params, version)
  }
}

/** From 2026-07-28 on. Every request says its version and repeats itself in the headers; both have to agree. */
async function modern(app: App, live: Live, message: Message, meta: Json, own: unknown, header: (name: string) => string | undefined): Promise<Reply> {
  if (isNote(message)) return reply(null, 202)
  const id = idOf(message)
  const params = isObject(message.params) ? message.params : {}
  const mismatch = (name: string, sent: string | undefined, wanted: string) =>
    reply(failure(id, -32020, sent === undefined ? `Header missing: ${name}` : `Header mismatch: ${name} header value '${sent.slice(0, 100)}' does not match body value '${wanted.slice(0, 100)}'`), 400)

  if (typeof own !== 'string') return reply(failure(id, -32602, 'params._meta needs io.modelcontextprotocol/protocolVersion'), 400)
  const stated = header('mcp-protocol-version')
  if (stated !== own) return mismatch('MCP-Protocol-Version', stated, own)
  if (!MODERN.includes(own)) return reply(failure(id, -32022, 'Unsupported protocol version', { supported: VERSIONS, requested: own }), 400)
  if (!isObject(meta['io.modelcontextprotocol/clientCapabilities'])) return reply(failure(id, -32602, 'params._meta needs io.modelcontextprotocol/clientCapabilities'), 400)
  if (typeof message.method !== 'string') return reply(failure(id, -32600, 'This message names no method.'), 400)
  const method = message.method
  const statedMethod = plainHeader(header('mcp-method'))
  if (statedMethod !== method) return mismatch('Mcp-Method', statedMethod, method)
  const named = method === 'tools/call' || method === 'prompts/get' ? params.name : method === 'resources/read' ? params.uri : undefined
  if (named !== undefined) {
    const statedName = plainHeader(header('mcp-name'))
    if (statedName !== named) return mismatch('Mcp-Name', statedName, String(named))
  }

  if (method === 'server/discover') {
    return reply(
      answer(id, {
        resultType: 'complete',
        supportedVersions: VERSIONS,
        capabilities: { tools: {}, resources: {} },
        instructions: INSTRUCTIONS,
        ttlMs: 3_600_000,
        cacheScope: 'private',
        _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo(app) },
      }),
    )
  }
  const done = await common(app, live, id, method, params, own)
  if (!done.body) return reply(null, 202)
  if (isObject(done.body.error) && done.body.error.code === -32601) return reply(done.body, 404)
  if (isObject(done.body.result)) {
    const lists = ['tools/list', 'resources/list', 'resources/templates/list', 'resources/read', 'prompts/list'].includes(method)
    done.body.result = { resultType: 'complete', ...done.body.result, ...(lists ? { ttlMs: 300_000, cacheScope: 'private' } : {}) }
  }
  return reply(done.body, done.status, done.headers)
}

/** A header can carry other letters as =?base64?…?= */
function plainHeader(value: string | undefined): string | undefined {
  const coded = value?.match(/^=\?base64\?([A-Za-z0-9+/=]*)\?=$/)
  return coded ? Buffer.from(coded[1], 'base64').toString('utf8') : value
}

const NAME = 'Zero Foods Marketing'
const serverInfo = (app: App) => ({ name: 'zero-foods-marketing', title: NAME, version: app.config.build })

const GUIDE_URI = 'zfm://guide'
const GUIDE_TITLE = 'How this dashboard works'
const GUIDE_ENTRY = { uri: GUIDE_URI, name: 'guide', title: GUIDE_TITLE, description: 'Roles, review steps, times, files and what an app can never do here.', mimeType: 'text/markdown' }

async function common(app: App, live: Live, id: Id, method: string, params: Json, version: string): Promise<Done> {
  switch (method) {
    case 'tools/list':
      return { body: answer(id, { tools: listTools(app, live) }) }
    case 'tools/call':
      return callTool(app, live, id, params, version)
    case 'resources/list':
      return { body: answer(id, { resources: [GUIDE_ENTRY] }) }
    case 'resources/templates/list':
      return { body: answer(id, { resourceTemplates: [] }) }
    case 'resources/read':
      if (params.uri !== GUIDE_URI) return { body: failure(id, version >= FIRST_MODERN ? -32602 : -32002, 'There is no such resource.', { uri: String(params.uri).slice(0, 200) }) }
      return { body: answer(id, { contents: [{ uri: GUIDE_URI, mimeType: 'text/markdown', text: GUIDE }] }) }
    case 'prompts/list':
      return { body: answer(id, { prompts: [] }) }
    default:
      return { body: failure(id, -32601, `This server has no method ${method.slice(0, 80)}.`) }
  }
}

/* ---- Tools ---- */

/** The brands in which this connection may use this tool right now. */
const brandsFor = (live: Live, tool: Tool): BrandId[] => (Object.keys(live.agent.memberships) as BrandId[]).filter((b) => can(live.agent, b, tool.need))
const FIRST = ['context_get', 'briefing_get']
const ordered = (tools: Tool[]) => [...tools.filter((t) => FIRST.includes(t.name)).sort((a, b) => FIRST.indexOf(a.name) - FIRST.indexOf(b.name)), ...tools.filter((t) => !FIRST.includes(t.name))]

/** Only what this connection can use. Nobody learns from this list that something else exists. */
export function listTools(app: App, live: Live): Json[] {
  return ordered(app.tools.list)
    .filter((tool) => (!tool.only || tool.only === live.grant.via) && live.agent.scopes.includes(tool.scope) && (tool.brand === 'none' || brandsFor(live, tool).length > 0))
    .map((tool) => describe(tool, brandsFor(live, tool)))
}

/** One tool in the words of the protocol. Every hint is written out, because a missing one counts as the worst case. */
export function describe(tool: Tool, brands: BrandId[]): Json {
  const securitySchemes = [{ type: 'oauth2', scopes: [tool.scope] }]
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: toJsonSchema(tool.brand === 'one' ? withBrand(tool.input, brands) : tool.input),
    // A change that names a version can only happen once, so sending it again is safe.
    annotations: { title: tool.title, readOnlyHint: tool.readOnly, destructiveHint: !tool.readOnly && !!tool.destructive, idempotentHint: tool.readOnly || !!tool.input.required?.includes('version'), openWorldHint: !!tool.outside },
    securitySchemes,
    _meta: { securitySchemes, ...tool.meta },
  }
}

function withBrand(input: Schema, brands: BrandId[]): Schema {
  const brand = s.pick(brands, brands.length > 1 ? `Which brand: ${brands.map((b) => `${b} (${BRANDS[b].name})`).join(', ')}. Ask the person when it is not clear.` : `Always ${brands[0]}, so it can be left out.`)
  return { ...input, properties: { brand, ...input.properties }, required: [...(brands.length > 1 ? ['brand'] : []), ...(input.required ?? [])] }
}

/** A brand that the connection does not have and one that does not exist get the same answer, word for word. */
const NO_BRAND = 'This connection has no such brand. Call context_get to see which brands it has.'

function pickBrand(live: Live, tool: Tool, given: unknown): BrandId {
  const mine = Object.keys(live.agent.memberships) as BrandId[]
  if (!mine.length) throw new Problem(403, 'This connection has no brand any more. Its person can ask the brand manager for access.', {}, 'no-brand')
  if (given === undefined || given === null) {
    // The list of tools only names the brands in which this one can be used, so with one of them the name can be left out.
    const usable = brandsFor(live, tool)
    const choice = usable.length ? usable : mine
    if (choice.length > 1) throw new Problem(400, 'Say which brand: {brands}.', { brands: choice.join(', ') }, 'brand')
    return choice[0]
  }
  if (!isBrand(given) || !live.agent.memberships[given]) throw new Problem(404, NO_BRAND, {}, 'missing')
  return given
}

const SLOWER = 'This connection made too many calls in a short time. Wait a minute, then go on more slowly.'
/** What to do about a refusal, for the ones that a model can solve itself. */
const HINTS: Record<string, string> = {
  stale: 'Nothing was saved. Read it again and repeat the change with the new version.',
  propose: 'Use posts_propose_time.',
  move: 'Use posts_revise with scheduled_for.',
  'no-permission': 'Nothing was changed.',
  'person-only': 'Nothing was changed.',
}

/** The same refusal for the people who look at the connection later. The names of tools and fields mean nothing to them. */
const FOR_PEOPLE: Record<string, string> = {
  invalid: 'The app asked for it in the wrong way.',
  brand: 'The app did not say which brand.',
  missing: 'The app asked for something that is not here.',
  approved: 'The post is already approved, so nothing was changed.',
  propose: 'The post is already approved, so nothing was changed.',
  move: 'The post is not approved yet, so its time can be changed directly.',
  place: 'Files from this place are not allowed.',
  file: 'The file could not be fetched.',
  'too-many': 'Too many requests in a short time.',
  slow: 'It took too long.',
  cut: 'The app had not read a text to the end, so it could not change it.',
  lost: 'The app left something out that is still there, so nothing was saved.',
}

/** Calls that are running or just finished, so that a repeat gets the same answer. Kept in memory: a repeat comes within minutes. */
const recent = new WeakMap<App, Map<string, Call>>()
/** `about` is what the call made or changed, and `until` the newest entry of the activity log when it was done. */
type Call = { at: number; result: Promise<Json>; about?: string[]; until?: number }

async function callTool(app: App, live: Live, id: Id, params: Json, version: string): Promise<Done> {
  const started = Date.now()
  try {
    limit(app.db, app.now(), 'agent-flood', live.agent.id, FLOOD, MINUTE)
  } catch {
    return { body: failure(id, -32000, SLOWER), status: 429, headers: { 'Retry-After': '60' } }
  }
  const name = typeof params.name === 'string' ? params.name : ''
  const found = app.tools.find(name)
  const tool = found?.only && found.only !== live.grant.via ? undefined : found
  let brand: BrandId | null = null
  const log = (ok: boolean, note: Said | null = null, args?: unknown) => record(app, live, { brand, tool: tool?.name ?? name.replace(/[^a-z_]/g, '').slice(0, 60), target: targetsOf(args), ok, note, ms: Date.now() - started })
  if (!tool) {
    log(false, ['There is no such tool.'])
    return { body: failure(id, -32602, `There is no tool called ${name.slice(0, 80) || '(empty)'}. List the tools again.`) }
  }
  if (!live.agent.scopes.includes(tool.scope)) {
    log(false, ['This permission was not given.'])
    return missingScope(app, live, id, tool.scope)
  }
  let args: Json = {}
  try {
    limit(app.db, app.now(), 'agent', live.agent.id, PER_MINUTE, MINUTE)
    if (!tool.readOnly) limit(app.db, app.now(), 'agent-write', live.agent.id, WRITES_PER_MINUTE, MINUTE)
    const { brand: given, ...rest } = isObject(params.arguments) ? params.arguments : {}
    args = withoutEmpty(tool.input, rest)
    if (tool.brand === 'one') brand = pickBrand(live, tool, given)
    else if (given !== undefined && tool.input.properties?.brand) args.brand = given
    accept(tool.input, args)
    if (!tool.readOnly) refuseCutTexts(args)
    const key = !tool.readOnly && !tool.always ? digestOf([live.agent.id, tool.name, brand, args]) : null
    const run = () => within(LONGEST, runTool(app, live, tool, brand, args, version))
    const result = await (key ? once(app, live, key, run) : run())
    log(true, null, args)
    return { body: answer(id, result) }
  } catch (error) {
    const problem = error instanceof Problem ? error : null
    if (!problem) app.log('error', `tool ${tool.name}`, error)
    const hint = problem ? HINTS[problem.code] : ''
    const said: Said = !problem ? ['Something went wrong on our side.'] : FOR_PEOPLE[problem.code] ? [FOR_PEOPLE[problem.code]] : [problem.message, problem.vars]
    const text = !problem
      ? said[0] + ' Look at the current state before you try this again.'
      : problem.code === 'too-many'
        ? SLOWER
        : problem.text + (hint ? ' ' + hint : '')
    log(false, said, args)
    // Its person may see profit, and only the connection may not. A new sign-in solves that, so nobody has to ask the owner.
    if (problem?.code === 'no-profit' && brand && allows(live.person.owner ? { role: 'manager', profit: true } : live.person.memberships[brand], 'profit')) return missingScope(app, live, id, 'profit.read')
    return { body: answer(id, { content: [{ type: 'text', text }], isError: true }) }
  }
}

async function runTool(app: App, live: Live, tool: Tool, brand: BrandId | null, args: Json, version: string): Promise<Json> {
  const out = await tool.run(app.ctx(live.agent, brand ?? undefined), args)
  const pictures = out instanceof WithPictures ? out.pictures : []
  const whole = out instanceof WithPictures ? out.data : out
  let data = fit(whole)
  // Quotes and line breaks take more room in the text. Every try starts with the whole answer, so that the numbers of what is missing stay right.
  for (let max = LARGEST; size(data) + size(JSON.stringify(data)) > LARGEST_BOTH && max > 4000; ) data = fit(whole, (max = Math.floor(max * 0.8)))
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }, ...pictures.map((p) => ({ type: 'image', data: p.bytes.toString('base64'), mimeType: p.mime }))],
    // This field came with 2025-06-18.
    ...(version === '2025-03-26' ? {} : { structuredContent: data }),
    isError: false,
  }
}

/**
 * Runs something once. The same call within a few minutes gets the first answer; one that failed may be tried again. It is no repeat any
 * more when something happened since to what the first one made or changed: a draft that was deleted can be written again, and a title
 * that was changed twice can get its first words back.
 */
function once(app: App, live: Live, key: string, run: () => Promise<Json>): Promise<Json> {
  let calls = recent.get(app)
  if (!calls) recent.set(app, (calls = new Map()))
  const now = app.now()
  for (const [k, one] of calls) if (now - one.at > REPEAT) calls.delete(k)
  const before = calls.get(key)
  if (before && !touchedSince(app, before)) return before.result.then((first) => ({ ...first, content: [...(first.content as unknown[]), { type: 'text', text: 'This was the same call as a moment ago. Nothing was done twice; this is the answer of the first one.' }] }))
  const from = newestEntry(app)
  const call: Call = { at: now, result: run() }
  calls.delete(key)
  calls.set(key, call)
  call.result.then(
    () => {
      call.until = newestEntry(app)
      call.about = app.db
        .all('SELECT action, target_id, detail FROM audit_log WHERE id>? AND id<=? AND actor_id=?', from, call.until, live.agent.id)
        // New links are written down under their campaign, where a lot more happens.
        .flatMap((entry) => (entry.action === 'link.created' ? (json<{ links?: { id: string }[] }>(entry.detail, {}).links ?? []).map((link) => link.id) : [entry.target_id]))
    },
    () => void (calls.get(key) === call && calls.delete(key)),
  )
  if (calls.size > 200) calls.delete(calls.keys().next().value!)
  return call.result
}
const newestEntry = (app: App): number => app.db.get('SELECT max(id) AS id FROM audit_log')!.id ?? 0
const touchedSince = (app: App, call: Call) =>
  !!call.about?.length && !!app.db.get(`SELECT 1 FROM audit_log WHERE id>? AND target_id IN (${call.about.map(() => '?').join(',')}) LIMIT 1`, call.until!, ...call.about)

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout
  const late = new Promise<never>((_, refuse) => {
    timer = setTimeout(() => refuse(new Problem(504, 'This takes longer than usual and may still finish. Look at the current state before you try it again.', {}, 'slow')), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** Models often send null for “not given”. That counts as left out, unless null means something here. */
function withoutEmpty(schema: Schema, args: Json): Json {
  return Object.fromEntries(Object.entries(args).filter(([key, value]) => value !== undefined && !(value === null && schema.properties?.[key] && !schema.properties[key].nullable)))
}

/**
 * The app asked for something that the person did not give it. Claude reads a 403 and asks the person again; ChatGPT reads a field in the
 * answer. Both hear every permission that the connection should end up with, so a new sign-in does not lose the old ones.
 */
function missingScope(app: App, live: Live, id: Id, scope: Scope): Done {
  const label = SCOPES.find((one) => one.id === scope)!.label
  const scopes = SCOPES.map((one) => one.id).filter((one) => live.agent.scopes.includes(one) || one === scope)
  const text = `This connection may not do this: “${label}”. ${live.person.name} can allow it by connecting again and choosing it there. Nothing was changed.`
  const header = challenge(app, scopes, { error: 'insufficient_scope', about: `This needs ${scope}` })
  const result: Json = { content: [{ type: 'text', text }], isError: true, _meta: { 'mcp/www_authenticate': [header] } }
  return live.grant.via === 'chatgpt.com' ? { body: answer(id, result) } : { body: answer(id, result), status: 403, headers: { 'WWW-Authenticate': header } }
}

/* ---- Keeping answers small ---- */

/** First only what is far too long gives way, and at last everything: lists above this part of an answer, and texts above this length. */
const ROUNDS = [[1 / 3, 6000], [1 / 8, 1500], [0, 200]] as const

/** Every list of an answer, also inside its parts, with the names that lead to it. */
const listsIn = (part: unknown, name = ''): { name: string; rows: unknown[] }[] =>
  Array.isArray(part)
    ? [{ name, rows: part }, ...part.flatMap((one, i) => listsIn(one, `${name}[${i}]`))]
    : isObject(part) ? Object.entries(part).flatMap(([key, one]) => listsIn(one, name ? `${name}.${key}` : key)) : []
/** The place of the longest list that can still give something up, or -1. */
function longestIn(data: Json, least: number): number {
  const sizes = listsIn(data).map(({ rows }) => (rows.length > 1 ? size(rows) : 0))
  const most = Math.max(0, ...sizes)
  return most > least ? sizes.indexOf(most) : -1
}

/**
 * Makes an answer fit. The longest list gives up its last rows until another one is the longest, so that no list disappears for the sake
 * of the others, and then long texts are cut. It always says how much of what is missing, so a model never takes a part for the whole.
 */
export function fit(value: unknown, max = LARGEST): Json {
  const whole: Json = isObject(value) ? value : Array.isArray(value) ? { items: value } : value === undefined ? { ok: true } : { value }
  if (size(whole) <= max) return whole
  /** Has fewer rows, but whole texts. What is shown has the same lists in the same order. */
  const data: Json = JSON.parse(JSON.stringify(whole))
  const cut: Cut = new Map()
  let texts = Infinity
  let shown = sayMissing(data, cut, texts)
  for (const [share, length] of ROUNDS) {
    for (let place; size(shown) > max && (place = longestIn(shown, max * share)) >= 0; shown = sayMissing(data, cut, texts)) {
      const { name, rows } = listsIn(data)[place]
      const of = cut.get(name)?.of ?? rows.length
      rows.length = Math.floor(rows.length * 0.8)
      cut.set(name, { kept: rows.length, of })
    }
    if (size(shown) <= max) return shown
    texts = length
    shown = sayMissing(data, cut, texts)
  }
  return size(shown) <= max ? shown : { there_is_more: 'This answer is too long to show. Use a filter or a smaller limit.' }
}
type Cut = Map<string, { kept: number; of: number }>
function sayMissing(data: Json, cut: Cut, texts: number): Json {
  const shown = shorten(data, texts) as Json
  // The next page would start behind the rows that were cut here.
  const page = 'next_cursor' in data ? [...cut].find(([name]) => name in data)?.[1] : undefined
  const there_is_more = [
    data.there_is_more,
    'The whole answer would be too long.',
    ...[...cut].map(([name, { kept, of }]) => `Only the first ${kept} of ${of} ${name} are shown, ${of - kept} are missing.`),
    size(shown) < size(data) && 'Long texts were cut, and each one says how much of it is missing.',
    page ? `Ask again with limit ${page.kept} and go on from there.` : 'Ask for fewer days, use a filter or a smaller limit, or open one item to see the rest.',
  ].filter(Boolean).join(' ')
  return { ...shown, ...(page ? { next_cursor: null } : {}), there_is_more }
}
function shorten(value: unknown, max: number): unknown {
  // Saying what is missing takes room as well, so a text that is only a little longer stays whole.
  if (typeof value === 'string') return value.length > max + 40 ? value.slice(0, max) + cutMark(value.length - max) : value
  if (Array.isArray(value)) return value.map((one) => shorten(one, max))
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v, max)]))
  return value
}

const cutMark = (missing: number) => `… (${missing} more characters)`
/** A text that was cut in an answer must not come back and take the place of the whole one. */
function refuseCutTexts(value: unknown): void {
  if (typeof value === 'string') {
    if (/… \(\d+ more characters\)\s*$/.test(value)) throw new Problem(400, 'A text in this call ends where our own answer was cut, so the rest of it would be lost. Nothing was saved. Read the whole text first, or leave this field out.', {}, 'cut')
  } else if (Array.isArray(value)) value.forEach(refuseCutTexts)
  else if (isObject(value)) Object.values(value).forEach(refuseCutTexts)
}

/* ---- The history of calls ---- */

/** Ids only. Texts of posts and notes never go into this log. */
const targetsOf = (args: unknown): string => {
  const found: string[] = []
  const look = (value: unknown) => {
    if (typeof value === 'string' && /^(?:[a-z]{2,3}_[0-9a-z_]{4,40}|[A-Z]{2,4}-\d{4,})$/.test(value)) found.push(value)
    else if (Array.isArray(value)) value.slice(0, 20).forEach(look)
    else if (isObject(value)) Object.values(value).forEach(look)
  }
  look(args)
  return [...new Set(found)].slice(0, 6).join(' ')
}

/** A sentence and its changing parts, so that people read it in their own language. */
type Said = [message: string, vars?: Record<string, string | number>]

function record(app: App, live: Live, call: { brand: BrandId | null; tool: string; target: string; ok: boolean; note: Said | null; ms: number }) {
  const now = app.now()
  const vars = call.note?.[1] && Object.fromEntries(Object.entries(call.note[1]).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 120) : v]))
  app.db.tx(() => {
    app.db.run(
      'INSERT INTO agent_calls (at, grant_id, user_id, brand_id, tool, target, ok, note, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      now, live.agent.id, live.agent.userId, call.brand, call.tool, call.target, call.ok ? 1 : 0, call.note ? JSON.stringify([call.note[0], vars ?? {}]) : '', call.ms,
    )
    app.db.run('UPDATE agent_grants SET calls=calls+1, used_at=? WHERE id=?', now, live.agent.id)
  })
}
