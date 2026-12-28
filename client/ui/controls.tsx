import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { Icon, type IconName } from './icons.tsx'
import { tooSoon } from './press.ts'
import { Link } from '../app/router.tsx'
import { t } from '../app/i18n.ts'
import { idr, num, readIdr } from '../../shared/money.ts'

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

type Kind = 'main' | 'ghost' | 'plain' | 'danger'
type ButtonProps = { kind?: Kind; icon?: IconName; busy?: boolean; small?: boolean; tall?: boolean; wide?: boolean; to?: string; href?: string; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>

export function Button({ kind = 'ghost', icon, busy, small, tall, wide, to, href, className, children, disabled, ...rest }: ButtonProps) {
  const classes = cx('btn', `is-${kind}`, small && 'is-small', tall && 'is-tall', wide && 'is-wide', busy && 'is-busy', className)
  const inside = (
    <>
      {icon && <Icon name={icon} />}
      {children}
      {busy && <span className="spin" />}
    </>
  )
  if (to && !disabled) return <Link to={to} className={classes}>{inside}</Link>
  if (href && !disabled)
    return (
      <a href={href} target="_blank" rel="noreferrer" className={classes}>
        {inside}
      </a>
    )
  return (
    <button type="button" className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {inside}
    </button>
  )
}

/** A round button with only an icon. `label` is what a screen reader says and what shows on hover. */
export function IconButton({ icon, label, bare, small, className, to, ...rest }: { icon: IconName; label: string; bare?: boolean; small?: boolean; to?: string; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const classes = cx('icb', bare && 'is-bare', small && 'is-small', icon === 'close' && 'is-close', className)
  if (to) return <Link to={to} className={classes} aria-label={label} title={label}><Icon name={icon} /></Link>
  return (
    <button type="button" className={classes} aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  )
}

/** Deleting asks once more: the first press turns the button solid, the second one does it. */
export function DangerButton({ children, confirm, onConfirm, icon = 'trash', ...rest }: { confirm: string; onConfirm: () => void } & Omit<ButtonProps, 'onClick' | 'kind'>) {
  const [armed, setArmed] = useState(false)
  const asked = useRef(0)
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 5000)
    return () => clearTimeout(timer)
  }, [armed])
  const press = () => {
    const early = armed && tooSoon(asked.current)
    asked.current = performance.now()
    if (early) return
    setArmed(!armed)
    if (armed) onConfirm()
  }
  return (
    <Button {...rest} kind="danger" icon={icon} className={armed ? 'is-armed' : ''} onBlur={() => setArmed(false)} onClick={press}>
      {armed ? confirm : children}
    </Button>
  )
}

type FieldProps = { label?: ReactNode; hint?: ReactNode; wrong?: string | null; count?: ReactNode; className?: string }
export function Field({ label, hint, wrong, count, className, children }: FieldProps & { children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode }) {
  const id = useId()
  const note = wrong || hint ? `${id}-note` : undefined
  return (
    <div className={cx('field', className)}>
      {label && (
        <label htmlFor={id}>
          {label}
          {count && <em>{count}</em>}
        </label>
      )}
      {children({ id, 'aria-describedby': note, ...(wrong ? { 'aria-invalid': true as const } : {}) })}
      {wrong ? <span className="wrong" id={note} role="alert">{wrong}</span> : hint ? <span className="hint" id={note}>{hint}</span> : null}
    </div>
  )
}

type Value = { value: string; onChange: (value: string) => void }
export function TextField({ label, hint, wrong, count, className, small, mono, value, onChange, ...rest }: FieldProps & Value & { small?: boolean; mono?: boolean; ref?: Ref<HTMLInputElement> } & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  return (
    <Field {...{ label, hint, wrong, count, className }}>
      {(props) => <input {...props} className={cx('input', small && 'is-small', mono && 'is-mono')} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" {...rest} />}
    </Field>
  )
}
export function TextArea({ label, hint, wrong, count, className, value, onChange, ...rest }: FieldProps & Value & { ref?: Ref<HTMLTextAreaElement> } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'>) {
  return (
    <Field {...{ label, hint, wrong, count, className }}>
      {(props) => <textarea {...props} className="area" value={value} onChange={(e) => onChange(e.target.value)} {...rest} />}
    </Field>
  )
}
export type Option = { value: string; label: string; disabled?: boolean; group?: string }
export function Select({ label, hint, wrong, className, small, value, onChange, options, empty, ...rest }: FieldProps & Value & { small?: boolean; options: Option[]; empty?: string } & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'>) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))]
  const draw = (list: Option[]) => list.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)
  return (
    <Field {...{ label, hint, wrong, className }}>
      {(props) => (
        <select {...props} className={cx('select', small && 'is-small')} value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
          {empty !== undefined && <option value="">{empty}</option>}
          {groups.map((g) => (g ? <optgroup key={g} label={g}>{draw(options.filter((o) => o.group === g))}</optgroup> : draw(options.filter((o) => !o.group))))}
        </select>
      )}
    </Field>
  )
}

