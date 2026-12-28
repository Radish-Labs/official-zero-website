import type { App } from '../../core/app.ts'
import type { Ctx } from '../../core/ctx.ts'
import { Problem } from '../../core/errors.ts'
import { rowsThatFit, wib } from '../../core/tools.ts'
import { s, type Schema } from '../../../shared/schema.ts'
import { ADS } from '../../../shared/ads.ts'
import { GOALS, PLACEMENTS, type CampaignCard, type CampaignPageData, type Note, type TrackLink } from '../../../shared/campaigns.ts'
import { PLATFORM_IDS } from '../../../shared/platforms.ts'
import * as campaigns from './service.ts'
import { campaignRow } from './facade.ts'
import { sayFilled } from '../profit/facade.ts'

const campaign = s.text(60, 'The id or the code of the campaign, for example ZERO-0012')
const day = (text: string): Schema => s.orNull(s.day(`${text} A Jakarta date, YYYY-MM-DD`))
const money = (text: string): Schema => s.orNull(s.int(0, 1e11, text))
const ref = (text: string): Schema => s.orNull({ type: 'string', pattern: '^[a-z]{2,3}_[0-9a-z_]{3,40}$', description: text })
const place = s.object(
  {
    kind: s.pick(['page', 'url', 'marketplace', 'whatsapp'], 'page: a landing page or article made in this dashboard. url: any page on the website of the brand. marketplace: Shopee, Tokopedia or TikTok Shop. whatsapp: a chat'),
    pageId: ref('For kind page: the id of the page'),
    url: s.text(2000, 'For kind url and marketplace: the full address. Other websites are refused'),
    phone: s.text(40, 'For kind whatsapp: the number, for example 0812 3456 7890'),
    message: s.text(1000, 'For kind whatsapp: the text that is already written in the chat'),
  },
  ['kind'],
  'Where people land',
)
const utm = s.object({ source: s.text(80), medium: s.text(80), content: s.text(80), term: s.text(80) }, [], 'Leave this out. The usual utm fields are filled in: source is the network, medium the placement, campaign the code, content the creative or account')
const plan = {
  name: s.text(80, 'A short name that the team recognises'),
  goal: s.pick(GOALS),
  startsOn: day('First day.'),
  endsOn: day('Last day, or null when it is open.'),
  budget: money('The planned budget in whole rupiah. It is a plan: nothing is bought or paid'),
  targetRoas: s.orNull(s.number(0.1, 100, 'Net sales wanted for each rupiah of ad spend, for example 3')),
  brief: s.text(4000, 'What the campaign is about, for the team'),
}
const oneLink = s.object(
  {
    placement: s.pick(PLACEMENTS, 'Where the link is shared'),
    accountId: ref('One of the accounts of the brand, for bio, post, story, live and ad'),
    platform: s.pick(PLATFORM_IDS, 'The network, for example for a creator without an account of the brand'),
    assetId: ref('The photo or video that carries this link'),
    label: s.text(80, 'A name for the link. Left out, it gets one such as “Instagram bio”'),
    to: s.orNull(place),
    utm,
    budget: money('Part of the planned budget for this placement'),
  },
  ['placement'],
)

