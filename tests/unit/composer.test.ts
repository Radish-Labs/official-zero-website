import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSeed, type Seed } from '../../dev/seed/kit.ts'
import { seed as seedLibrary } from '../../dev/seed/library.ts'
import * as posts from '../../server/modules/posts/service.ts'
import * as media from '../../server/modules/media/service.ts'
import { activity } from '../../server/modules/agents/activity.ts'
import type { Problem } from '../../server/core/errors.ts'
import { PLATFORMS, PLATFORM_IDS, linkPlace, type Platform } from '../../shared/platforms.ts'
import { blocks, issuesOf, type MediaItem } from '../../shared/posts.ts'
import type { TrackLink } from '../../shared/campaigns.ts'
import { CATEGORIES, optionWords, optionsOf, tidyOptions } from '../../shared/publish.ts'
import { indonesian } from '../../client/i18n/index.ts'
import { carryKept, keep, kept } from '../../client/features/composer/keep.ts'
import { DAY, HOUR, at, clockOf } from '../../shared/time.ts'
import {
  BAD_LINK,
  ONLY_VIDEOS,
  adapt,
  asRead,
  autoName,
  bodyOf,
  byLastUse,
  canTake,
  changesOf,
  checkAll,
  chooseFormat,
  countOf,
  draftFrom,
  draftOf,
  emptyDraft,
  fixFor,
  formatChoices,
  gather,
  isBlank,
  isHard,
  isMaterial,
  isMissing,
  linkFor,
  mergeTheirs,
  outcomeOf,
  ownParts,
  patchOf,
  placementFor,
  readDraft,
  setMedia,
  shareAgain,
  solved,
  spotOf,
  startMoment,
  titleFrom,
  toMedia,
  usualMoment,
  versionOf,
  type Draft,
  type Shot,
  type Target,
} from '../../shared/compose.ts'

/** Writing once and adapting per account, without any screen. The last tests save what comes out through the real service. */

const NOW = at('2026-03-10', '08:00')
let n = 0
const file = (kind: MediaItem['kind'], width = 1080, height = 1350, more: Partial<MediaItem> = {}): MediaItem => ({
  assetId: `as_${++n}`,
  alt: '',
  kind,
  mime: kind === 'video' ? 'video/mp4' : 'image/jpeg',
  width,
  height,
  durationMs: kind === 'video' ? 12_000 : null,
  bytes: 200_000,
  thumb: true,
  poster: kind === 'video',
  title: `File ${n}`,
  ...more,
})
const photo = () => file('image')
const upright = () => file('video', 720, 1280)
const wide = (more: Partial<MediaItem> = {}) => file('video', 1920, 1080, more)
const ig: Target = { id: 'ac_ig', platform: 'instagram', slots: ['11:30', '19:00'] }
const tt: Target = { id: 'ac_tt', platform: 'tiktok', slots: ['12:00', '20:00'] }
const fb: Target = { id: 'ac_fb', platform: 'facebook', slots: ['10:00'] }
const yt: Target = { id: 'ac_yt', platform: 'youtube', slots: [] }
const draft = (shared: Partial<Draft['shared']> = {}, targets = [ig, tt, fb]): Draft => ({ ...emptyDraft(), accountIds: targets.map((one) => one.id), shared: { ...emptyDraft().shared, ...shared } })

/* ---- Formats ---- */

test('the files choose the format', () => {
  const cases: [Platform, MediaItem[], string][] = [
    ['instagram', [photo()], 'feed'],
    ['instagram', [photo(), photo()], 'carousel'],
    ['instagram', [upright()], 'reel'],
    ['instagram', [photo(), upright()], 'carousel'],
    ['tiktok', [photo()], 'carousel'],
    ['tiktok', [upright()], 'video'],
    ['facebook', [], 'text'],
    ['facebook', [photo()], 'feed'],
    ['facebook', [photo(), photo(), photo()], 'carousel'],
    ['facebook', [upright()], 'reel'],
    ['facebook', [wide()], 'feed'],
    ['youtube', [upright()], 'short'],
    ['youtube', [wide()], 'video'],
    ['threads', [], 'text'],
    ['x', [photo(), photo()], 'feed'],
    ['shopee', [upright()], 'video'],
  ]
  for (const [platform, files, format] of cases) assert.equal(chooseFormat(platform, files), format, `${platform} with ${files.map((f) => f.kind).join('+') || 'nothing'}`)
})

test('a video that is too long for a reel goes where it fits', () => {
  assert.equal(chooseFormat('youtube', [upright()]), 'short')
  assert.equal(chooseFormat('youtube', [file('video', 720, 1280, { durationMs: 400_000 })]), 'video', 'a short has three minutes at most')
  assert.equal(chooseFormat('facebook', [file('video', 720, 1280, { durationMs: 200_000 })]), 'feed', 'a Facebook reel has 90 seconds at most')
})

test('every choice of the composer is a format of the network, and nothing chooses a story by itself', () => {
  for (const platform of PLATFORM_IDS)
    for (const files of [[], [photo()], [photo(), photo()], [upright()], [wide()], [photo(), upright()], [file('document')], Array.from({ length: 40 }, photo)]) {
      const format = chooseFormat(platform, files)
      assert.ok(PLATFORMS[platform].formats.some((f) => f.id === format), `${platform}: ${format}`)
      assert.notEqual(format, 'story')
    }
})

test('formats that do not fit say what they need', () => {
  const needs = (platform: Platform, files: MediaItem[]) => Object.fromEntries(formatChoices(platform, files).map((one) => [one.id, one.needs]))
  assert.deepEqual(needs('instagram', [photo()]), { feed: '', carousel: 'several', reel: 'video', story: '' })
  assert.deepEqual(needs('instagram', [upright()]), { feed: 'photo', carousel: 'several', reel: '', story: '' })
  assert.equal(needs('instagram', [photo(), photo()]).story, 'one')
  assert.equal(needs('facebook', [photo()]).text, 'none')
  assert.ok(formatChoices('instagram', []).every((one) => one.fits), 'without files everything is still possible')
})

