import { refresh, send, useAction } from '../../app/api.ts'
import { t, tn } from '../../app/i18n.ts'
import { useAt } from '../../app/session.tsx'
import { Button } from '../../ui/controls.tsx'
import { clearToasts, toast, toastError } from '../../ui/toast.tsx'
import type { PostCard, PostFull } from '../../../shared/posts.ts'
import { noteWords } from '../connections/words.ts'

type Answer = { posts: PostFull[]; refused: { id: string; error: string; vars: Record<string, string | number> }[] }

/** Schedules them all with one press. What cannot be scheduled says why, and the others go in line all the same. */
export function ScheduleAll({ posts, onDone, small, tall, main }: { posts: PostCard[]; onDone?: (saved: PostFull[]) => void; small?: boolean; tall?: boolean; main?: boolean }) {
  const at = useAt()
  const again = () => ['/board', '/posts', '/counts', '/overview'].forEach((part) => refresh(at(part)))
  const [schedule, busy] = useAction(
    async () => {
      const { posts: saved, refused } = await send<Answer>('POST', at('/posts/schedule'), { posts: posts.map(({ id, version }) => ({ id, version })) })
      onDone?.(saved)
      again()
      // What was said about these posts a moment ago is old now: “Not published yet”.
      clearToasts()
      const failed = saved.filter((post) => post.delivery === 'failed')
      const there = saved.filter((post) => post.delivery === 'scheduled')
      const onWay = saved.length - failed.length - there.length
      if (there.length) toast(tn(there.length, '{n} post is scheduled', '{n} posts are scheduled'), { note: t('Buffer sends each one at its time.') })
      if (onWay) toast(tn(onWay, '{n} post is on its way to Buffer', '{n} posts are on their way to Buffer'), { tone: 'info', note: t('This usually takes less than a minute. You can go on with something else.') })
      const problems = [...refused.map((one) => ({ id: one.id, why: t(one.error, one.vars) })), ...failed.map((post) => ({ id: post.id, why: noteWords(post.deliveryNote, post.deliveryCode, post.platform) || t('Buffer did not say why.') }))]
      if (problems.length)
        toast(tn(problems.length, '{n} post was not scheduled', '{n} posts were not scheduled'), { tone: 'error', note: `“${posts.find((post) => post.id === problems[0].id)?.title ?? ''}”: ${problems[0].why}` })
    },
    (error) => (toastError(error), again()),
  )
  if (!posts.length) return null
  return (
    <Button kind={main ? 'main' : 'ghost'} icon="clock" small={small} tall={tall} busy={busy} onClick={() => void schedule()}>
      {tn(posts.length, 'Schedule {n} post', 'Schedule {n} posts')}
    </Button>
  )
}