const brief = (link: TrackLink) => ({
  id: link.id,
  code: link.code,
  label: link.label,
  placement: link.placement,
  platform: link.platform || null,
  account: link.handle || null,
  creative: link.creative?.title ?? null,
  leads_to: link.destUrl,
  url: link.url,
  short_url: link.shortUrl,
  utm: link.utm,
  budget: link.budget,
  active: link.active,
  version: link.version,
  ...(link.page && !link.page.online ? { warning: 'The page behind this link is not online. Do not share it before a person has published the page.' } : {}),
  ...(link.values ? { results: link.values } : {}),
})
const said = (notes: Note[] = []) => notes.map((n) => sayFilled(n.text, n.vars))
const recommended = (advice: CampaignCard['advice']) => (advice ? { recommendation: sayFilled(advice.text, advice.vars) } : {})
const dated = <T extends { updatedAt: number }>(c: T) => ({ ...c, updatedAt: wib(c.updatedAt) })
/** A campaign with many links does not fit into one answer. Then they come in parts, and next_link says where the next one starts. */
function inPartsOf(links: TrackLink[], from: string | undefined, answer: (links: ReturnType<typeof brief>[]) => Record<string, unknown>) {
  const start = from ? links.findIndex((one) => one.code === from || one.id === from) : 0
  if (start < 0) throw new Problem(404, 'This campaign has no link {code}.', { code: from! }, 'missing')
  const all = links.map(brief)
  const part = (some: ReturnType<typeof brief>[]) => {
    const next = all[start + some.length]
    const there_is_more = next && `${some.length ? `These are links ${start + 1} to ${start + some.length} of ${all.length}` : `The ${all.length} links do not fit in here`}. Read on with campaigns_get and from_link ${next.code}.`
    return { ...answer(some), ...(next || from ? { links_in_total: all.length, next_link: next?.code ?? null } : {}), ...(next ? { there_is_more } : {}) }
  }
  return part(rowsThatFit(all.slice(start), part, from ? 1 : 0))
}
const whole = (data: CampaignPageData, from?: string) => inPartsOf(data.links, from, (links) => (from ? { id: data.campaign.id, code: data.campaign.code, name: data.campaign.name, period: data.span, links } : about(data, links)))
const about = (data: CampaignPageData, links: ReturnType<typeof brief>[]) => ({
  ...dated(data.campaign),
  createdAt: wib(data.campaign.createdAt),
  links,
  posts: data.posts.map((p) => ({ id: p.id, title: p.title, platform: p.platform, status: p.board, scheduledAt: wib(p.scheduledAt), liveAt: wib(p.liveAt) })),
  ...(data.postCount > data.posts.length ? { all_posts: data.postCount, more_posts: 'These are the posts closest to today. posts_list finds the others, with this campaign and a from and to date.' } : {}),
  pages: data.pages,
  period: data.span,
  confirmed_results: data.values,
  results_complete: data.complete,
  ...recommended(data.advice),
  ...(data.others ? { also_sold_for_other_brands: data.others } : {}),
  notes: said(data.notes),
  from_visit_to_order: data.way,
  platform_estimates: {
    from_ad_accounts: data.estimates.ads,
    ...(data.estimates.networks.length ? { ads_on: data.estimates.networks.map((network) => ADS[network].name), days_of_the_ads: data.estimates.days } : {}),
    from_posts: data.estimates.posts,
    ...(data.estimates.typed.length ? { typed_by_hand: data.estimates.typed } : {}),
    note: 'What the networks say themselves. These are not confirmed orders and must not be added to them.',
  },
  costs: data.costs,
  attribution:
    'The last campaign link that somebody opened in the 30 days before a paid website order gets the credit. The links can add up to fewer orders than the campaign: some came with its code alone, or a person assigned them. handoffs are clicks to a marketplace or WhatsApp: no sale is known for them.',
})