test('photos have no place on YouTube, and that is one remark with one press', () => {
  assert.equal(canTake('youtube', [photo()]), false)
  assert.equal(canTake('youtube', [upright()]), true)
  assert.equal(canTake('instagram', [file('document')]), false)
  const [checked] = checkAll(draft({ media: [photo(), photo(), photo()], caption: 'Halo', title: 'Halo' }, [yt]), [yt], NOW)
  const found = gather([checked], 'media')
  assert.deepEqual(found.map((one) => one.issue.message), [ONLY_VIDEOS])
  assert.equal(fixFor(found[0].issue, checked.version)?.leave, true)
  const video = upright()
  const [mixed] = checkAll(draft({ media: [photo(), video], title: 'Halo' }, [yt]), [yt], NOW)
  assert.deepEqual(fixFor(gather([mixed], 'media')[0].issue, mixed.version)?.own?.media, [video])
})

/* ---- Shared and own ---- */

test('everything is shared until an account is adapted, and only that part becomes its own', () => {
  let one = draft({ caption: 'Untuk semua', media: [photo()] })
  one = adapt(one, ig, { caption: 'Untuk Instagram' }, NOW)
  assert.deepEqual(ownParts(one, ig.id), ['caption'])
  one = { ...one, shared: { ...one.shared, caption: 'Untuk semua, versi dua', firstComment: '#kopi' } }
  assert.equal(versionOf(one, ig, NOW).caption, 'Untuk Instagram')
  assert.equal(versionOf(one, ig, NOW).firstComment, '#kopi')
  assert.equal(versionOf(one, tt, NOW).caption, 'Untuk semua, versi dua')
  assert.equal(versionOf(one, tt, NOW).firstComment, '', 'TikTok has no first comment')
  one = shareAgain(one, ig.id, 'caption')
  assert.deepEqual(one.own, {})
  assert.equal(versionOf(one, ig, NOW).caption, 'Untuk semua, versi dua')
})

test('a part that ends up the same as the shared one is shared again', () => {
  const files = [photo(), photo()]
  let one = draft({ caption: 'Halo', media: files, when: at('2026-03-12', '19:00') })
  one = adapt(one, ig, { caption: 'Halo!', media: [...files].reverse(), format: 'story', when: at('2026-03-12', '11:30') }, NOW)
  assert.deepEqual(ownParts(one, ig.id), ['caption', 'media', 'format', 'when'])
  one = adapt(one, ig, { caption: 'Halo', media: [...files], format: 'carousel', when: at('2026-03-12', '19:00') }, NOW)
  assert.deepEqual(one.own, {})
})

test('back to shared keeps the tracking link, which was made for this account only', () => {
  let one = adapt(draft({ caption: 'Halo' }), fb, { caption: 'Hai', link: 'https://zerofoods.id/?mk=abc', linkId: 'li_1' }, NOW)
  assert.deepEqual(ownParts(one, fb.id), ['caption'], 'the link is no difference that anybody chose')
  one = shareAgain(one, fb.id)
  assert.deepEqual(one.own[fb.id], { link: 'https://zerofoods.id/?mk=abc', linkId: 'li_1' })
  assert.deepEqual(shareAgain(one, fb.id, 'link').own, {})
})

test('other files take back a format that no longer fits', () => {
  let one = adapt(draft({ media: [photo()] }), ig, { format: 'story' }, NOW)
  one = setMedia(one, [photo(), photo()], [ig, tt, fb])
  assert.equal(versionOf(one, ig, NOW).format, 'carousel')
  one = setMedia(adapt(one, ig, { format: 'carousel' }, NOW), [upright()], [ig, tt, fb])
  assert.equal(versionOf(one, ig, NOW).format, 'reel')
})

/* ---- Time ---- */

test('a new day starts at the first usual time that is free', () => {
  assert.equal(startMoment('2026-03-12', [ig, tt], NOW), at('2026-03-12', '11:30'))
  assert.equal(startMoment('2026-03-12', [ig], NOW, [at('2026-03-12', '11:30')]), at('2026-03-12', '19:00'))
  const busy = [at('2026-03-12', '11:30'), at('2026-03-12', '19:00')]
  assert.equal(startMoment('2026-03-12', [ig], NOW, busy), at('2026-03-12', '13:30'), 'all usual times are taken, so the next moment with room around it')
  assert.equal(startMoment('2026-03-12', [yt, ig], NOW), at('2026-03-12', '11:30'), 'an account without usual times does not count')
  assert.equal(startMoment('2026-03-12', [], NOW), at('2026-03-12', '19:00'))
  assert.equal(startMoment('2026-03-09', [ig], NOW), null, 'yesterday gives no date')
})

test('late in the day a new post gets a time that has not passed', () => {
  assert.equal(startMoment('2026-03-10', [ig], at('2026-03-10', '12:00')), at('2026-03-10', '19:00'))
  assert.equal(startMoment('2026-03-10', [ig], at('2026-03-10', '20:10')), at('2026-03-10', '20:30'))
  assert.equal(startMoment('2026-03-10', [ig], at('2026-03-10', '23:50')), at('2026-03-11', '11:30'))
})

test('each account can go out at its own usual time', () => {
  const one = { ...draft({ when: at('2026-03-12', '18:00'), caption: 'Halo' }), usual: true }
  assert.deepEqual([ig, tt, fb].map((target) => clockOf(versionOf(one, target, NOW).when!)), ['19:00', '20:00', '10:00'])
  assert.equal(versionOf(one, yt, NOW).when, at('2026-03-12', '18:00'), 'without usual times it is the chosen one')
  const own = adapt(one, fb, { when: at('2026-03-13', '09:00') }, NOW)
  assert.equal(versionOf(own, fb, NOW).when, at('2026-03-13', '09:00'))
  assert.equal(usualMoment('2026-03-10', ['07:00'], NOW), null)
})

