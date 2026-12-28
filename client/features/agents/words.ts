import type { IconName } from '../../ui/icons.tsx'
import type { Platform } from '../../../shared/platforms.ts'
import { exactWords } from '../connections/words.ts'

/** What happened, in words. The key is what the server writes into its log. */
const DONE: Record<string, [IconName, string]> = {
  'post.created': ['edit', 'Wrote a draft'],
  'post.submitted': ['send', 'Sent a post to review'],
  'post.revised': ['edit', 'Changed a post'],
  'post.approved': ['check', 'Approved a post'],
  'post.sent-back': ['undo', 'Sent a post back'],
  'post.held': ['hold', 'Put a post on hold'],
  'post.released': ['play', 'Took a post off hold'],
  'post.moved': ['clock', 'Moved a post'],
  'post.time-proposed': ['clock', 'Suggested another time'],
  'post.deleted': ['trash', 'Deleted a post'],
  'post.restored': ['undo', 'Brought a post back'],
  'post.publish-asked': ['send', 'Pressed Publish'],
  'post.schedule-asked': ['clock', 'Scheduled a post'],
  'post.auto-scheduled': ['clock', 'Scheduled an approved post'],
  'post.taken-back': ['undo', 'Took a scheduled post back'],
  'post.not-published': ['alert', 'A post did not go out'],
  'post.marked-posted': ['check', 'Said that a post is live'],
  'post.mark-removed': ['undo', 'Said that a post is not online after all'],
  'post.words-seen': ['eye', 'Saw that a post went out with other words'],
  'post.decision-undone': ['undo', 'Undid a decision'],
  'campaign.created': ['campaigns', 'Made a campaign'],
  'campaign.changed': ['campaigns', 'Changed a campaign'],
  'campaign.paused': ['campaigns', 'Paused a campaign'],
  'campaign.resumed': ['campaigns', 'Continued a campaign'],
  'campaign.archived': ['campaigns', 'Put a campaign away'],
  'campaign.restored': ['campaigns', 'Brought a campaign back'],
  'link.created': ['link', 'Made a tracking link'],
  'link.changed': ['link', 'Changed a tracking link'],
  'link.on': ['link', 'Turned a tracking link on'],
  'link.off': ['link', 'Turned a tracking link off'],
  'link.deleted': ['link', 'Deleted a tracking link'],
  'page.created': ['pages', 'Started a page'],
  'page.revised': ['pages', 'Changed a page'],
  'page.submitted': ['send', 'Sent a page to review'],
  'page.approved': ['check', 'Approved a page'],
  'page.sent-back': ['undo', 'Sent a page back'],
  'page.published': ['pages', 'Published a page'],
  'page.unpublished': ['pages', 'Took a page offline'],
  'page.rolled-back': ['undo', 'Went back to an older version of a page'],
  'page.archived': ['pages', 'Put a page away'],
  'page.restored': ['pages', 'Brought a page back'],
  'page.preview-renewed': ['eye', 'Made a new preview link'],
  'live.planned': ['live', 'Planned a live stream'],
  'live.changed': ['live', 'Changed a live stream'],
  'live.moved': ['clock', 'Moved a live stream'],
  'live.sent-again': ['cloud', 'Sent the plan of a live stream to the platform again'],
  'live.cancelled': ['live', 'Cancelled a live stream'],
  'live.make': ['live', 'Made a live stream at the platform'],
  'live.start': ['live', 'Pressed Go live'],
  'live.end': ['live', 'Pressed End'],
  'live.on-air': ['live', 'Went live'],
  'live.over': ['live', 'Ended a live stream'],
  'live.clock-started': ['clock', 'Started the clock of a live stream'],
  'live.clock-ended': ['clock', 'Stopped the clock of a live stream'],
  'live.key-shown': ['key', 'Looked at the stream key'],
  'live.results': ['live', 'Wrote down the results of a live stream'],
  'metric.added': ['analytics', 'Made a metric'],
  'metric.archived': ['analytics', 'Put a metric away'],
  'metric.restored': ['analytics', 'Brought a metric back'],
  'metrics.typed': ['analytics', 'Typed in numbers'],
  'metrics.typed_undone': ['refresh', 'Took back typed numbers'],
  'metrics.imported': ['upload', 'Imported numbers'],
  'metrics.import_undone': ['refresh', 'Took back an import'],
  'metrics.exported': ['download', 'Exported numbers'],
  'profit.exported': ['download', 'Exported sales and costs'],
  'order.credit': ['profit', 'Gave an order to a campaign'],
  'order.credit-undo': ['profit', 'Took an order out of a campaign'],
  'connection.added': ['connections', 'Connected a service'],
  'connection.changed': ['connections', 'Changed a connection'],
  'connection.renewed': ['connections', 'Renewed a connection'],
  'connection.key-replaced': ['key', 'Replaced the key of a connection'],
  'connection.trouble': ['alert', 'A connection stopped working'],
  'connection.removed': ['connections', 'Removed a connection'],
  'account.linked': ['connections', 'Linked an account for publishing'],
  'account.unlinked': ['connections', 'Unlinked an account'],
  'asset.added': ['image', 'Added a file'],
  'asset.changed': ['image', 'Changed the details of a file'],
  'asset.archived': ['image', 'Put a file away'],
  'account.added': ['connections', 'Added an account'],
  'account.changed': ['connections', 'Changed an account'],
  'account.removed': ['connections', 'Removed an account'],
  'account.auto-on': ['play', 'Turned automatic publishing on'],
  'account.auto-off': ['pause', 'Turned automatic publishing off'],
  'team.added': ['team', 'Added somebody to the team'],
  'team.changed': ['team', 'Changed what somebody may do'],
  'team.removed': ['team', 'Removed somebody from the team'],
  'team.join-link': ['link', 'Made a link to join'],
  'team.reset-link': ['link', 'Made a link for a new password'],
  'user.joined': ['person', 'Joined the team'],
  'agent.connected': ['plug', 'Connected an app'],
  'agent.reduced': ['lock', 'Gave an app fewer rights'],
  'agent.ended': ['plug', 'Disconnected an app'],
  'agent.replaced': ['plug', 'Replaced an older connection'],
  'agent.stopped': ['shield', 'Stopped an app, because its key was used twice'],
  'brand.voice': ['comment', 'Changed the brand voice'],
}
const VERBS: Record<string, string> = {
  created: 'Made {thing}', added: 'Added {thing}', changed: 'Changed {thing}', updated: 'Changed {thing}', edited: 'Changed {thing}', revised: 'Changed {thing}', saved: 'Changed {thing}', renamed: 'Renamed {thing}', moved: 'Moved {thing}',
  approved: 'Approved {thing}', submitted: 'Sent {thing} to review', 'sent-back': 'Sent {thing} back', published: 'Published {thing}', unpublished: 'Took {thing} offline', scheduled: 'Scheduled {thing}', planned: 'Planned {thing}',
  deleted: 'Deleted {thing}', removed: 'Removed {thing}', archived: 'Put {thing} away', restored: 'Brought {thing} back', connected: 'Connected {thing}', disconnected: 'Disconnected {thing}', started: 'Started {thing}', ended: 'Ended {thing}', finished: 'Finished {thing}',
}
const NOUNS: Record<string, [IconName, string]> = {
  post: ['calendar', 'a post'], asset: ['image', 'a file'], account: ['connections', 'an account'], campaign: ['campaigns', 'a campaign'], link: ['link', 'a tracking link'], page: ['pages', 'a page'], article: ['pages', 'an article'], landing: ['pages', 'a landing page'],
  live: ['live', 'a live stream'], stream: ['live', 'a live stream'], order: ['profit', 'an order'], metric: ['analytics', 'a metric'], view: ['analytics', 'a view'], connection: ['connections', 'a connection'], agent: ['bot', 'an app'], user: ['person', 'an account'], team: ['team', 'the team'], cost: ['profit', 'a cost'], allocation: ['profit', 'an allocation'], brand: ['settings', 'the brand'],
}

type Say = (text: string, vars?: Record<string, string>) => string
/** Other parts add their own actions. One without a sentence of its own is put together from its two halves, and is never shown as a code. */
export function sayDone(action: string, t: Say): { icon: IconName; text: string } {
  const known = DONE[action]
  if (known) return { icon: known[0], text: t(known[1]) }
  const [kind, verb = ''] = action.split('.')
  const noun = NOUNS[kind] ?? NOUNS[kind.replace(/s$/, '')]
  if (!noun) return { icon: 'history', text: t('Changed something') }
  return { icon: noun[0], text: t(VERBS[verb] ?? 'Worked on {thing}', { thing: t(noun[1]) }) }
}

/** The line below: what a person wrote, or why something failed. The log also keeps keys and formulas as notes, and those say nothing to a reader. */
export const noteOf = ({ action, note, delivery }: { action: string; note: string; delivery?: { code: string; platform: Platform } }): { said?: string; why?: string } =>
  !note ? {} : delivery ? { why: exactWords(note, delivery.code, delivery.platform) } : /^(?:post|page|order)\./.test(action) ? { said: note } : {}
