import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconButton, cx } from './controls.tsx'
import { Icon, type IconName } from './icons.tsx'
import { Net } from './net.tsx'
import { turned } from './press.ts'
import { Link } from '../app/router.tsx'
import { t } from '../app/i18n.ts'

export const isPhone = () => document.documentElement.dataset.device === 'phone'

/** True while the page has the phone layout. Changes when a window gets narrow or wide. */
export function usePhone() {
  const [phone, setPhone] = useState(isPhone)
  useEffect(() => {
    const watcher = new MutationObserver(() => setPhone(isPhone()))
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-device'] })
    return () => watcher.disconnect()
  }, [])
  return phone
}

const stack: RefObject<HTMLElement | null>[] = []

/** Keeps the focus inside, closes on Escape and gives the focus back. Only the one on top listens. */
export function useLayer(box: RefObject<HTMLElement | null>, close: () => void, active = true) {
  const latest = useRef(close)
  latest.current = close
  // A field with autoFocus has the focus before the effect runs, so what had it is noted here too.
  const opener = useRef(document.activeElement as HTMLElement | null)
  useEffect(() => {
    if (!active) return
    stack.push(box)
    turned()
    const inside = box.current?.contains(document.activeElement)
    const before = inside ? opener.current : (document.activeElement as HTMLElement | null)
    // Only what Tab itself would stop at: of the days in a month and the tabs of the settings that is one.
    const list = () => [...(box.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]') ?? [])].filter((el) => el.tabIndex >= 0 && (el.offsetParent !== null || el === document.activeElement))
    if (!inside) (box.current?.querySelector<HTMLElement>('[autofocus],[data-autofocus]') ?? (isPhone() ? box.current : (list()[0] ?? box.current)))?.focus({ preventScroll: true })
    const keys = (event: KeyboardEvent) => {
      if (stack.at(-1) !== box) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        latest.current()
      } else if (event.key === 'Tab') {
        const items = list()
        if (!items.length) return event.preventDefault()
        const first = items[0]
        const last = items.at(-1)!
        if (event.shiftKey && (document.activeElement === first || document.activeElement === box.current)) (event.preventDefault(), last.focus())
        else if (!event.shiftKey && document.activeElement === last) (event.preventDefault(), first.focus())
      }
    }
    document.addEventListener('keydown', keys, true)
    return () => {
      document.removeEventListener('keydown', keys, true)
      stack.splice(stack.lastIndexOf(box), 1)
      turned()
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [active, box])
}
/** True while a dialog, sheet or menu is open, so that page shortcuts stay quiet. For a part of a dialog: while another one is open above it. */
export const layerOpen = (part?: Element | null) => stack.length > 0 && !(part && stack.at(-1)!.current?.contains(part))

/** The dark ground behind a dialog. A press beside the dialog closes it. */
export function Scrim({ children, close }: { children: ReactNode; close: () => void }) {
  const pressed = useRef(false)
  return createPortal(
    <div
      className="scrim"
      onPointerDown={(e) => (pressed.current = e.target === e.currentTarget)}
      onClick={(e) => e.target === e.currentTarget && pressed.current && close()}
    >
      {children}
    </div>,
    document.body,
  )
}

type LayerProps = { title: string; note?: ReactNode; close: () => void; children: ReactNode; footer?: ReactNode; className?: string }

/** A short question or a small form in the middle of the page; from below on phones. */
export function Dialog({ title, note, close, children, footer, size, className }: LayerProps & { size?: 'wide' | 'huge' }) {
  const box = useRef<HTMLDivElement>(null)
  useLayer(box, close)
  return (
    <Scrim close={close}>
      <div ref={box} className={cx('dialog', size && `is-${size}`, className)} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <header>
          <div>
            <h2>{title}</h2>
            {note && <p>{note}</p>}
          </div>
          <IconButton icon="close" label={t('Close')} onClick={close} />
        </header>
        <Net part>{children}</Net>
        {footer && <footer>{footer}</footer>}
      </div>
    </Scrim>
  )
}

/** Details beside the page: from the right on computers, from below on phones. */
export function Sheet({ title, note, close, children, footer, actions, wide, tall, className }: LayerProps & { actions?: ReactNode; wide?: boolean; tall?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  useLayer(box, close)
  return (
    <Scrim close={close}>
      <div ref={box} className={cx('sheet', wide && 'is-wide', tall && 'is-tall', className)} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <header>
          <div>
            <h2>{title}</h2>
            {note && <p>{note}</p>}
          </div>
          {actions}
          <IconButton icon="close" label={t('Close')} onClick={close} />
        </header>
        <div className="sheet-body">
          <Net part>{children}</Net>
        </div>
        {footer && <footer>{footer}</footer>}
      </div>
    </Scrim>
  )
}

export function Confirm({ title, note, yes, danger, busy, onYes, close, children }: { title: string; note?: ReactNode; yes: string; danger?: boolean; busy?: boolean; onYes: () => void; close: () => void; children?: ReactNode }) {
  return (
    <Dialog
      title={title}
      close={close}
      footer={
        <>
          <Button onClick={close}>{t('Cancel')}</Button>
          <Button kind={danger ? 'danger' : 'main'} className={danger ? 'is-armed' : ''} busy={busy} onClick={onYes} data-autofocus>
            {yes}
          </Button>
        </>
      }
    >
      {note && <p className="soft">{note}</p>}
      {children}
    </Dialog>
  )
}

/** Puts a box next to what opened it, and keeps it inside the window. Measured before the page is painted, so the box is never hidden and can take the focus. */
function useSpot(anchor: { x: number; y: number } | HTMLElement | null, box: RefObject<HTMLElement | null>, align: 'start' | 'end') {
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    if (!anchor || !box.current) return
    const { offsetWidth: w, offsetHeight: h } = box.current
    let left: number
    let top: number
    if (anchor instanceof HTMLElement) {
      const r = anchor.getBoundingClientRect()
      left = align === 'end' ? r.right - w : r.left
      top = r.bottom + 6
      if (top + h > innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6
    } else {
      left = anchor.x
      top = anchor.y + h > innerHeight - 8 ? anchor.y - h : anchor.y
    }
    setSpot({ left: Math.max(8, Math.min(left, innerWidth - w - 8)), top: Math.max(8, Math.min(top, innerHeight - h - 8)) })
  }, [anchor, align, box])
  return spot
}

export type MenuItem = { label: string; note?: string; icon?: IconName; onClick?: () => void; to?: string; href?: string; danger?: boolean; disabled?: boolean } | 'line' | { heading: string }

/** A list of actions. Beside the button on computers, from below on phones. */
export function Menu({ items, anchor, close, align = 'end', label }: { items: (MenuItem | false | null | undefined)[]; anchor: { x: number; y: number } | HTMLElement | null; close: () => void; align?: 'start' | 'end'; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const phone = usePhone()
  const spot = useSpot(phone ? null : anchor, box, align)
  useLayer(box, close)
  useEffect(() => {
    if (phone) return
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && close()
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [phone, close])
  const list = (
    <div
      ref={box}
      className={cx('menu', phone && 'is-sheet')}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={spot ?? undefined}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        const all = [...box.current!.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')]
        const now = all.indexOf(document.activeElement as HTMLElement)
        all[(now + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
      }}
    >
      {items.map((item, i) => {
        if (!item) return null
        if (item === 'line') return <hr key={i} />
        if ('heading' in item) return <p key={i}>{item.heading}</p>
        const inside = (
          <>
            {item.icon && <Icon name={item.icon} />}
            <span>
              {item.label}
              {item.note && <small>{item.note}</small>}
            </span>
          </>
        )
        if (item.to) return <Link key={i} role="menuitem" to={item.to} onClick={close}>{inside}</Link>
        if (item.href) return <a key={i} role="menuitem" href={item.href} target="_blank" rel="noreferrer" onClick={close}>{inside}</a>
        return (
          <button key={i} type="button" role="menuitem" className={item.danger ? 'is-danger' : ''} disabled={item.disabled} onClick={() => (close(), item.onClick?.())}>
            {inside}
          </button>
        )
      })}
    </div>
  )
  return phone ? <Scrim close={close}>{list}</Scrim> : createPortal(list, document.body)
}

/** A button with three dots that opens a menu. */
export function MoreMenu({ items, label, small, bare }: { items: (MenuItem | false | null | undefined)[]; label?: string; small?: boolean; bare?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const close = useCallback(() => setAnchor(null), [])
  return (
    <>
      <IconButton icon="more" label={label ?? t('More')} small={small} bare={bare} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => (e.stopPropagation(), setAnchor(e.currentTarget))} />
      {anchor && <Menu items={items} anchor={anchor} close={close} label={label ?? t('More')} />}
    </>
  )
}

/** Any small panel next to a button, such as the date picker. */
export function Popover({ anchor, close, children, align = 'start', label }: { anchor: HTMLElement; close: () => void; children: ReactNode; align?: 'start' | 'end'; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const phone = usePhone()
  const spot = useSpot(phone ? null : anchor, box, align)
  useLayer(box, close)
  useEffect(() => {
    if (phone) return
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && !anchor.contains(event.target as Node) && close()
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [phone, close, anchor])
  const panel = (
    <div ref={box} className={cx('pop', phone && 'is-sheet')} role="dialog" aria-label={label} tabIndex={-1} style={spot ?? undefined}>
      {children}
    </div>
  )
  return phone ? <Scrim close={close}>{panel}</Scrim> : createPortal(panel, document.body)
}

/** A small “i” that explains a word. Works with a tap, a hover and the keyboard. */
export function Why({ children, label }: { children: ReactNode; label?: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <button type="button" className="why" aria-label={label ?? t('What is this?')} onClick={(e) => (e.stopPropagation(), e.preventDefault(), setAnchor(anchor ? null : e.currentTarget))}>
        <Icon name="info" />
      </button>
      {anchor && (
        <Popover anchor={anchor} close={() => setAnchor(null)} label={label ?? t('What is this?')}>
          <div style={{ maxWidth: 300, fontSize: 13, lineHeight: 1.5 }} className="soft">
            {children}
          </div>
        </Popover>
      )}
    </>
  )
}
