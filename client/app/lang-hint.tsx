import { useState } from 'react'
import { Button, IconButton } from '../ui/controls.tsx'
import { Icon } from '../ui/icons.tsx'
import { changeLang } from './lang.ts'
import { lang } from './i18n.ts'

const KEY = 'zfm-lang-hint'
/** Once, to people whose page opened in English. Written in Indonesian on purpose. */
export function LangHint() {
  const [show, setShow] = useState(() => lang() === 'en' && localStorage.getItem(KEY) !== 'done' && localStorage.getItem('zfm-lang') === null)
  if (!show) return null
  const done = () => {
    localStorage.setItem(KEY, 'done')
    setShow(false)
  }
  return (
    <div className="lang-hint" role="status" lang="id">
      <i>
        <Icon name="globe" />
      </i>
      <div>
        <strong>Bahasa Indonesia sudah tersedia</strong>
        <small>Bisa diganti kapan saja di Settings.</small>
      </div>
      <Button kind="main" small onClick={() => (done(), changeLang('id'))}>
        Pakai
      </Button>
      <IconButton icon="close" label="Tutup" bare small onClick={done} />
    </div>
  )
}
