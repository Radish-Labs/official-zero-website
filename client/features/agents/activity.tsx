import { useEffect, useState } from 'react'
import { api, useAction, useApi } from '../../app/api.ts'
import { lang, t } from '../../app/i18n.ts'
import { Link } from '../../app/router.tsx'
import { useAt, useBrand, useGo } from '../../app/session.tsx'
import { Button, Segmented, Select } from '../../ui/controls.tsx'
import { Empty, Ready } from '../../ui/data.tsx'
import { today } from '../../ui/dates.tsx'
import { Icon } from '../../ui/icons.tsx'
import { toastError } from '../../ui/toast.tsx'
import type { Platform } from '../../../shared/platforms.ts'
import { addDays, clockOf, dayLabel, dayOf } from '../../../shared/time.ts'
import { noteOf, sayDone } from './words.ts'

type Line = { id: number; at: number; by: { type: 'user' | 'agent' | 'system'; name: string; person: string | null }; action: string; target: { type: string; id: string; name: string }; note: string; delivery?: { code: string; platform: Platform }; replaced?: true }
type Page = { items: Line[]; more: boolean; all: boolean; people: { id: string; name: string }[] }

/** What people and apps did in this brand. */
export function Activity() {
  const at = useAt()
  const brand = useBrand()
  const [who, setWho] = useState('')
  const [person, setPerson] = useState('')
  const address = at(`/activity?${new URLSearchParams({ ...(who ? { who } : {}), ...(person ? { person } : {}) })}`)
  const first = useApi<Page>(address, { keep: true })
  const [older, setOlder] = useState<Line[]>([])
  const [more, setMore] = useState<boolean | null>(null)
  useEffect(() => (setOlder([]), setMore(null)), [address])
  const [next, busy] = useAction(async (last: Line) => {
    const page = await api<Page>(`${address}&before=${last.at}.${last.id}`)
    setOlder((old) => [...old, ...page.items])
    setMore(page.more)
  }, toastError)
  return (
    <div className="stack">
      <p className="soft">{first.data?.all === false ? t('What you and your apps did in {brand}.', { brand: brand.name }) : t('What people and apps did in {brand}.', { brand: brand.name })}</p>
      <div className="row wrap ag-filter">
        <Segmented
          label={t('Who?')}
          value={who}
          onChange={setWho}
          options={[
            { value: '', label: t('Everything') },
            { value: 'user', label: t('People') },
            { value: 'agent', label: t('Apps') },
          ]}
        />
        {first.data?.all && first.data.people.length > 1 && <Select small value={person} onChange={setPerson} empty={t('Everybody')} options={first.data.people.map((p) => ({ value: p.id, label: p.name }))} aria-label={t('Person')} />}
      </div>
      <Ready of={first}>
        {(data) => {
          const known = new Set(data.items.map((one) => one.id))
          const all = [...data.items, ...older.filter((one) => !known.has(one.id))]
          if (!all.length) return <Empty icon="history" title={who || person ? t('Nothing with this filter') : t('Nothing happened yet')} />
          const days = [...new Set(all.map((one) => dayOf(one.at)))]
          return (
            <div className="stack loose">
              {days.map((day) => (
                <section key={day} className="ag-part">
                  <h4>{day === today() ? t('Today') : day === addDays(today(), -1) ? t('Yesterday') : dayLabel(day, lang(), today(), true)}</h4>
                  <ol className="ag-lines">
                    {all.filter((one) => dayOf(one.at) === day).map((one) => <Entry key={one.id} line={one} />)}
                  </ol>
                </section>
              ))}
              {(more ?? data.more) && <Button busy={busy} onClick={() => void next(all.at(-1)!)}>{t('Show older')}</Button>}
            </div>
          )
        }}
      </Ready>
    </div>
  )
}

/** Where a click on the name leads. */
const PLACE: Record<string, string | undefined> = { post: '/review/', campaign: '/campaigns/', page: '/editor/', stream: '/live/' }

function Entry({ line }: { line: Line }) {
  const go = useGo()
  const { icon, text } = sayDone(line.action, t)
  const { said, why = line.replaced && t('The next try took its place.') } = noteOf(line)
  const { by, target } = line
  const who = by.type === 'agent' ? (by.person ? t('{agent} for {person}', { agent: by.name, person: by.person }) : by.name) : by.type === 'system' ? t('By itself') : by.name
  // A deleted post still has its page, which brings it back.
  const place = target.id && (line.action === 'post.deleted' || !/\.(?:deleted|removed)$/.test(line.action)) ? PLACE[target.type] : undefined
  const to = place ? go(place + target.id) : null
  return (
    <li>
      <i className={by.type === 'agent' ? 'is-app' : undefined}><Icon name={icon} /></i>
      <div>
        <strong>{text}</strong>
        {target.name && (to ? <Link to={to}>{target.name}</Link> : <span>{target.name}</span>)}
        {said && <q>{said}</q>}
        {why && <em>{why}</em>}
        <small>{who}</small>
      </div>
      <time>{clockOf(line.at)}</time>
    </li>
  )
}
