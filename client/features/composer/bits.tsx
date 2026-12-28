import { Component, type ReactNode } from 'react'
import { Button, cx } from '../../ui/controls.tsx'
import { Dot } from '../../ui/data.tsx'
import { PlatformIcon } from '../../ui/icons.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import type { Account } from '../../../shared/types.ts'
import { num } from '../../../shared/money.ts'
import { countOf, fixFor, type Checked, type Fix, type Gathered, type Part, type Target } from '../../../shared/compose.ts'
import { PLATFORMS, type Platform } from '../../../shared/platforms.ts'

/** 'Instagram, TikTok and Facebook' */
export function names(list: string[]): string {
  return new Intl.ListFormat(lang(), { type: 'conjunction' }).format(list)
}
export const platformNames = (targets: { platform: Platform }[]) => names([...new Set(targets.map((one) => PLATFORMS[one.platform].name))])

/** 'Instagram', or 'Instagram · zfit.id' when there are two of them. */
export const accountName = (account: Pick<Account, 'platform' | 'platformName' | 'handle'>, all: Pick<Account, 'platform'>[]) =>
  all.filter((one) => one.platform === account.platform).length > 1 ? `${account.platformName} · ${account.handle}` : account.platformName

export const PART_WORD: Record<Part, string> = { caption: 'caption', media: 'files', format: 'format', title: 'title', firstComment: 'first comment', link: 'link', when: 'time' }
/** 'Own caption and time' */
export const ownWords = (parts: Part[]) => t('Own {parts}', { parts: names(parts.map((part) => t(PART_WORD[part]))) })

/** What is wrong or worth knowing, right under the field it is about, with one press that solves it where that is possible. */
export function Remarks({ list, checked, all, onFix, most = 3 }: { list: Gathered[]; checked: Checked[]; all: number; onFix?: (targets: Target[], fix: Fix) => void; most?: number }) {
  if (!list.length) return null
  const shown = list.slice(0, most)
  return (
    <ul className="cmp-remarks">
      {shown.map(({ issue, targets }) => {
        const first = checked.find((one) => one.target.id === targets[0].id)
        const fix = onFix && first ? fixFor(issue, first.version) : null
        return (
          <li key={issue.message + JSON.stringify(issue.vars)} className={cx(issue.level === 'block' && 'is-block')} role={issue.level === 'block' ? 'alert' : undefined}>
            <Dot tone={issue.level === 'block' ? 'red' : 'amber'} />
            <span>
              {all > 1 && targets.length < all && (
                <span className="cmp-marks">
                  {[...new Set(targets.map((one) => one.platform))].map((platform) => (
                    <PlatformIcon key={platform} platform={platform} size={13} />
                  ))}
                  <span className="sr">{platformNames(targets)}: </span>
                </span>
              )}
              {t(issue.message, issue.vars && translated(issue.vars))}
            </span>
            {fix && (
              <Button small onClick={() => onFix!(targets, fix)}>
                {t(fix.label, fix.vars && translated(fix.vars))}
              </Button>
            )}
          </li>
        )
      })}
      {list.length > most && <li className="faint">{tn(list.length - most, 'And one more thing.', 'And {n} more things.')}</li>}
    </ul>
  )
}
/** Format names inside a sentence are words too. */
const translated = (vars: Record<string, string | number>) => ({ ...vars, ...(typeof vars.format === 'string' ? { format: t(vars.format) } : {}) })

/** How full the caption is on each network that gets it. */
export function Counters({ checked }: { checked: Checked[] }) {
  const seen = new Set<string>()
  const list = checked.filter(({ version }) => {
    const { max, maxTags } = countOf(version)
    const key = `${version.platform}/${max}/${maxTags}`
    return seen.has(key) ? false : (seen.add(key), true)
  })
  return (
    <div className="cmp-counters">
      {list.map(({ target, version }) => {
        const { length, max, tags, maxTags } = countOf(version)
        const tone = (n: number, top: number) => (n > top ? 't-red' : n > top * 0.9 ? 't-amber' : undefined)
        return (
          <span key={target.id} title={PLATFORMS[target.platform].name}>
            <PlatformIcon platform={target.platform} size={13} />
            <span className="sr">{PLATFORMS[target.platform].name}: </span>
            <span className={tone(length, max)}>
              {num(length)}
              <i>/{num(max)}</i>
            </span>
            {maxTags !== null && tags > 0 && (
              <span className={tone(tags, maxTags)}>
                #{num(tags)}
                <i>/{num(maxTags)}</i>
              </span>
            )}
          </span>
        )
      })}
    </div>
  )
}

/** A preview that cannot be drawn never takes the text away that somebody is writing. It is tried again when `about` changes. */
export class Guard extends Component<{ about: string; instead: ReactNode; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false }
  static getDerivedStateFromError = () => ({ broken: true })
  override componentDidUpdate(before: { about: string }) {
    if (this.state.broken && before.about !== this.props.about) this.setState({ broken: false })
  }
  override render() {
    return this.state.broken ? this.props.instead : this.props.children
  }
}

/** The line above a field: its name, and whether an account has its own or shares it. */
export function Label({ children, note, action, htmlFor }: { children: ReactNode; note?: ReactNode; action?: ReactNode; htmlFor?: string }) {
  return (
    <div className="cmp-label">
      {htmlFor ? <label htmlFor={htmlFor}>{children}</label> : <strong>{children}</strong>}
      {note && <small>{note}</small>}
      {action}
    </div>
  )
}
