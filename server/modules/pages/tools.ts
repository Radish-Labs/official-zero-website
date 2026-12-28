import type { App } from '../../core/app.ts'
import type { Ctx } from '../../core/ctx.ts'
import { s, type Schema } from '../../../shared/schema.ts'
import { BLOCKS, BUTTON_KINDS, KINDS, MOST_BLOCKS, PAGE_BOARD, SITE_PLACES, TOPICS, hasTopics, productsFor, siteOf, stops, type BlockField, type PageFull, type PageIssue, type PageKind } from '../../../shared/pages.ts'
import { EMPTY_TEMPLATE, TEMPLATES } from '../../../shared/page-templates.ts'
import { Problem } from '../../core/errors.ts'
import { wib } from '../../core/tools.ts'
import { addressOf } from './content.ts'
import * as pages from './service.ts'

/**
 * What Claude and ChatGPT can do with pages: read, write and hand in. There is no tool for approving or publishing, and the service
 * would refuse it anyway, because those need a person.
 */
const picture: Schema = s.object({ assetId: s.id('A picture from the library of this brand'), alt: s.text(300, 'What the picture shows, for people who cannot see it') }, ['assetId'])
const button: Schema = s.object(
  {
    label: s.text(60, 'What the button says'),
    kind: s.pick(BUTTON_KINDS, 'product: puts it in the cart. link: a campaign link. marketplace, whatsapp, page, website: see page_guide'),
    value: s.text(1000, 'A product key, the id of a campaign link, a marketplace address, a phone number, the id of a page, or a path such as /catalog/'),
    message: s.text(500, 'WhatsApp only: the first message'),
  },
  ['label', 'kind', 'value'],
)
const item: Schema = s.object({ title: s.text(200), text: s.text(2000) })
const FIELD: Record<BlockField['kind'], (f: BlockField) => Schema> = {
  line: (f) => s.text(f.max),
  rich: (f) => s.text(f.max),
  picture: () => s.orNull(picture),
  pictures: (f) => s.list(picture, f.max),
  buttons: (f) => s.list(button, f.max),
  items: (f) => s.list(item, f.max),
  products: (f) => s.list(s.text(40), f.max),
  side: () => s.pick(['left', 'right']),
  video: (f) => s.text(f.max),
  url: (f) => s.text(f.max),
  columns: (f) => s.list(s.text(80), f.max),
  rows: (f) => s.list(s.object({ label: s.text(120), cells: s.list(s.text(200), 4) }), f.max),
}
/** One shape for all blocks. Which fields belong to which type is in the guide, and a wrong one is refused with its name. */
const block: Schema = (() => {
  const fields: Record<string, Schema> = { id: s.text(20, 'Keep the id of a block that you change. Leave it out for a new one'), type: s.pick(BLOCKS.map((b) => b.type)) }
  for (const rule of BLOCKS) {
    for (const field of rule.fields) {
      const schema = FIELD[field.kind](field)
      const known = fields[field.key]
      if (!known) fields[field.key] = { ...schema, description: `In: ${rule.type}` }
      else {
        known.description += `, ${rule.type}`
        if (schema.maxLength && known.maxLength) known.maxLength = Math.max(schema.maxLength, known.maxLength)
        if (schema.maxItems && known.maxItems) known.maxItems = Math.max(schema.maxItems, known.maxItems)
      }
    }
  }
  return s.object(fields, ['type'])
})()
const content = {
  slug: s.text(80, 'The last part of the address, for example kopi-tanpa-gula. Made from the title when you leave it out. Fixed once the page has been online'),
  lang: s.pick(['id', 'en'], 'The language of the page. id is the usual one'),
  summary: s.text(400, 'One or two sentences. Shown under the title of an article, in lists and by Google'),
  seo: s.object({
    title: s.text(150, 'For Google, up to 60 characters. The title is used when this is empty'),
    description: s.text(400, 'For Google, up to 160 characters. The summary is used when this is empty'),
    image: s.text(40, 'The id of a picture for WhatsApp and Google. The first picture is used when this is empty'),
    index: s.bool('Whether Google may show the page. Usual: articles yes, landing pages no'),
  }),
  topic: s.text(40, `Articles only. zero and zfit: ${TOPICS.map((t) => t.id).join(', ')}. jenang-gemi: a short topic in Indonesian`),
  author: s.text(80, 'Articles only: the person who stands behind the text'),
  blocks: s.list(block, MOST_BLOCKS, 'The whole page from top to bottom. This replaces all blocks'),
}