/* ---- Links ---- */

test('a link stands where people can tap it', () => {
  const place = (platform: Platform, format: string, files: unknown[]) => linkPlace({ platform, format: format as any, media: files })
  assert.equal(place('facebook', 'feed', [1]), 'caption')
  assert.equal(place('facebook', 'text', []), 'card')
  assert.equal(place('facebook', 'story', [1]), 'none')
  assert.equal(place('instagram', 'feed', [1]), 'bio')
  assert.equal(place('tiktok', 'video', [1]), 'bio')
  assert.equal(place('youtube', 'video', [1]), 'caption')
  assert.equal(place('youtube', 'short', [1]), 'bio')
  assert.equal(place('x', 'text', []), 'caption')
  assert.equal(place('shopee', 'video', [1]), 'product')
})

test('the link under a caption counts, is saved once and comes off again for writing', () => {
  const link = 'https://zerofoods.id/?mk=abc123'
  const version = versionOf(draft({ caption: 'Coba sekarang\n', link, media: [photo()] }), fb, NOW)
  assert.equal(asRead(version).caption, `Coba sekarang\n\n${link}`)
  assert.equal(countOf(version).length, `Coba sekarang\n\n${link}`.length)
  assert.equal(asRead(asRead(version)).caption, asRead(version).caption)
  assert.equal(asRead({ ...version, caption: `Pesan di ${link} ya` }).caption, `Pesan di ${link} ya`, 'somebody already put it into the text')
  assert.equal(asRead({ ...version, platform: 'instagram' }).caption, 'Coba sekarang\n')
  assert.equal(bodyOf(version).caption, `Coba sekarang\n\n${link}`)
  assert.equal(bodyOf(version).link, link)
})

test('a broken link stops even a draft, and is not shouted at while somebody types', () => {
  const [checked] = checkAll(draft({ caption: 'Halo', link: 'zerofoods' }, [fb]), [fb], NOW)
  const [issue] = blocks(checked.issues)
  assert.equal(issue.message, BAD_LINK)
  assert.ok(isHard(issue) && isMissing(issue, checked.version))
  assert.equal(spotOf(issue), 'link')
})

test('the tracking link of this very account comes first, and one that is switched off never', () => {
  const link = (id: string, more: Partial<TrackLink>) => ({ id, active: true, accountId: null, platform: '', placement: 'post', url: `https://zerofoods.id/?mk=${id}`, ...more }) as TrackLink
  const version = { accountId: ig.id, platform: ig.platform, format: 'feed' as const }
  const links = [link('a', { platform: 'instagram' }), link('b', { accountId: ig.id, platform: 'instagram', placement: 'live' }), link('c', { accountId: ig.id, platform: 'instagram', placement: 'bio' }), link('d', { accountId: 'other', platform: 'instagram', placement: 'bio' })]
  assert.equal(linkFor(version, links)?.id, 'c')
  assert.equal(linkFor(version, links.map((one) => ({ ...one, active: one.id !== 'c' })))?.id, 'b')
  assert.equal(linkFor(version, [links[3]]), null)
  assert.equal(placementFor(version), 'bio')
  assert.equal(placementFor({ platform: 'facebook', format: 'feed' }), 'post')
  assert.equal(placementFor({ platform: 'instagram', format: 'story' }), 'story')
})

/* ---- Checks ---- */

test('every check of the server has a place in the form', () => {
  const messages = new Map<string, string>()
  const long = '**Kopi** ' + 'a'.repeat(70_000)
  const everything = [
    [], [photo()], [photo(), photo()], Array.from({ length: 40 }, photo), [upright()], [wide()], [file('document')], [photo(), upright()],
    [file('image', 300, 300, { bytes: 60_000_000 })], [file('image', 100, 4000)], [file('image', 4000, 100)], [file('video', 720, 1280, { durationMs: 100 })], [file('video', 720, 1280, { durationMs: 90_000_000, codec: 'hvc1' })],
  ]
  for (const platform of PLATFORM_IDS)
    for (const format of [...PLATFORMS[platform].formats.map((f) => f.id), 'nonsense' as any])
      for (const files of everything)
        for (const caption of ['', long, '<https://zerofoods.id> ' + '#a1 '.repeat(40)])
          for (const issue of issuesOf(platform, { format, title: caption, caption, firstComment: long, link: 'https://zerofoods.id', media: files })) messages.set(issue.message, spotOf(issue))
  assert.ok(messages.size > 30, `only ${messages.size} kinds of remarks were seen`)
  for (const [message, spot] of messages) if (spot === 'media') assert.match(message, /photo|video|file|fit|slide/i, `“${message}” shows under the files`)
})

