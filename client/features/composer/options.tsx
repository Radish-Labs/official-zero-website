import { useRef, useState } from 'react'
import { t } from '../../app/i18n.ts'
import { useBrand } from '../../app/session.tsx'
import { Button, Check, Segmented, Select, TextField } from '../../ui/controls.tsx'
import { fileUrl } from '../../ui/media.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import type { Version } from '../../../shared/compose.ts'
import { optionTexts } from '../previews/options.ts'
import { Label } from './bits.tsx'
import { CATEGORIES, USUAL_CATEGORY, optionsOf, type PublishOptions } from '../../../shared/publish.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'

/** What somebody chose besides text and files, in one line under the account. Without a choice there is no line. */
export function OptionsLine({ options, onOpen }: { options: PublishOptions; onOpen: () => void }) {
  const words = optionTexts(options)
  if (!words.length) return null
  return (
    <button type="button" className="cmp-options" onClick={onOpen}>
      {words.map((text) => (
        <span key={text}>{text}</span>
      ))}
    </button>
  )
}

type Props = { version: Version; onChange: (options: PublishOptions) => void; close: () => void }
/** The settings that a network asks for besides text and files. Every one starts with what is usual there. */
export function OptionsDialog({ version, onChange, close }: Props) {
  const { platform, options } = version
  const name = { platform: PLATFORMS[platform].name }
  const has = new Set(optionsOf(version))
  const set = (patch: PublishOptions) => onChange({ ...options, ...patch })
  const mark = options.paidPartnership ? 'paid' : options.ownBusiness ? 'own' : 'no'
  return (
    <Dialog title={t('Options for {platform}', name)} note={t('Without a choice here, the post goes out the usual way.')} close={close} footer={<Button kind="main" onClick={close}>{t('Done')}</Button>}>
      {has.has('coverMs') && <Cover version={version} onChange={(coverMs) => set({ coverMs })} />}
      {has.has('privacy') && (
        <div className="stack tight">
          <Label>{t('Who can see it')}</Label>
          <Segmented
            label={t('Who can see it')}
            value={options.privacy ?? 'public'}
            onChange={(privacy) => set({ privacy })}
            options={[
              { value: 'public', label: t('Everybody') },
              { value: 'unlisted', label: t('With the link') },
              { value: 'private', label: t('Nobody else') },
            ]}
          />
        </div>
      )}
      {has.has('category') && <Select label={t('Category')} value={options.category ?? USUAL_CATEGORY} onChange={(category) => set({ category })} options={Object.entries(CATEGORIES).map(([value, label]) => ({ value, label: t(label) }))} />}
      {has.has('paidPartnership') && (
        <div className="stack tight">
          <Label>{t('Is it advertising?')}</Label>
          <Segmented
            label={t('Is it advertising?')}
            value={mark}
            onChange={(value) => set({ paidPartnership: value === 'paid', ownBusiness: value === 'own' })}
            options={[
              { value: 'no', label: t('No label') },
              { value: 'own', label: t('For ourselves') },
              { value: 'paid', label: t('Somebody pays') },
            ]}
          />
          <small className="faint">{t('{platform} asks for a label when a post promotes a business, and always when somebody paid for it.', name)}</small>
        </div>
      )}
      {has.has('topic') && <TextField label={t('Topic')} hint={t('One topic of up to 50 characters, without #.')} value={options.topic ?? ''} onChange={(topic) => set({ topic })} maxLength={50} />}
      <div className="cmp-checks">
        {has.has('aiGenerated') && (
          <Check checked={!!options.aiGenerated} onChange={(aiGenerated) => set({ aiGenerated })}>
            {t('Made with AI')}
            <small>{t('{platform} shows a label. It asks for one when AI made pictures, voices or scenes that look real.', name)}</small>
          </Check>
        )}
        {has.has('shareToFeed') && (
          <Check checked={options.shareToFeed !== false} onChange={(shareToFeed) => set({ shareToFeed })}>
            {t('Show it in the grid of the profile too')}
          </Check>
        )}
        {has.has('notifySubscribers') && (
          <Check checked={options.notifySubscribers !== false} onChange={(notifySubscribers) => set({ notifySubscribers })}>
            {t('Tell the subscribers')}
          </Check>
        )}
        {has.has('madeForKids') && (
          <Check checked={!!options.madeForKids} onChange={(madeForKids) => set({ madeForKids })}>
            {t('Made for children')}
            <small>{t('Only for videos that are meant for children. YouTube then switches comments off.')}</small>
          </Check>
        )}
      </div>
    </Dialog>
  )
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
/** The moment of the video that people see before it plays. */
function Cover({ version, onChange }: { version: Version; onChange: (ms: number) => void }) {
  const brand = useBrand()
  const video = useRef<HTMLVideoElement>(null)
  const [file] = version.media
  const [length, setLength] = useState(file.durationMs ?? 0)
  const at = Math.min(version.options.coverMs ?? 0, length)
  const show = (ms: number) => {
    if (video.current) video.current.currentTime = ms / 1000
  }
  return (
    <div className="cmp-cover">
      <video ref={video} src={fileUrl(brand.id, file.assetId)} muted playsInline preload="auto" onLoadedMetadata={(event) => (setLength((old) => old || Math.round(event.currentTarget.duration * 1000)), show(at))} />
      <div className="stack tight">
        <Label note={clock(at)}>{t('Cover')}</Label>
        <input type="range" aria-label={t('Cover')} min={0} max={Math.max(100, length - 100)} step={100} value={at} aria-valuetext={clock(at)} onChange={(event) => (show(Number(event.target.value)), onChange(Number(event.target.value)))} />
        <small className="faint">{t('The picture that people see before the video plays.')}</small>
      </div>
    </div>
  )
}