/** Rupiah. People may type 1.250.000, 75rb or 1,5 jt. Empty means that nobody set an amount. */
export function MoneyField({ label, hint, value, onChange, wrong, ...rest }: FieldProps & { value: number | null; onChange: (value: number | null) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  const [text, setText] = useState(value == null ? '' : num(value))
  const [bad, setBad] = useState(false)
  const typed = useRef(false)
  useEffect(() => {
    if (!typed.current) setText(value == null ? '' : num(value))
  }, [value])
  return (
    <Field label={label} wrong={wrong || (bad ? t('Write an amount, for example 1.250.000 or 1,5 jt.') : null)} hint={hint ?? (value != null && value >= 1000 && text !== num(value) ? idr(value) : undefined)}>
      {(props) => (
        <div className="combo">
          <span className="faint">Rp</span>
          <input
            {...props}
            inputMode="text"
            autoComplete="off"
            className="mono"
            value={text}
            onChange={(e) => {
              typed.current = true
              setText(e.target.value)
              const amount = e.target.value.trim() ? readIdr(e.target.value) : null
              setBad(!!e.target.value.trim() && amount === null)
              if (!e.target.value.trim() || amount !== null) onChange(amount)
            }}
            onBlur={() => {
              typed.current = false
              if (!bad) setText(value == null ? '' : num(value))
            }}
            {...rest}
          />
        </div>
      )}
    </Field>
  )
}

export function Search({ value, onChange, placeholder, small, className }: Value & { placeholder: string; small?: boolean; className?: string }) {
  return (
    <div className={cx('combo', small && 'is-small', className)} role="search">
      <Icon name="search" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoComplete="off" />
      {value && <IconButton icon="close" label={t('Clear')} bare small onClick={() => onChange('')} />}
    </div>
  )
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="switch">
      <span className="sr">{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}
export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

/** One choice out of a few. The thumb glides to the chosen one. */
export function Segmented<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (value: T) => void; options: { value: T; label: ReactNode; icon?: IconName; count?: number }[]; label: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false)
  const measure = () => {
    const chosen = box.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (chosen) setThumb({ x: chosen.offsetLeft, w: chosen.offsetWidth })
  }
  useLayoutEffect(measure, [value, options.length, document.documentElement.lang])
  useEffect(() => {
    const watcher = new ResizeObserver(measure)
    if (box.current) watcher.observe(box.current)
    const timer = setTimeout(() => setReady(true), 60)
    return () => (watcher.disconnect(), clearTimeout(timer))
  }, [])
  return (
    <div className={cx('seg', className)} role="group" aria-label={label} ref={box}>
      {thumb && <span className={cx('seg-thumb', ready && 'is-ready')} style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }} />}
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => o.value !== value && onChange(o.value)}>
          {o.icon && <Icon name={o.icon} />}
          {o.label}
          {o.count !== undefined && <i>{num(o.count)}</i>}
        </button>
      ))}
    </div>
  )
}

export function Chip({ pressed, onClick, children, icon }: { pressed: boolean; onClick: () => void; children: ReactNode; icon?: IconName }) {
  return (
    <button type="button" className="chip" aria-pressed={pressed} onClick={onClick}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  )
}

/** A text that copies itself. */
export function CopyButton({ text, label, small, kind = 'ghost' }: { text: string; label?: string; small?: boolean; kind?: Kind }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      kind={kind}
      small={small}
      icon={done ? 'check' : 'copy'}
      onClick={async () => {
        await copyText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1600)
      }}
    >
      {done ? t('Copied') : (label ?? t('Copy'))}
    </Button>
  )
}
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const box = document.createElement('textarea')
    box.value = text
    box.style.cssText = 'position:fixed;opacity:0'
    document.body.append(box)
    box.select()
    document.execCommand('copy')
    box.remove()
  }
}
