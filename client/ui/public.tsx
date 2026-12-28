import { useState, type ClipboardEvent, type ComponentProps } from 'react'
import { TextArea, TextField } from './controls.tsx'
import { t } from '../app/i18n.ts'
import { withoutMarks } from '../../shared/marks.ts'

/**
 * A text that people read later, on a network or on the website. Pasting takes out the marks that ChatGPT copies along, such as ** around
 * bold words. The line under the field says so, until somebody goes on writing, and one press puts them back.
 */
function usePaste(value: string, onChange: (value: string) => void, most?: number) {
  const [taken, setTaken] = useState<{ clean: string; whole: string; field: HTMLElement } | null>(null)
  const onPaste = (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const field = event.currentTarget
    // A field with one line has a space where the text had a new one.
    const fit = (text: string) => (field.matches('input') ? text.trim().replace(/\s*\n\s*/g, ' ') : text)
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
    const clean = withoutMarks(text)
    if (clean === text) return
    event.preventDefault()
    const around = (middle: string) => (field.value.slice(0, field.selectionStart ?? 0) + middle + field.value.slice(field.selectionEnd ?? 0)).slice(0, most)
    const [whole, next] = [around(fit(text)), around(fit(clean))]
    // This way Ctrl+Z takes it back like every other paste.
    if (!document.execCommand('insertText', false, fit(clean))) onChange(next)
    setTaken({ clean: next, whole, field })
  }
  const hint = taken?.clean === value && (
    <span role="status">
      {t('Formatting marks were taken out.')}{' '}
      <button type="button" className="tap" onClick={() => (onChange(taken.whole), taken.field.focus({ preventScroll: true }))}>
        {t('Put them back')}
      </button>
    </span>
  )
  return { onPaste, ...(hint ? { hint } : {}) }
}

export const PublicField = (props: ComponentProps<typeof TextField>) => <TextField {...props} {...usePaste(props.value, props.onChange, props.maxLength)} />
export const PublicArea = (props: ComponentProps<typeof TextArea>) => <TextArea {...props} {...usePaste(props.value, props.onChange, props.maxLength)} />
