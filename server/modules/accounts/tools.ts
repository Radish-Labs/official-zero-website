import type { App } from '../../core/app.ts'
import { PLATFORMS, takesComment } from '../../../shared/platforms.ts'
import { s } from '../../../shared/schema.ts'
import { listAccounts } from './service.ts'

const LINKS = { caption: 'Links in the caption can be tapped.', bio: 'Links in the caption cannot be tapped. Point to the link in bio.', field: 'The link has its own field.' }

export function accountTools(app: App) {
  app.tools.add({
    name: 'accounts_list',
    title: 'See the social accounts',
    description:
      'The social accounts of one brand and what fits on each: formats with the number and kind of files, their shape and length, how long a caption may be, whether there is a first comment, and the usual posting times. Use it before you write for a network that you have not used in this conversation. It cannot connect or change an account; a manager does that in the dashboard. Changes nothing.',
    scope: 'read',
    need: 'view',
    brand: 'one',
    readOnly: true,
    input: s.object({}),
    run: (ctx) => ({
      accounts: listAccounts(ctx).map((a) => {
        const rule = PLATFORMS[a.platform]
        return {
          account_id: a.id,
          platform: rule.name,
          handle: a.handle,
          name: a.name || undefined,
          address: a.url || undefined,
          usual_times: a.slots,
          caption_limit: rule.caption,
          title_limit: rule.title,
          hashtag_limit: rule.hashtags,
          first_comment_limit: rule.firstComment || undefined,
          links: LINKS[rule.links],
          formats: rule.formats.map((f) => ({
            format: f.id,
            name: f.label,
            files: f.media[0] === f.media[1] ? `${f.media[0]}` : `${f.media[0]} to ${f.media[1]}`,
            kinds: f.kinds.length ? f.kinds : undefined,
            best_shape: f.media[1] ? shape(f.best) : undefined,
            seconds: f.seconds ? `${f.seconds[0]} to ${f.seconds[1]}` : undefined,
            first_comment: takesComment(a.platform, f.id),
          })),
          publishing: a.auto ? 'Approved posts go out by themselves at their time.' : 'A person starts publishing after the approval.',
        }
      }),
    }),
  })
}

const shape = (ratio: number) => (Math.abs(ratio - 9 / 16) < 0.01 ? '9:16' : Math.abs(ratio - 16 / 9) < 0.01 ? '16:9' : ratio === 0.8 ? '4:5' : '1:1')
