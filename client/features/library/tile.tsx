import type { ReactNode } from 'react'
import { Thumb } from '../../ui/media.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { cx } from '../../ui/controls.tsx'
import { t, tn } from '../../app/i18n.ts'
import { bytes, num } from '../../../shared/money.ts'
import { PLATFORMS } from '../../../shared/platforms.ts'
import type { Asset } from '../../../shared/types.ts'

/** Files that this page has already seen, so the composer can show them without asking again. */
const seen = new Map<string, Asset>()
export const remember = (assets: Asset[]) => assets.forEach((asset) => seen.set(asset.id, asset))
export const known = (id: string) => seen.get(id)

export const sizeOf = (asset: Pick<Asset, 'width' | 'height'>) => (asset.width && asset.height ? `${num(asset.width)} × ${num(asset.height)}` : null)

/** One file of the library: its picture, its name, how big it is and where it is used. */
export function AssetTile({ asset, onPress, number, chosen, choosing, children }: { asset: Asset; onPress: () => void; number?: number; chosen?: boolean; choosing?: boolean; children?: ReactNode }) {
  return (
    <div className={cx('lib-tile', chosen && 'is-chosen')}>
      <button type="button" className="lib-open" onClick={onPress} aria-pressed={choosing ? !!chosen : undefined} aria-label={asset.title}>
        <Thumb media={{ assetId: asset.id, kind: asset.kind, thumb: asset.thumb }} durationMs={asset.durationMs} alt="" />
        {(choosing || chosen) && <span className="lib-check">{chosen ? (number ?? <Icon name="check" />) : null}</span>}
      </button>
      <div className="lib-words">
        <strong className="clip">{asset.title}</strong>
        <small>
          {bytes(asset.bytes)}
          <span className="lib-used">
            {asset.uses ? (
              <>
                {(asset.platforms ?? []).slice(0, 4).map((platform) => (
                  <PlatformIcon key={platform} platform={platform} size={12} />
                ))}
                <span className="sr">{(asset.platforms ?? []).map((platform) => PLATFORMS[platform].name).join(', ')}</span>
                {tn(asset.uses, '{n} post', '{n} posts')}
              </>
            ) : (
              t('Not used yet')
            )}
          </span>
        </small>
      </div>
      {children}
    </div>
  )
}