test('what a network leaves out or refuses is said before anybody approves it', () => {
  const say = (platform: Platform, format: string, media: MediaItem[], more: object = {}) =>
    issuesOf(platform, { format: format as any, title: 'Judul', caption: 'Halo', firstComment: '', link: '', media, ...more }).map((issue) => `${issue.level}: ${issue.message}`)
  const comment = { firstComment: 'Resep lengkap ada di profil.' }
  const noComment = 'warn: {platform} has no first comment for this format, so it is left out.'
  for (const [platform, format, media] of [['facebook', 'reel', upright()], ['facebook', 'story', photo()], ['instagram', 'story', photo()]] as const) assert.ok(say(platform, format, [media], comment).includes(noComment), `${platform} ${format}`)
  for (const [platform, format, media] of [['facebook', 'feed', photo()], ['instagram', 'reel', upright()]] as const) assert.deepEqual(say(platform, format, [media], comment), [], `${platform} ${format}`)
  const link = { link: 'https://zerofoods.id/go/mn4qve' }
  const noLink = 'warn: The link does not go out with this post. Put it in the bio, where people can tap it.'
  for (const [platform, format, media] of [['instagram', 'feed', photo()], ['tiktok', 'video', upright()], ['youtube', 'short', upright()], ['facebook', 'story', photo()]] as const) assert.ok(say(platform, format, [media], link).includes(noLink), `${platform} ${format}`)
  for (const [platform, format, media] of [['facebook', 'feed', [photo()]], ['threads', 'text', []], ['youtube', 'video', [wide()]]] as const) assert.deepEqual(say(platform, format, [...media], link), [], `${platform} ${format}`)

  // Instagram refuses these shapes, and Facebook only cuts them.
  assert.deepEqual(say('instagram', 'feed', [file('image', 1080, 1440)]), ['block: Photo {n} is too tall for {platform}. Crop it to 4:5.'])
  assert.deepEqual(say('instagram', 'carousel', [photo(), file('image', 2400, 1000)]).filter((one) => one.startsWith('block')), ['block: Photo {n} is too wide for {platform}. Crop it to 1.91:1.'])
  assert.deepEqual(say('facebook', 'feed', [file('image', 1080, 1440)]), [])

  const large = 'block: File {n} is too large for {platform}. The limit is {mb} MB.'
  assert.deepEqual(say('tiktok', 'carousel', [file('image', 1080, 1920, { bytes: 12_000_000 })]), [large])
  assert.deepEqual(say('instagram', 'reel', [file('video', 1080, 1920, { bytes: 320_000_000 })]), [large])
  assert.deepEqual(say('linkedin', 'feed', [file('document', 1080, 1080, { bytes: 110_000_000 })]), [large])

  const often = 'warn: Video {n} is saved as HEVC, like iPhones do, and that often fails. Export it as H.264 to be sure.'
  assert.deepEqual(['hvc1', 'avc1', null].map((codec) => say('instagram', 'reel', [file('video', 720, 1280, { codec })])), [[often], [], []])
})

test('the same remark for several accounts is one remark, and what is only missing stays quiet', () => {
  const checked = checkAll(draft({ media: [] }, [ig, tt, yt]), [ig, tt, yt], NOW)
  assert.deepEqual(gather(checked, 'media').map((one) => one.targets.length), [3])
  assert.deepEqual(gather(checked, 'media', true), [])
  assert.deepEqual(gather(checked, 'title', true), [])
  const late = checkAll(draft({ caption: 'Halo', when: NOW - HOUR }, [fb]), [fb], NOW)
  assert.equal(gather(late, 'when', true).length, 1)
})

test('one press solves what can be solved', () => {
  const files = Array.from({ length: 12 }, photo)
  const [many] = checkAll(draft({ media: files, caption: 'Halo' }, [ig]), [ig], NOW)
  const fix = fixFor(gather([many], 'media')[0].issue, many.version)!
  assert.equal(fix.own!.media!.length, 10)
  const solved = checkAll(adapt(draft({ media: files, caption: 'Halo' }, [ig]), ig, fix.own!, NOW), [ig], NOW)
  assert.deepEqual(blocks(solved[0].issues), [])
  const story = adapt(draft({ media: [photo(), photo()], caption: 'Halo' }, [ig]), ig, { format: 'story' }, NOW)
  const [wrong] = checkAll(story, [ig], NOW)
  assert.deepEqual(fixFor(gather([wrong], 'media')[0].issue, wrong.version), { label: 'Use {format} instead', vars: { format: 'Carousel' }, own: { format: undefined } })
})

test('a fix that everybody needs changes the shared files, and otherwise only the accounts with the problem', () => {
  const [one, pdf] = [photo(), file('document')]
  const mixed = draft({ media: [one, pdf], caption: 'Halo' }, [ig, tt])
  const [first] = gather(checkAll(mixed, [ig, tt], NOW), 'media')
  const fix = fixFor(first.issue, versionOf(mixed, ig, NOW))!
  const all = solved(mixed, [ig, tt], [ig, tt], fix, NOW)
  assert.deepEqual([all.shared.media, all.own], [[one], {}])
  const only = solved(mixed, [ig, tt], [ig], fix, NOW)
  assert.deepEqual([only.shared.media, only.own], [[one, pdf], { [ig.id]: { media: [one] } }])
  // TikTok already has files of its own, so the shared ones belong to Instagram alone.
  const own = adapt(mixed, tt, { media: [one] }, NOW)
  assert.deepEqual(solved(own, [ig, tt], [ig], fix, NOW).shared.media, [one])
  assert.deepEqual(solved(mixed, [ig, tt], [tt], { label: '', leave: true }, NOW).accountIds, [ig.id])
})

test('a title for YouTube comes from the first line', () => {
  assert.equal(titleFrom('#kopi #promo\nEs kopi susu tanpa gula #resep\nlanjut'), 'Es kopi susu tanpa gula')
  assert.equal(titleFrom(''), '')
  const long = titleFrom('kata '.repeat(40))
  assert.ok(long.length <= 100 && long.endsWith('kata'))
})

test('the accounts that somebody used last come first', () => {
  const list = [ig, tt, fb, yt]
  assert.deepEqual(byLastUse(list, ['ac_yt', 'ac_fb']).map((one) => one.id), ['ac_yt', 'ac_fb', 'ac_ig', 'ac_tt'])
  assert.deepEqual(byLastUse(list, []).map((one) => one.id), ['ac_ig', 'ac_tt', 'ac_fb', 'ac_yt'])
})

/* ---- Two people, and drafts in the browser ---- */

const shot = (more: Partial<Shot> = {}): Shot => ({ ...versionOf(draft({ caption: 'Awal', media: [photo()], when: at('2026-03-12', '19:00') }, [ig]), ig, NOW), campaignId: null, ...more })

test('two people change the same post and nobody loses a word', () => {
  const base = shot()
  const mine = { ...base, caption: 'Punya saya', campaignId: 'ca_1' }
  const theirs = { ...base, caption: 'Punya mereka', when: at('2026-03-13', '19:00') }
  const { merged, taken, clashes } = mergeTheirs(base, mine, theirs)
  assert.equal(merged.caption, 'Punya saya')
  assert.equal(merged.when, theirs.when)
  assert.equal(merged.campaignId, 'ca_1')
  assert.deepEqual([taken, clashes], [['when'], ['caption']])
  assert.deepEqual(mergeTheirs(base, { ...base, caption: 'Sama' }, { ...base, caption: 'Sama ' }).clashes, [], 'the same change is no clash')
  assert.deepEqual(versionOf(draftFrom(merged), ig, NOW), (({ campaignId, ...rest }) => rest)(merged))
})

