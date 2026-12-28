import { useEffect, useState } from 'react'
import { send, useAction, useApi } from '../../app/api.ts'
import { t } from '../../app/i18n.ts'
import { useAt, useBrand, useCan } from '../../app/session.tsx'
import { Button, TextArea } from '../../ui/controls.tsx'
import { Empty, Ready, ago, nameOf } from '../../ui/data.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { num } from '../../../shared/money.ts'
import type { Stamp } from '../../../shared/types.ts'

type Voice = { text: string; by: Stamp | null; at: number | null }
const LIMIT = 4000

/** How the brand writes. Its manager explains it once, and every app reads it before it writes. */
export function VoiceEditor() {
  const address = useAt()('/voice')
  const voice = useApi<Voice>(address)
  return <Ready of={voice}>{(data) => <Editor key={`${address} ${data.at}`} voice={data} saved={(next) => voice.set(next)} />}</Ready>
}

function Editor({ voice, saved }: { voice: Voice; saved: (next: Voice) => void }) {
  const at = useAt()
  const brand = useBrand()
  const manager = useCan()('manage')
  const [text, setText] = useState(voice.text)
  useEffect(() => setText(voice.text), [voice.text])
  const [save, busy] = useAction(async () => {
    saved(await send('PUT', at('/voice'), { text }))
    toast(t('Saved. Claude and ChatGPT follow this from now on.'))
  }, toastError)
  const by = voice.at && voice.text ? t('Last changed by {name}, {when}', { name: nameOf(voice.by), when: ago(voice.at) }) : ''
  if (!manager)
    return voice.text ? (
      <div className="stack">
        <p className="soft">{t('Claude and ChatGPT read this before they write for {brand}.', { brand: brand.name })}</p>
        <div className="card ag-voice">{voice.text}</div>
        <p className="faint">{by}</p>
      </div>
    ) : (
      <Empty icon="comment" title={t('Nobody wrote down the voice of {brand} yet', { brand: brand.name })} note={t('A manager can do it here. Until then Claude and ChatGPT follow your approved posts.')} />
    )
  const size = [...text].length
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), void save())}>
      <p className="soft">{t('Claude and ChatGPT read this before they write for {brand}. Explain it as you would to a new colleague.', { brand: brand.name })}</p>
      <TextArea
        label={t('Voice and rules')}
        rows={11}
        value={text}
        onChange={setText}
        count={size > LIMIT * 0.8 ? `${num(size)} / ${num(LIMIT)}` : undefined}
        wrong={size > LIMIT ? t('This text is too long. {max} characters is the limit.', { max: num(LIMIT) }) : null}
        placeholder={t('For example: how you address people, words that you like and words that you never use, what may not be promised, hashtags that always belong.')}
      />
      <div className="row">
        <p className="faint grow">{by}</p>
        <Button kind="main" type="submit" busy={busy} disabled={text === voice.text || size > LIMIT}>{t('Save')}</Button>
      </div>
    </form>
  )
}
