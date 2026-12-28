import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button, IconButton } from './controls.tsx'
import { Icon, type IconName } from './icons.tsx'
import { t } from '../app/i18n.ts'
import type { ApiError } from '../app/api.ts'

type Tone = 'success' | 'info' | 'error'
/** `picture` stands in place of the sign, for a message about one file. `key` tells apart what is said in the same words about two things. */
type Toast = { id: number; key?: string; title: string; note?: string; tone: Tone; icon?: IconName; picture?: string; action?: { label: string; run: () => void }; for: number }

let list: Toast[] = []
let next = 1
const nameOf = (one: Toast) => one.key ?? one.title
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())
const drop = (id: number) => {
  list = list.filter((toast) => toast.id !== id)
  tell()
}

export function toast(title: string, options: Partial<Omit<Toast, 'id' | 'title'>> = {}) {
  const tone = options.tone ?? 'success'
  // The same message twice in a row stays one message.
  list = [...list.filter((one) => nameOf(one) !== (options.key ?? title)), { id: next++, title, ...options, tone, for: options.for ?? (options.action || tone === 'error' ? 9000 : 4200) }].slice(-3)
  tell()
}
/** Shows why something did not work. */
export const toastError = (error: ApiError | Error) => toast(error.message, { tone: 'error' })
/** Takes a message away as soon as it is no longer true, such as “Waiting for an answer”. It goes by its key, or by its title when it has none. */
export const dropToast = (name: string) => {
  if (!list.some((one) => nameOf(one) === name)) return
  list = list.filter((one) => nameOf(one) !== name)
  tell()
}
export const clearToasts = () => {
  list = []
  tell()
}
/** The newest message with an action, so that ⌘Z can use its Undo. */
export const lastUndo = () => [...list].reverse().find((one) => one.action?.label === t('Undo'))?.action

function One({ toast: item }: { toast: Toast }) {
  const [leaving, setLeaving] = useState(false)
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (held) return
    const timer = setTimeout(() => setLeaving(true), item.for)
    return () => clearTimeout(timer)
  }, [held, item.for])
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => drop(item.id), 320)
    return () => clearTimeout(timer)
  }, [leaving, item.id])
  return (
    <div className={'toast' + (leaving ? ' is-leaving' : '')} data-tone={item.tone} role={item.tone === 'error' ? 'alert' : 'status'} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <i>
        {item.picture ? <img src={item.picture} alt="" /> : <Icon name={item.icon ?? (item.tone === 'error' ? 'alert' : item.tone === 'info' ? 'info' : 'check')} />}
      </i>
      <div>
        <strong>{item.title}</strong>
        {item.note && <small>{item.note}</small>}
      </div>
      {item.action ? (
        <Button kind="main" onClick={() => (item.action!.run(), setLeaving(true))}>
          {item.action.label}
        </Button>
      ) : (
        <IconButton icon="close" label={t('Close')} bare onClick={() => setLeaving(true)} />
      )}
    </div>
  )
}

export function Toasts() {
  const items = useSyncExternalStore(
    (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    () => list,
  )
  return <div className="toasts">{items.map((item) => <One key={item.id} toast={item} />)}</div>
}