test('my own words are no news when only the answer to them got lost', () => {
  const base = shot({ caption: 'Teh lemon' })
  const sent = { ...base, caption: 'Teh lemon dnigin', link: 'https://toko.test/teh' }
  const now = { ...sent, caption: 'Teh lemon dingin' }
  assert.deepEqual(mergeTheirs(base, now, sent, [sent]), { merged: now, taken: [], clashes: [] })
  assert.deepEqual(mergeTheirs(base, { ...base }, sent, [sent]), { merged: base, taken: [], clashes: [] }, 'what I took back again stays taken back')
  // Two answers got lost. Only the first press did something.
  assert.deepEqual(mergeTheirs(base, now, sent, [sent, now]).clashes, [])
  // Somebody else worked on what I sent.
  const theirs = { ...sent, caption: 'Teh lemon hangat', campaignId: 'ca_1' }
  assert.deepEqual(mergeTheirs(base, now, theirs, [sent]), { merged: { ...now, campaignId: 'ca_1' }, taken: ['campaignId'], clashes: ['caption'] })
})

test('how the server tidies a text is no news either', () => {
  const base = shot({ caption: 'Awal', title: '' })
  // As an iPhone can send it: the accent is a letter of its own, and there are two spaces in the title.
  const sent = { ...base, title: 'Menu  kafe\u0301 ', caption: 'Menu kafe\u0301 baru ' }
  const there = { ...sent, title: 'Menu kaf\u00e9', caption: 'Menu kaf\u00e9 baru ' }
  assert.deepEqual(changesOf(sent, there), [])
  assert.deepEqual(mergeTheirs(base, { ...sent, caption: 'Menu baru' }, there, [sent]).clashes, [])
  assert.deepEqual(changesOf(sent, { ...there, title: 'Menukafe' }), ['title'], 'another title is still another one')
})

test('a kept change remembers what was sent, and goes along when its post gives way', (t) => {
  const store = new Map<string, string>()
  Object.assign(globalThis, { localStorage: { getItem: (name: string) => store.get(name) ?? null, setItem: (name: string, value: string) => void store.set(name, value), removeItem: (name: string) => void store.delete(name) } })
  t.after(() => delete (globalThis as any).localStorage)
  const one = { id: 'k1', at: Date.now(), draft: draftFrom(shot({ caption: 'Sirup' })), postId: 'po_1', base: shot(), sent: [shot({ caption: 'Srup' })] }
  keep('us_putri', 'zero', one)
  assert.deepEqual(kept('us_putri', 'zero')[0].sent?.map((shot) => shot.caption), ['Srup'])
  assert.equal(carryKept('us_putri', 'zero', 'po_other', 'po_2'), false)
  assert.equal(carryKept('us_putri', 'zero', 'po_1', 'po_2'), true)
  assert.equal(carryKept('us_putri', 'zero', 'po_1', 'po_2'), false, 'once is enough')
  assert.deepEqual(kept('us_putri', 'zero').map(({ id, postId, draft }) => [id, postId, draft.shared.caption]), [['k1', 'po_2', 'Sirup']])
  // What an older version of the page kept, or somebody broke by hand, does no harm.
  store.set([...store.keys()][0], JSON.stringify([{ ...one, sent: 'x' }, { ...one, id: 'k2', sent: [null, {}] }]))
  assert.deepEqual(kept('us_putri', 'zero').map(({ sent }) => sent), [[], []])
})

test('saving says beforehand what it does to an approval', () => {
  const post = { status: 'approved', delivery: 'scheduled', approved: { by: { type: 'user', id: 'u', name: 'Dimas' }, at: 1, revision: 1 } } as any
  assert.deepEqual(outcomeOf(post, ['caption'], true), { losesApproval: true, takesBack: true, movesThere: false, suggests: false })
  assert.deepEqual(outcomeOf(post, ['when'], true), { losesApproval: false, takesBack: false, movesThere: true, suggests: false })
  assert.equal(outcomeOf(post, ['when'], false).suggests, true)
  assert.equal(outcomeOf({ ...post, delivery: 'none' }, ['campaignId'], false).losesApproval, false)
  assert.equal(isMaterial(['when', 'campaignId']), false)
})

test('a draft in the browser survives an older or damaged version', () => {
  const one = adapt(draft({ caption: 'Halo', media: [photo()], when: NOW + DAY }), ig, { caption: 'Hai', format: 'story' }, NOW)
  assert.deepEqual(readDraft(JSON.parse(JSON.stringify(one))), one)
  for (const broken of [null, 3, {}, { shared: {} }, { shared: null, accountIds: [] }]) assert.equal(readDraft(broken), null)
  assert.deepEqual(readDraft({ shared: { caption: 5, media: [{}] }, accountIds: ['a', 7] })!.shared, emptyDraft().shared)
  assert.equal(isBlank(emptyDraft()), true)
  assert.equal(isBlank(draft({ when: NOW, title: ' ' })), true, 'a date alone is nothing to keep')
  assert.equal(isBlank(one), false)
})

/* ---- Through the real service ---- */

let seed: Seed
let home: string
const zero = 'zero' as const
before(async () => {
  home = mkdtempSync(join(tmpdir(), 'zfm-composer-'))
  seed = await openSeed({ APP_MODE: 'test', APP_HOME: home })
})
after(() => rmSync(home, { recursive: true, force: true }))
const assets = (...names: string[]) => names.map((name) => toMedia(media.getAsset(seed.ctx(zero), seed.asset(zero, name))))
const accounts = (...platforms: Platform[]): Target[] => platforms.map((platform) => ({ id: seed.account(zero, platform), platform, slots: ['19:00'] }))

