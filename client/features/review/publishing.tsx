import { useEffect, useState, type ReactNode } from 'react'
import { t } from '../../app/i18n.ts'
import { Button, TextField } from '../../ui/controls.tsx'
import { Dot } from '../../ui/data.tsx'
import { MomentField, useNow } from '../../ui/dates.tsx'
import { Confirm, Dialog, MoreMenu } from '../../ui/overlay.tsx'
import type { PostFull } from '../../../shared/posts.ts'
import { needsEdit } from '../../../shared/publish.ts'
import { noteWords } from '../connections/words.ts'
import { away, momentIn, momentOn, networkName } from './words.ts'

/** What a person asks for after the approval. The page sends it and shows the answer. */
export type Step = 'schedule' | 'publish-now' | 'retry' | 'take-back' | 'mark-posted' | 'unmark' | 'saw-words' | 'let-go'
type Props = { post: PostFull; may: boolean; doing: string; onStep: (step: Step, body?: object) => void; onEdit?: () => void; onDate: () => void }

/** With this there is only one thing left to do, so nobody has to read the card first. */
export const canSchedule = (post: PostFull, now: number) => post.delivery === 'none' && post.canPublish.ok && post.scheduledAt !== null && post.scheduledAt > now + 60_000

/** Codes of a post at Buffer that wait for a person to post it by hand, or to look whether it is there. */
const BY_HAND = ['reminded', 'no-link', 'unknown', 'off']
/** Codes that are part of the normal way to Buffer. With any other code something is in the way. */
const ON_ITS_WAY = ['', 'files', 'preparing', 'sending', 'recall']

/**
 * Everything that happens after the approval, apart from the decision itself. It only says what is really known: a post is “live”
 * when the network confirmed it, and without a clear answer it says that too.
 */
