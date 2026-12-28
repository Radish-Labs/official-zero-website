import { useMemo } from 'react'
import { encode } from 'uqr'
import { t } from '../../app/i18n.ts'
import { useSession } from '../../app/session.tsx'
import { Button, CopyButton } from '../../ui/controls.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import type { TrackLink } from '../../../shared/campaigns.ts'

/** The dark squares as one path, joined per line, so that no hairline shows between them. */
function squares(text: string) {
  const { data, size } = encode(text, { ecc: 'M', border: 4 })
  let path = ''
  data.forEach((line, y) => {
    for (let x = 0; x < size; x++) {
      if (!line[x]) continue
      let width = 1
      while (line[x + width]) width++
      path += `M${x} ${y}h${width}v1h-${width}z`
      x += width
    }
  })
  return { data, size, path }
}
/** Always black on white with its quiet edge, whatever the theme is, because cameras need that. */
const asSvg = ({ size, path }: { size: number; path: string }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="1200" height="1200" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function QrDialog({ link, campaign, close }: { link: TrackLink; campaign: string; close: () => void }) {
  const demo = useSession().mode === 'demo'
  const code = useMemo(() => squares(link.shortUrl), [link.shortUrl])
  const name = `${campaign}-${link.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || link.code}`
  const png = () => {
    const scale = Math.max(8, Math.round(1200 / code.size))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = code.size * scale
    const paint = canvas.getContext('2d')!
    paint.fillStyle = '#fff'
    paint.fillRect(0, 0, canvas.width, canvas.height)
    paint.fillStyle = '#000'
    code.data.forEach((line, y) => line.forEach((dark, x) => dark && paint.fillRect(x * scale, y * scale, scale, scale)))
    canvas.toBlob((blob) => blob && save(blob, `${name}.png`), 'image/png')
  }
  return (
    <Dialog
      title={t('QR code')}
      note={link.label}
      close={close}
      footer={
        <>
          <Button icon="download" onClick={() => save(new Blob([asSvg(code)], { type: 'image/svg+xml' }), `${name}.svg`)}>{t('SVG for print')}</Button>
          <Button kind="main" icon="download" onClick={png}>{t('PNG picture')}</Button>
        </>
      }
    >
      <div className="cp-qr">
        <svg viewBox={`0 0 ${code.size} ${code.size}`} role="img" aria-label={t('QR code for {name}', { name: link.label })} shapeRendering="crispEdges">
          <rect width={code.size} height={code.size} fill="#fff" />
          <path d={code.path} fill="#000" />
        </svg>
      </div>
      <div className="setting">
        <div>
          <strong className="mono cp-break">{link.shortUrl.replace(/^https?:\/\//, '')}</strong>
          <small>{t('The short address behind this code. You can still change where it leads after printing.')}{demo && ` ${t('This address exists only in the demo.')}`}</small>
        </div>
        <CopyButton small text={link.shortUrl} />
      </div>
    </Dialog>
  )
}