test('what the composer writes is what the service stores, and opening it again changes nothing', () => {
  const targets = accounts('instagram', 'facebook')
  const when = seed.now + 3 * DAY
  let one: Draft = { ...emptyDraft(), accountIds: targets.map((t) => t.id) }
  one = { ...one, shared: { ...one.shared, caption: 'Es kopi susu tanpa gula. #kopi', media: assets('zero-coffee', 'zero-fruit'), link: 'https://zerofoods.id/kopi', when } }
  one = adapt(one, targets[0], { firstComment: '#resep' }, seed.now)
  const checked = checkAll(one, targets, seed.now)
  const { ids } = posts.createPosts(seed.ctx(zero), { posts: checked.map(({ version }) => bodyOf(version)), submit: true })
  const [insta, face] = ids.map((id) => posts.getPost(seed.ctx(zero), id))
  assert.deepEqual([insta.status, insta.format, insta.firstComment, insta.caption], ['review', 'carousel', '#resep', 'Es kopi susu tanpa gula. #kopi'])
  assert.equal(face.caption, 'Es kopi susu tanpa gula. #kopi\n\nhttps://zerofoods.id/kopi')
  assert.equal(face.title, 'Es kopi susu tanpa gula. #kopi')
  const again = draftOf(face)
  assert.equal(again.shared.caption, 'Es kopi susu tanpa gula. #kopi', 'the link is not in the text that people write')
  const open: Shot = { ...versionOf(again, targets[1], seed.now), campaignId: null }
  assert.deepEqual(changesOf(open, open), [])
  assert.deepEqual(patchOf(open, open), {})
})

test('only what changed travels, and a new link also changes the text above it', async () => {
  const [face] = accounts('facebook')
  const { ids } = posts.createPosts(seed.ctx(zero), { posts: [bodyOf(versionOf({ ...emptyDraft(), accountIds: [face.id], shared: { ...emptyDraft().shared, caption: 'Halo', media: assets('zero-group'), link: 'https://zerofoods.id/satu' } }, face, seed.now))] })
  const before = posts.getPost(seed.ctx(zero), ids[0])
  const base: Shot = { ...versionOf(draftOf(before), face, seed.now), campaignId: null }
  assert.deepEqual(patchOf(base, { ...base, when: seed.now + DAY }), { scheduledAt: seed.now + DAY })
  const patch = patchOf(base, { ...base, link: 'https://zerofoods.id/dua' })
  assert.deepEqual(patch, { link: 'https://zerofoods.id/dua', caption: 'Halo\n\nhttps://zerofoods.id/dua' })
  const after = await posts.revisePost(seed.ctx(zero), before.id, { version: before.version, ...patch })
  assert.equal(after.caption, 'Halo\n\nhttps://zerofoods.id/dua')
  assert.deepEqual(patchOf({ ...base, link: '' }, { ...base, link: '', media: [] }), { media: [] })
})

test('the next try of the same draft takes the place of the one whose answer got lost', async () => {
  const [insta, face] = accounts('instagram', 'facebook')
  const press = (draft: string | undefined, caption: string, { submit = false, to = [insta, face], who = 'creator' as const as 'creator' | 'manager' } = {}) =>
    posts.createPosts(seed.ctx(zero, who), { draft, submit, posts: to.map((one) => ({ accountId: one.id, caption, media: assets('zero-coffee').map(({ assetId }) => ({ assetId, alt: '' })) })) }).ids
  const read = (id: string) => posts.getPost(seed.ctx(zero), id)
  const gone = (ids: string[]) => ids.map((id) => !!seed.app.db.get('SELECT deleted_at AS at FROM posts WHERE id=?', id)!.at)
  const drafts = () => seed.app.db.get<{ n: number }>('SELECT count(*) AS n FROM posts WHERE deleted_at IS NULL')!.n
  const before = drafts()

  // A corrected word, then one account less and the other button. The answers of the first two never came.
  const first = press('d-1', 'Beli 2 gratis 1 smapai Minggu')
  const second = press('d-1', 'Beli 2 gratis 1 sampai Minggu')
  assert.deepEqual([gone(first), gone(second)], [[true, true], [false, false]])
  const third = press('d-1', 'Beli 2 gratis 1 sampai Minggu', { submit: true, to: [face] })
  assert.deepEqual([gone(second), gone(third), drafts()], [[true, true], [false], before + 1])
  assert.deepEqual([read(third[0]).status, read(third[0]).caption], ['review', 'Beli 2 gratis 1 sampai Minggu'])
  // Whoever comes to one of them is led to the newest. The history says why it went, and it can be brought back like every deleted post.
  for (const id of [...first, ...second]) assert.throws(() => read(id), (problem: Problem) => problem.code === 'deleted' && problem.vars.next === third[0])
  const back = posts.restorePost(seed.ctx(zero), first[0])
  assert.deepEqual(back.events.map(({ kind, data }) => [kind, data]), [['restored', null], ['deleted', { next: second[0] }], ['created', null]])
  const gaveWay = activity(seed.ctx(zero, 'manager')).items.filter((one) => one.action === 'post.deleted')
  assert.deepEqual([gaveWay.length, gaveWay.every((one) => one.replaced)], [4, true], 'and the list of what everybody did says it too')

  // What cannot be made takes nothing away.
  assert.throws(() => press('d-1', '', { submit: true, to: [accounts('youtube')[0]] }), (problem: Problem) => problem.status === 422)
  assert.deepEqual(gone(third), [false])

  // Another draft, another person and no draft at all are other posts.
  const others = [press('d-2', 'Beli 2 gratis 1'), press('d-1', 'Beli 2 gratis 1', { who: 'manager' }), press(undefined, 'Beli 2 gratis 1')].flat()
  assert.deepEqual([gone(third), gone(others)], [[false], others.map(() => false)])
})