export function Publishing({ post, may, doing, onStep, onEdit, onDate }: Props) {
  const now = useNow()
  const [asking, setAsking] = useState<'now' | 'mark' | null>(null)
  const network = networkName(post.platform)
  const note = noteWords(post.deliveryNote, post.deliveryCode, post.platform)
  const ahead = post.scheduledAt !== null && post.scheduledAt > now + 60_000
  const busy = !!doing
  const step = (name: Step, label: string, main = false, act: () => void = () => onStep(name)) => (
    <Button key={name} kind={main ? 'main' : 'ghost'} busy={doing === name} disabled={busy && doing !== name} onClick={act}>
      {label}
    </Button>
  )
  const postNow = (main = false) => step('publish-now', t('Post now'), main, () => setAsking('now'))
  const mark = () => step('mark-posted', t('Mark as posted'), false, () => setAsking('mark'))

  let tone: 'mint' | 'cyan' | 'amber' | 'red' | undefined
  let beat = false
  let title: string
  let text: ReactNode = note
  let buttons: ReactNode[] = []
  switch (post.delivery) {
    case 'live':
      title = post.liveAt ? t('Live since {when}', { when: momentIn(post.liveAt, now) }) : t('This post is live')
      if (post.deliveryCode === 'marked') {
        text = t('Somebody posted it by hand and marked it here.')
        buttons = [step('mark-posted', t('Change the link or time'), false, () => setAsking('mark')), step('unmark', t('It is not online'))]
      }
      if (post.deliveryCode === 'edited') {
        tone = 'amber'
        const words = post.events.find((event) => event.kind === 'rewritten')?.note
        text = (
          <>
            {note}
            {words && <blockquote>{words}</blockquote>}
          </>
        )
        buttons = [step('saw-words', t('I have seen it'))]
      }
      break
    case 'scheduled': {
      tone = 'cyan'
      title = t('Buffer has it')
      const leaving = post.deliveryCode === 'sending'
      if (post.deliveryCode && !leaving) tone = 'amber'
      text = (
        <>
          {/* Somebody pressed “Post now”, so the time that was planned does not count any more. */}
          {post.scheduledAt && ahead && !leaving ? t('It goes out by itself {when}, {away}.', { when: momentOn(post.scheduledAt, now), away: away(post.scheduledAt, now) }) : t('It should go out any moment now. We keep looking until {network} confirms it.', { network })} {!leaving && note}
        </>
      )
      if (post.deliveryCode === 'off') buttons = [mark(), step('let-go', t('I removed it in Buffer'))]
      else if (BY_HAND.includes(post.deliveryCode)) buttons = [mark(), step('take-back', t('Take it back'))]
      else if (!leaving) buttons = [step('take-back', t('Take it back')), ahead && postNow()]
      break
    }
    case 'waiting':
    case 'sending':
      tone = ON_ITS_WAY.includes(post.deliveryCode) ? 'cyan' : 'amber'
      beat = true
      title = post.delivery === 'waiting' ? t('In line for Buffer') : t('On its way to Buffer')
      text = note || t('This usually takes less than a minute. You can go on with something else.')
      if (post.delivery === 'waiting') buttons = [tone === 'amber' && step('retry', t('Try again')), step('take-back', t('Take it back'))]
      break
    case 'unsure':
      tone = 'amber'
      beat = true
      title = t('Checking whether it went out')
      text = note || t('Buffer gave no clear answer. We look there before anything is sent again, so it never goes out twice.')
      break
    case 'failed':
      tone = 'red'
      title = t('It did not go out')
      text = note || t('Buffer did not say why.')
      buttons =
        onEdit && needsEdit(post.deliveryNote, post.deliveryCode)
          ? [
              <Button key="edit" kind="main" icon="edit" disabled={busy} onClick={onEdit}>
                {t('Edit')}
              </Button>,
              <MoreMenu
                key="more"
                items={[
                  { label: t('Try again'), icon: 'refresh', disabled: busy, onClick: () => onStep('retry') },
                  { label: t('Mark as posted'), icon: 'check', disabled: busy, onClick: () => setAsking('mark') },
                ]}
              />,
            ]
          : [step('retry', t('Try again'), true), mark()]
      break
    default:
      tone = 'mint'
      title = t('Approved, not published yet')
      if (!post.canPublish.ok) {
        text = post.canPublish.why ? t(post.canPublish.why) : t('This account is only for planning, so nothing goes out from here.')
        buttons = [mark()]
      } else if (ahead) {
        text = post.takenBack ? t('It was taken back, so it stays here until somebody schedules it.') : t('Not scheduled yet. Press Schedule, and Buffer sends it {when}, {away}.', { when: momentOn(post.scheduledAt, now), away: away(post.scheduledAt!, now) })
        buttons = [step('schedule', t('Schedule'), true), postNow()]
      } else {
        text = post.scheduledAt === null ? t('It has no date yet. Choose one, or post it now.') : t('Its time has passed. Choose a new one, or post it now.')
        buttons = [<Button key="date" onClick={onDate}>{t('Choose a time')}</Button>, postNow(true)]
      }
  }
  return (
    <section className="rv-part rv-out" id="rv-publishing" tabIndex={-1} aria-live="polite">
      <div className="rv-part-head">
        <h3>{t('Publishing')}</h3>
      </div>
      <p className="rv-out-state">
        <Dot tone={tone} beat={beat} />
        <strong className={tone === 'red' ? 't-red' : undefined}>{title}</strong>
      </p>
      {text && <div className="soft">{text}</div>}
      <div className="rv-out-acts">
        {post.delivery === 'live' && post.liveUrl && (
          <Button icon="open" href={post.liveUrl}>
            {t('Open on {network}', { network })}
          </Button>
        )}
        {may && buttons}
      </div>
      {asking === 'now' && (
        <Confirm
          title={t('Post it on {network} now?', { network })}
          note={t('Everybody can see it on {handle} a moment later. It cannot be taken back from here.', { handle: post.handle })}
          yes={t('Post now')}
          onYes={() => (setAsking(null), onStep('publish-now'))}
          close={() => setAsking(null)}
        />
      )}
      {asking === 'mark' && <MarkPosted post={post} close={() => setAsking(null)} onDone={(body) => (setAsking(null), onStep('mark-posted', body))} />}
    </section>
  )
}

/** For posts that a person put online by hand, for example on Shopee. */
function MarkPosted({ post, close, onDone }: { post: PostFull; close: () => void; onDone: (body: object) => void }) {
  const [opened] = useState(() => Date.now())
  const [url, setUrl] = useState(post.liveUrl)
  const [when, setWhen] = useState<number | null>(() => post.liveAt ?? (post.scheduledAt && post.scheduledAt < opened ? post.scheduledAt : opened))
  useEffect(() => {
    if (when === null) setWhen(opened)
  }, [when, opened])
  const late = !!when && when > Date.now() + 60_000
  return (
    <Dialog
      title={post.liveAt ? t('Change the link or time') : t('Mark as posted')}
      note={t('For a post that somebody put on {network} by hand.', { network: networkName(post.platform) })}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" disabled={late || !when} onClick={() => onDone({ url: url.trim(), at: Math.min(when!, Date.now()) })}>
            {post.liveAt ? t('Save') : t('It is live')}
          </Button>
        </>
      }
    >
      <TextField label={t('Link to the post')} hint={t('Not required, but it helps to find the post and its results later.')} value={url} onChange={setUrl} type="url" inputMode="url" placeholder="https://" data-autofocus />
      <MomentField label={t('Live since')} value={when} onChange={setWhen} wrong={late ? t('Choose a time in the past.') : null} />
    </Dialog>
  )
}