const sayIssue = (issue: PageIssue) => ({ ...(issue.level === 'block' ? { must_fix: new Problem(0, issue.message, issue.vars).text } : { check: new Problem(0, issue.message, issue.vars).text }), ...(issue.block ? { block: issue.block } : {}) })
/** The part of a page that helps an agent, without the whole history. */
const say = (page: PageFull) => ({
  id: page.id,
  version: page.version,
  kind: page.kind,
  status: page.board,
  title: page.title,
  address: page.url,
  online: page.online ? { revision: page.liveRevision, since: wib(page.liveAt) } : false,
  revision: page.revision,
  reviewer_note: page.note?.text || undefined,
  preview: page.previewUrl,
  open_in_dashboard: undefined as string | undefined,
  checks: page.issues.map(sayIssue),
  page: page.doc,
})
const linked = (ctx: Ctx, page: PageFull) => ({ ...say(page), open_in_dashboard: `${ctx.app.config.origin}/${ctx.brand}/editor/${page.id}` })

const FIELD_NOTE: Partial<Record<BlockField['kind'], string>> = {
  rich: 'formatted text',
  picture: '{assetId, alt}',
  pictures: 'list of {assetId, alt}',
  buttons: 'list of {label, kind, value}',
  items: 'list of {title, text}; text is formatted text',
  products: 'list of product keys',
  side: 'left or right',
  video: 'a YouTube address',
  url: 'an https address',
  columns: 'list of names, without the column of row names',
  rows: 'list of {label, cells}',
}

function guide(ctx: Ctx) {
  const site = siteOf(ctx.brand)
  const example = (kind: PageKind) => addressOf(ctx.app, ctx.brand, { kind, slug: 'contoh-halaman', topic: 'healthy-eating' })
  return {
    how_it_works: [
      'A page is a list of blocks. The website draws them in its own look, so there is no HTML, no colour and no font to choose.',
      'Write with pages_create or pages_save, read the checks that come back, fix every must_fix, then hand it in with pages_submit.',
      'A person reviews, approves and publishes. You cannot do that. When a page comes back, its reviewer_note says what to change.',
      'Changing an approved page takes the approval away. The version that is online stays online until a person publishes the new one.',
    ],
    addresses: { landing: example('landing'), article: example('article') },
    formatted_text: 'A small part of Markdown: empty line for a new paragraph, ## and ### for headings (only in the block “text”), - or 1. for lists, **bold**, _italic_, [words](https://…), [words](/path/). HTML is shown as plain letters.',
    blocks: BLOCKS.map((b) => ({
      type: b.type,
      use: b.about,
      only_on: b.kinds.length === 1 ? b.kinds[0] : undefined,
      fields: Object.fromEntries(b.fields.map((f) => [f.key, [f.needed ? 'needed' : '', FIELD_NOTE[f.kind] ?? 'text', `up to ${f.max}`].filter(Boolean).join(', ')])),
    })),
    buttons: {
      product: 'value is a product key. The shop puts the product in the cart.',
      link: 'value is the id of a campaign link, so the click is counted for that campaign.',
      marketplace: 'value is an address at Shopee, Tokopedia, TikTok Shop, Lazada or Blibli. The click can be counted, the sale cannot.',
      whatsapp: 'value is a phone number, message is the first message.',
      page: 'value is the id of another page.',
      website: `value is a path on the website: ${SITE_PLACES[site].map((p) => p.path).join(' ')}`,
    },
    products: productsFor(ctx.brand).map((p) => ({ key: p.key, name: p.name })),
    prices: 'Never write a price. The shop shows its own live price in the block “products”.',
    topics: hasTopics(ctx.brand) ? TOPICS.map((t) => t.id) : 'Free text, for example Resep or Panduan',
    templates: [...TEMPLATES.map((t) => ({ id: t.id, kind: t.kind, use: t.about })), { id: EMPTY_TEMPLATE, kind: 'both', use: 'Start with nothing' }],
    words: [
      'Write natural Indonesian unless somebody asks for English. Address the reader as “Anda”. Short sentences, one idea in each.',
      ctx.brand === 'jenang-gemi'
        ? 'Jenang Gemi sounds warm and polite and starts with the benefit in daily life.'
        : 'ZERO and ZFIT sound calm and exact. Headings are very short, for example “Manis. Tanpa gula.”',
      'No medical promises: not menyembuhkan, mengobati, pasti turun, bebas diabetes, terbukti klinis, 100% aman. Say what the product is and how people use it.',
      'Never invent quotes, reviews, test results, numbers, certificates or awards. The block “quote” needs a real person who agreed.',
      'Every picture needs a description. Only use pictures from the library of this brand.',
    ],
  }
}