test('what somebody did something with stays, and nothing is made beside it', async () => {
  const [insta, face] = accounts('instagram', 'facebook')
  let n = 0
  const press = (draft: string, caption = 'Teh lemon') =>
    posts.createPosts(seed.ctx(zero, 'creator'), { draft, submit: true, posts: [insta, face].map((one) => ({ accountId: one.id, caption, media: assets('zero-fruit').map(({ assetId }) => ({ assetId, alt: '' })) })) }).ids
  const post = (id: string) => ({ version: posts.getPost(seed.ctx(zero), id).version, revision: 1 })
  const did: [what: string, (id: string) => unknown][] = [
    ['changed', (id) => posts.revisePost(seed.ctx(zero, 'manager'), id, { ...post(id), caption: 'Teh lemon dingin' })],
    ['approved', (id) => posts.approvePost(seed.ctx(zero, 'approver'), id, post(id))],
    ['sent back', (id) => posts.sendBackPost(seed.ctx(zero, 'approver'), id, { ...post(id), note: 'Fotonya gelap' })],
    ['moved', (id) => posts.movePost(seed.ctx(zero, 'creator'), id, { ...post(id), scheduledAt: seed.now + 5 * DAY })],
    ['deleted', (id) => posts.removePost(seed.ctx(zero, 'manager'), id, post(id))],
    ['deleted and brought back', async (id) => (await posts.removePost(seed.ctx(zero, 'manager'), id, post(id)), posts.restorePost(seed.ctx(zero), id))],
    ['copied to another account', (id) => posts.copyPost(seed.ctx(zero, 'manager'), id, { accountIds: [accounts('youtube')[0].id], sameSet: true })],
  ]
  for (const [what, act] of did) {
    const draft = `touched-${++n}`
    const [first, second] = press(draft)
    await act(second)
    const count = () => seed.app.db.get<{ n: number }>('SELECT count(*) AS n FROM posts')!.n
    const before = count()
    assert.throws(
      () => press(draft, 'Teh lemon segar'),
      (problem: Problem) => {
        assert.deepEqual([problem.status, problem.code], [409, 'arrived'], what)
        // The form leads to the one that somebody worked on. When that one is gone, the other one is still there.
        assert.equal(problem.vars.post, what === 'deleted' || what === 'copied to another account' ? first : second, what)
        return true
      },
    )
    assert.equal(count(), before, what)
    assert.equal(posts.getPost(seed.ctx(zero), first).version, 1, `${what}: the other one stays as it is`)
  }
  const ids = press('all-gone')
  for (const id of ids) await posts.removePost(seed.ctx(zero, 'creator'), id, post(id))
  assert.throws(() => press('all-gone', 'Teh lemon segar'), (problem: Problem) => problem.code === 'arrived' && ids.includes(String(problem.vars.post)), 'its page brings it back')
})

test('a name that came from the first line follows it, and a chosen one stays', async () => {
  const [face] = accounts('facebook')
  const write = (title: string) => {
    const { ids } = posts.createPosts(seed.ctx(zero), { posts: [{ ...bodyOf(versionOf({ ...emptyDraft(), accountIds: [face.id], shared: { ...emptyDraft().shared, caption: 'Baris pertama\nlanjutannya' } }, face, seed.now)), ...(title ? { title } : {}) }] })
    return posts.getPost(seed.ctx(zero), ids[0])
  }
  const change = async (post: ReturnType<typeof write>) => {
    const base: Shot = { ...versionOf(draftOf(post), face, seed.now), campaignId: null }
    return (await posts.revisePost(seed.ctx(zero), post.id, { version: post.version, ...patchOf(base, { ...base, caption: 'Baris baru\nlanjutannya' }, post.title) })).title
  }
  assert.equal(await change(write('')), 'Baris baru')
  assert.equal(await change(write('Nama pilihan')), 'Nama pilihan')
  assert.equal(await change(write('**Nama** dari Claude')), 'Nama dari Claude', 'nobody can change it here, so it loses its marks with the text')
})

test('the library filters by kind, tag, use and age, and says on which networks a file is', () => {
  seedLibrary(seed)
  const ctx = seed.ctx(zero)
  const all = media.listAssets(ctx, {})
  assert.ok(all.items.length >= 10)
  assert.ok(all.items.every((one) => one.title && one.alt && one.tags.length), 'the demo gives every file a name, a description and tags')
  assert.ok(media.listAssets(ctx, { kind: 'video' }).items.every((one) => one.kind === 'video'))
  const [top] = media.listTags(ctx)
  assert.equal(media.listAssets(ctx, { tag: top.tag }).items.length, top.n)
  const used = all.items.filter((one) => one.uses)
  assert.ok(used.length >= 3)
  assert.ok(used.every((one) => one.platforms!.length > 0))
  const unused = media.listAssets(ctx, { unused: true }).items
  assert.equal(unused.length + used.length, all.items.length)
  assert.ok(unused.every((one) => !one.uses))
  // Page by page gives every file exactly once.
  const seen: string[] = []
  for (let page = media.listAssets(ctx, { limit: 4 }); ; page = media.listAssets(ctx, { limit: 4, before: page.items.at(-1)!.createdAt, beforeId: page.items.at(-1)!.id })) {
    seen.push(...page.items.map((one) => one.id))
    if (!page.more) break
  }
  assert.deepEqual(seen, all.items.map((one) => one.id))
  assert.deepEqual(media.listTags(seed.ctx('zfit')).some((one) => one.tag === 'kopi'), false, 'another brand has its own tags')
})

test('a file in a planned post cannot leave the library', () => {
  const ctx = seed.ctx(zero)
  const used = media.listAssets(ctx, {}).items.find((one) => one.uses)!
  assert.throws(() => media.changeAsset(ctx, used.id, { archived: true }), (error: Problem) => error.status === 409)
  const free = media.listAssets(ctx, { unused: true }).items[0]
  media.changeAsset(ctx, free.id, { archived: true })
  assert.equal(media.listAssets(ctx, {}).items.some((one) => one.id === free.id), false)
  assert.equal(media.listAssets(ctx, { archived: true }).items.some((one) => one.id === free.id), true)
  media.changeAsset(ctx, free.id, { archived: false })
  assert.equal(media.listAssets(ctx, {}).items.some((one) => one.id === free.id), true)
})

