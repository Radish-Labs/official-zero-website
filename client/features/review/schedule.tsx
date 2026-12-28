import { useState } from 'react'
import { refresh, send, useAction } from '../../app/api.ts'
import { t, tn } from '../../app/i18n.ts'
import { useAt } from '../../app/session.tsx'
import { Button } from '../../ui/controls.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { Thumb } from '../../ui/media.tsx'
import { Confirm } from '../../ui/overlay.tsx'
import { clearToasts, toast, toastError } from '../../ui/toast.tsx'
import type { PostCard, PostFull } from '../../../shared/posts.ts'
import { momentWords } from '../calendar/words.ts'
import { noteWords } from '../connections/words.ts'

type Answer = { posts: PostFull[]; refused: { id: string; error: string; vars: Record<string, string | number> }[] }

/** Schedules them all, after showing which ones and for when. What cannot be scheduled says why, and the others go in line all the same. */
export function ScheduleAll({ posts, onDone, small, tall, main }: { posts: PostCard[]; onDone?: (saved: PostFull[]) => void; small?: boolean; tall?: boolean; main?: boolean }) {
  const at = useAt()
  /** What the question shows. Exactly these are scheduled, also when another post was approved in the meantime. */
  const [chosen, setChosen] = useState<PostCard[] | null>(null)
  const again = () => ['/board', '/posts', '/counts', '/overview'].forEach((part) => refresh(at(part)))
  const [schedule, busy] = useAction(
    async (list: PostCard[]) => {
      const { posts: saved, refused } = await send<Answer>('POST', at('/posts/schedule'), { posts: list.map(({ id, version }) => ({ id, version })) })
      setChosen(null)
      onDone?.(saved)
      again()
      // What was said about these posts a moment ago is old now: “Not published yet”.
      clearToasts()
      const failed = saved.filter((post) => post.delivery === 'failed')
      const there = saved.filter((post) => post.delivery === 'scheduled')
      const onWay = saved.length - failed.length - there.length
      if (there.length) toast(tn(there.length, '{n} post is scheduled', '{n} posts are scheduled'), { note: t('Buffer sends each one at its time.') })
      if (onWay) toast(tn(onWay, '{n} post is on its way to Buffer', '{n} posts are on their way to Buffer'), { tone: 'info', note: t('This usually takes less than a minute. You can go on with something else.') })
      // The same words often stand on two accounts of one network, so the title alone does not say which post it is.
      const which = (id: string) => list.filter((post) => post.id === id).map((post) => `“${post.title}” (${post.handle})`)[0] ?? ''
      const problems = [...refused.map((one) => ({ id: one.id, why: t(one.error, one.vars) })), ...failed.map((post) => ({ id: post.id, why: noteWords(post.deliveryNote, post.deliveryCode, post.platform) || t('Buffer did not say why.') }))]
      if (problems.length)
        toast(tn(problems.length, '{n} post was not scheduled', '{n} posts were not scheduled'), { tone: 'error', note: `${which(problems[0].id)}: ${problems[0].why}` })
    },
    (error) => (setChosen(null), toastError(error), again()),
  )
  if (!posts.length) return null
  return (
    <>
      <Button kind={main ? 'main' : 'ghost'} icon="clock" small={small} tall={tall} onClick={() => setChosen(posts)}>
        {tn(posts.length, 'Schedule {n} post', 'Schedule {n} posts')}
      </Button>
      {chosen && (
        <Confirm title={tn(chosen.length, 'Schedule {n} post?', 'Schedule {n} posts?')} note={t('Buffer sends each one at its time.')} yes={t('Schedule')} busy={busy} onYes={() => void schedule(chosen)} close={() => setChosen(null)}>
          <ul className="rv-due">
            {chosen.map((post) => (
              <li key={post.id}>
                <Thumb media={post.cover} />
                <span>
                  <strong className="clip">{post.title}</strong>
                  <small>
                    <PlatformIcon platform={post.platform} size={13} named />
                    <span className="clip">
                      {momentWords(post.scheduledAt)} · {post.handle}
                    </span>
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </Confirm>
      )}
    </>
  )
}