export function pageTools(app: App) {
  app.tools.add(
    {
      name: 'page_guide',
      title: 'How pages work',
      description: 'Read this before you write a landing page or an article. It lists the blocks and their fields, the products of the brand, where buttons can lead, the topics, the templates, and the rules for words.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({}),
      readOnly: true,
      run: (ctx) => guide(ctx),
    },
    {
      name: 'pages_list',
      title: 'List pages',
      description: 'Landing pages and articles of one brand with their status, address, and visits and checkouts of the last 30 days when the website has reported them. A checkout is an order that was made on the website, paid or not, so it is no sale: ask analytics_question for paid orders.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({ kind: s.pick(KINDS.map((k) => k.id)), status: s.pick(PAGE_BOARD.map((b) => b.id), 'live means that the newest version is online'), search: s.text(100), limit: s.int(1, 100) }),
      readOnly: true,
      run: (ctx, args) => {
        const found = pages.listPages(ctx, { kind: args.kind, board: args.status, q: args.search, limit: args.limit ?? 30 })
        return {
          pages: found.pages.map((p) => ({ id: p.id, kind: p.kind, title: p.title, status: p.board, online: p.online, address: p.url, visits: p.visits, checkouts: p.checkouts, reviewer_note: p.noted, updated_at: wib(p.updatedAt) })),
          more: found.more,
          counts: found.counts,
        }
      },
    },
    {
      name: 'pages_get',
      title: 'Read a page',
      description: 'One page with all its blocks, the checks, the note of the reviewer, and the version number that pages_save and pages_submit need.',
      scope: 'read',
      need: 'view',
      brand: 'one',
      input: s.object({ page_id: s.id() }, ['page_id']),
      readOnly: true,
      run: (ctx, args) => linked(ctx, pages.getPage(ctx, args.page_id)),
    },
    {
      name: 'pages_create',
      title: 'Write a new page',
      description: 'Makes a draft of a landing page or an article. Call page_guide first. Start from a template, from a copy of another page, or send all blocks. Nothing goes online: a person reviews and publishes.',
      scope: 'pages.write',
      need: 'create',
      brand: 'one',
      input: s.object({ kind: s.pick(KINDS.map((k) => k.id)), title: s.text(150), template: s.pick([...TEMPLATES.map((t) => t.id), EMPTY_TEMPLATE]), copy_of: s.id('The page to copy'), campaign: s.text(40, 'A campaign code such as ZERO-0012'), ...content }, ['kind', 'title']),
      readOnly: false,
      run: (ctx, args) => {
        const { copy_of: from, campaign: campaignId, ...rest } = args
        return linked(ctx, pages.createPage(ctx, { ...rest, from, campaignId }))
      },
    },
    {
      name: 'pages_save',
      title: 'Change a page',
      description: 'Changes the parts that you send and leaves the rest. `blocks` replaces the whole list, so send all of them and keep the ids. Needs the version from pages_get. A page that is approved and not online yet is refused, because the approval would be lost; only when the person asks for exactly that, repeat it with give_up_approval: true.',
      scope: 'pages.write',
      need: 'create',
      brand: 'one',
      input: s.object({ page_id: s.id(), version: s.int(1, 1e9), title: s.text(150), note: s.text(2000, 'One or two sentences for the reviewer: what changed'), campaign: s.orNull(s.text(40, 'A campaign code such as ZERO-0012, or null for none')), give_up_approval: s.bool('Only for a page that is approved and not online yet, and only when the person asked for this change'), ...content }, ['page_id', 'version']),
      readOnly: false,
      destructive: true,
      run: (ctx, args) => {
        const { page_id, campaign: campaignId, give_up_approval: giveUpApproval, ...rest } = args
        return linked(ctx, pages.savePage(ctx, page_id, { ...rest, campaignId, giveUpApproval }))
      },
    },
    {
      name: 'pages_submit',
      title: 'Hand a page in',
      description: 'Sends a finished page to a person for review. It is refused while a check says must_fix. Say in the note what the reviewer should look at.',
      scope: 'pages.write',
      need: 'create',
      brand: 'one',
      input: s.object({ page_id: s.id(), version: s.int(1, 1e9), note: s.text(2000) }, ['page_id', 'version']),
      readOnly: false,
      run: (ctx, args) => {
        const page = pages.submitPage(ctx, args.page_id, { version: args.version, note: args.note })
        return { ...linked(ctx, page), page: undefined, waiting_for: stops(page.issues).length ? 'fixes' : 'a person to review it' }
      },
    },
    {
      name: 'pages_delete_draft',
      title: 'Delete a draft of a page',
      description: 'Deletes a draft or a sent back page that you wrote, for example by mistake or because the person does not want it any more. Pages that are online, approved or waiting for a review, pages of other people, and a page that a campaign link leads to cannot be deleted this way. still_leads_here lists what has a link to it. There is no way back for you, so ask the person first when the text took work.',
      scope: 'pages.write',
      need: 'create',
      brand: 'one',
      input: s.object({ page_id: s.id(), version: s.int(1, 1e9, 'The version from pages_get') }, ['page_id', 'version']),
      readOnly: false,
      destructive: true,
      run: (ctx, args) => ({ deleted: true, page_id: args.page_id, still_leads_here: pages.archivePage(ctx, args.page_id, { version: args.version }).leads }),
    },
  )
}