/* ---- What a network asks besides text and files ---- */

const EVERY = { aiGenerated: true, paidPartnership: true, ownBusiness: true, shareToFeed: false, coverMs: 3000, privacy: 'unlisted', category: '22', madeForKids: true, notifySubscribers: false, topic: ' Kopi   pagi ' }

test('a post keeps only the options that its network has and that change something', () => {
  const video = [file('video', 1080, 1920)]
  const keep = (platform: Platform, format: Shot['format'], media = video, options: Record<string, unknown> = EVERY) => tidyOptions({ platform, format, media }, options)
  assert.deepEqual(keep('instagram', 'reel'), { coverMs: 3000, shareToFeed: false, aiGenerated: true })
  assert.deepEqual(keep('instagram', 'story'), { aiGenerated: true })
  assert.deepEqual(keep('instagram', 'feed', [file('image')]), { aiGenerated: true })
  // Somebody paid for it, so the weaker label goes.
  assert.deepEqual(keep('tiktok', 'video'), { coverMs: 3000, paidPartnership: true, aiGenerated: true })
  assert.deepEqual(keep('youtube', 'short'), { privacy: 'unlisted', category: '22', notifySubscribers: false, madeForKids: true, aiGenerated: true })
  assert.deepEqual(keep('threads', 'feed'), { topic: 'Kopi pagi' })
  assert.deepEqual(keep('facebook', 'reel'), {})
  // What the network does by itself is no choice, so an approval does not see it as a change.
  assert.deepEqual(keep('youtube', 'short', video, { privacy: 'public', category: '26', madeForKids: false, notifySubscribers: true, aiGenerated: false }), {})
  assert.deepEqual(keep('instagram', 'reel', video, { shareToFeed: true, coverMs: 0 }), {})
  // Nonsense from outside, and a cover behind the end of a shorter video.
  assert.deepEqual(keep('youtube', 'short', video, { privacy: 'secret', category: '<b>', madeForKids: 'yes', location: 'Jakarta' }), {})
  assert.deepEqual(keep('tiktok', 'video', [file('video', 1080, 1920, { durationMs: 2000 })]), { paidPartnership: true, aiGenerated: true })
})

test('every option has words in both languages', () => {
  const all = [{ ...EVERY, privacy: 'unlisted' as const }, { privacy: 'private' as const }].flatMap((options) => optionWords(options))
  for (const text of [...all.map(([words]) => words), ...Object.values(CATEGORIES)]) assert.ok(indonesian[text], text)
  assert.equal(all.length, 11)
  // Nothing that a person can choose is missing from the words.
  const shown = new Set((['instagram', 'tiktok', 'youtube', 'threads', 'x'] as const).flatMap((platform) => optionsOf({ platform, format: 'reel', media: [{ kind: 'video' }] })))
  for (const name of shown) assert.ok(optionWords({ [name]: EVERY[name] }).length === 1, name)
})

test('options belong to one account, travel to the server and come back when somebody changes the post', () => {
  const reel = file('video', 1080, 1920)
  let draft: Draft = { ...emptyDraft(), accountIds: ['ac_ig', 'ac_yt'] }
  draft = { ...draft, shared: { ...draft.shared, media: [reel], caption: 'Kopi', title: 'Kopi' } }
  const ig: Target = { id: 'ac_ig', platform: 'instagram', slots: [] }
  const yt: Target = { id: 'ac_yt', platform: 'youtube', slots: [] }
  draft = adapt(draft, ig, { options: { aiGenerated: true } }, NOW)
  assert.deepEqual(versionOf(draft, ig, NOW).options, { aiGenerated: true })
  assert.deepEqual(versionOf(draft, yt, NOW).options, {})
  assert.deepEqual(bodyOf(versionOf(draft, ig, NOW)).options, { aiGenerated: true })
  assert.equal('options' in bodyOf(versionOf(draft, yt, NOW)), false)
  // They are no difference of the text, and going back to the shared text leaves them alone.
  assert.deepEqual(ownParts(draft, 'ac_ig'), [])
  assert.deepEqual(versionOf(shareAgain(adapt(draft, ig, { caption: 'Lain' }, NOW), 'ac_ig'), ig, NOW).options, { aiGenerated: true })
  assert.equal(adapt(draft, ig, { options: {} }, NOW).own.ac_ig, undefined)
  assert.deepEqual(readDraft(JSON.parse(JSON.stringify(draft)))?.own.ac_ig.options, { aiGenerated: true })

  const before: Shot = { ...versionOf(draft, ig, NOW), campaignId: null }
  const after: Shot = { ...before, options: { aiGenerated: true, shareToFeed: false } }
  assert.deepEqual(changesOf(before, after), ['options'])
  assert.equal(isMaterial(['options']), true)
  assert.deepEqual(patchOf(before, after), { options: { aiGenerated: true, shareToFeed: false } })
  assert.deepEqual(patchOf(before, { ...before, options: {} }), { options: {} })
  assert.deepEqual(versionOf(draftFrom(after), ig, NOW).options, after.options)
  // Two people: the other one only touched the caption, so my option stays.
  assert.deepEqual(mergeTheirs(before, after, { ...before, caption: 'Teks lain' }).merged.options, after.options)
  assert.deepEqual(mergeTheirs(before, after, { ...before, options: {} }).clashes, ['options'])
})

test('a post is named after its first line, without half an emoji at the end', () => {
  assert.equal(autoName('Kopi pagi\nTanpa gula'), 'Kopi pagi')
  assert.equal(autoName('a'.repeat(79) + '🍓🍓'), 'a'.repeat(79) + '🍓')
})
