import type { IconName } from '../../ui/icons.tsx'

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
  live: ['live', 'a live stream'], metric: ['analytics', 'a metric'], view: ['analytics', 'a view'], connection: ['connections', 'a connection'], agent: ['bot', 'an app'], user: ['person', 'an account'], team: ['team', 'the team'], cost: ['profit', 'a cost'], allocation: ['profit', 'an allocation'], brand: ['settings', 'the brand'],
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