export function campaignTools(app: App) {
  app.tools.add(
    {
      name: 'campaigns_list',
      title: 'List campaigns',
      description:
        'All campaigns of the brand with status, dates, budget and results in a period (visits, carts, checkouts, handoffs from the website; paid orders, net sales, ad spend and ROAS from Executive). A missing number is null, never zero, and notes say why. Without dates you get the last 90 days.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      readOnly: true,
      input: s.object({ from: s.day(), to: s.day(), status: s.pick(['draft', 'active', 'paused', 'ended']), q: s.text(80, 'Part of the name or code'), archived: s.bool('Show archived campaigns instead') }),
      run: (ctx: Ctx, args) => {
        const list = campaigns.listCampaigns(ctx, args)
        return { ...list, items: list.items.map(({ advice, ...c }) => ({ ...dated(c), notes: said(c.notes), ...recommended(advice) })), notes: said(list.notes), fresh: { ...list.fresh, at: wib(list.fresh.at) } }
      },
    },
    {
      name: 'campaigns_get',
      title: 'Open a campaign',
      description:
        'One campaign with all its tracking links (each with its full address, short address and results), posts, pages, costs that are assigned in Executive (costs.unassigned is what belongs to no campaign yet in the same period), and what the platforms estimate. Confirmed results and platform estimates are separate on purpose. Without dates you get the time from its first day until today. Many links come in parts: when there is a next_link, call this again with from_link to read on.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      readOnly: true,
      input: s.object({ campaign, from: s.day(), to: s.day(), from_link: s.text(40, 'Read on from this link of a campaign with many links, from next_link') }, ['campaign']),
      run: (ctx: Ctx, args) => whole(campaigns.getCampaign(ctx, args.campaign, args), args.from_link),
    },
    {
      name: 'campaigns_create',
      title: 'Create a campaign',
      description:
        'Makes a campaign and, when you send links, its tracking links in the same step. It gets a permanent code such as ZERO-0012. It starts as a draft unless start is true. The budget is only a plan: this cannot buy ads, move money or publish anything.',
      scope: 'campaigns.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      input: s.object({ ...plan, landing: s.orNull(place), start: s.bool('Mark it as running'), links: s.list(oneLink, 60, 'One entry for each placement') }, ['name']),
      run: (ctx: Ctx, args) => whole(campaigns.createCampaign(ctx, args)),
    },
    {
      name: 'campaigns_change',
      title: 'Change a campaign',
      description:
        'Changes the name, goal, dates, budget plan, target, brief or usual landing place of a campaign, or marks it as active, paused or ended. Send the version from campaigns_get. When somebody changed it in the meantime you get an error: read it again first. Ads on a network do not start or stop with this.',
      scope: 'campaigns.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      destructive: true,
      input: s.object({ campaign, version: s.int(1, 1e9), ...plan, landing: s.orNull(place), status: s.pick(['active', 'paused', 'ended']) }, ['campaign', 'version']),
      run: (ctx: Ctx, { campaign: id, status, version, ...fields }) =>
        ctx.db.tx(() => {
          let next = Object.keys(fields).length || !status ? campaigns.changeCampaign(ctx, id, { ...fields, version }) : null
          if (status && campaignRow(ctx, id).status !== status) next = campaigns.setStatus(ctx, id, { version: next?.campaign.version ?? version, status })
          return whole(next ?? campaigns.getCampaign(ctx, id))
        }),
    },
    {
      name: 'campaigns_archive',
      title: 'Put a campaign away',
      description:
        'Takes a campaign that is over, or that was made by mistake, off the list. Nothing is deleted: its code, links and results stay, links that people already have keep working, and archived: false brings it back. A campaign that is still running is refused. End it first with campaigns_change, but only when the person wants that.',
      scope: 'campaigns.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      destructive: true,
      input: s.object({ campaign, version: s.int(1, 1e9, 'The version from campaigns_get'), archived: s.bool('false brings it back. true when you leave it out') }, ['campaign', 'version']),
      run: (ctx: Ctx, { campaign: id, version, archived = true }) => {
        const c = campaigns.archiveCampaign(ctx, id, { version, archived }).campaign
        return { id: c.id, code: c.code, name: c.name, status: c.status, archived: c.archived, version: c.version }
      },
    },
    {
      name: 'links_create',
      title: 'Create tracking links',
      description:
        'Makes one tracking link for each placement of a campaign: one per account, placement and creative. Every link has its own code, so results can be told apart. Give people the returned url exactly as it is, and short_url for print or a story. Links lead only to the website of the brand, Shopee, Tokopedia, TikTok Shop or WhatsApp.',
      scope: 'campaigns.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      input: s.object({ campaign, links: s.list(oneLink, 60) }, ['campaign', 'links']),
      run: (ctx: Ctx, args) => inPartsOf(campaigns.createLinks(ctx, args.campaign, { links: args.links }).links, undefined, (links) => ({ links })),
    },
    {
      name: 'links_change',
      title: 'Change a tracking link',
      description:
        'Changes the name, placement, creative, destination, utm fields or planned budget of one link, or switches it off and on with active. The code never changes. A full address that was already shared keeps leading to its old page; the short address follows the change. Once people opened a link, or a page, post or live with it is approved or waits for approval, only an approver can change where it leads, in the dashboard: make a new link instead.',
      scope: 'campaigns.write',
      need: 'create',
      brand: 'one',
      readOnly: false,
      destructive: true,
      input: s.object(
        { link: s.text(40, 'The id or the 6 character code of the link'), version: s.int(1, 1e9), label: s.text(80), placement: s.pick(PLACEMENTS), accountId: ref('Account'), platform: s.pick(PLATFORM_IDS), assetId: ref('Photo or video'), to: place, utm, budget: money('Planned budget in whole rupiah'), active: s.bool() },
        ['link', 'version'],
      ),
      run: (ctx: Ctx, { link, ...change }) => brief(campaigns.changeLink(ctx, link, change)),
    },
  )
}
