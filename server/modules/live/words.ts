/**
 * Everything that can go wrong with a live or a connection, in words that say what to do. The codes are stored; the sentences are
 * translation keys. {platform} is filled in.
 */
export type Fix = '' | 'connect' | 'look' | 'create' | 'studio'
export const TROUBLE: Record<string, { text: string; fix: Fix }> = {
  'unsure-create': { text: 'We do not know yet whether {platform} made this live. We look it up first, so that it never appears twice.', fix: 'look' },
  'maybe-hidden': { text: 'Facebook did not answer. If it made a hidden preview, nobody can see it, and Facebook removes it by itself. You can try again.', fix: 'create' },
  'not-made': { text: '{platform} did not make the live. You can try again.', fix: 'create' },
  'unsure-start': { text: '{platform} did not answer. We keep looking whether the live is on air.', fix: 'look' },
  'unsure-end': { text: '{platform} did not answer. The live may still be on air. We keep looking.', fix: 'look' },
  'slow-start': { text: '{platform} has not confirmed that the live is on air. Look there, too.', fix: 'studio' },
  'slow-end': { text: '{platform} has not confirmed that the live is over. Look there, too.', fix: 'studio' },
  'not-on-air': { text: 'Facebook has not put the live on air. Open Live Producer and press “Go live” there.', fix: 'studio' },
  armed: { text: 'Facebook puts the live on air as soon as the picture arrives. It does not arrive now, so check OBS.', fix: '' },
  'no-picture': { text: 'No picture arrives any more. Check OBS and the internet.', fix: '' },
  gone: { text: '{platform} no longer has this live. Make it again.', fix: 'create' },
  expired: { text: 'The address from Facebook has expired. Make the live again to get a new one.', fix: 'create' },
  revoked: { text: '{platform} has taken this live down. You can read why there.', fix: 'studio' },
  'never-live': { text: 'This live was closed at {platform} without ever being on air.', fix: '' },
  connection: { text: 'The connection to {platform} has ended. Connect it again.', fix: 'connect' },
  key: { text: 'The connection to {platform} has ended. Connect it again.', fix: 'connect' },
  rights: { text: 'We may not go live on this account. Connect it again and leave every permission switched on.', fix: 'connect' },
  'live-off': { text: 'Live streaming is switched off for this channel. Switch it on in YouTube Studio. The first time this can take 24 hours.', fix: 'studio' },
  blocked: { text: 'YouTube has blocked live streaming for this channel. YouTube Studio says why and until when.', fix: 'studio' },
  young: { text: 'Facebook only lets a Page go live when it is at least 60 days old.', fix: '' },
  followers: { text: 'Facebook only lets a Page go live when it has at least 100 followers.', fix: '' },
  quota: { text: 'The daily limit of YouTube is used up. It starts again at about 15:00.', fix: '' },
  busy: { text: '{platform} is busy. Try again in a few minutes.', fix: '' },
  'too-many': { text: 'Too many lives run on this channel at the same time. End another one first.', fix: '' },
  title: { text: '{platform} does not accept this title. Use other words, without < and >.', fix: '' },
  time: { text: '{platform} does not accept this time. Choose a later one.', fix: '' },
  offline: { text: '{platform} cannot be reached from this copy of the dashboard.', fix: '' },
  other: { text: '{platform} said no. Look there for the reason, or try again.', fix: 'studio' },
}
export const troubleText = (code: string) => TROUBLE[code] ?? TROUBLE.other
