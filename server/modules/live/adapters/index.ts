import type { LivePlatform } from '../../../../shared/live.ts'
import type { Adapter } from './types.ts'
import { youtube } from './youtube.ts'
import { facebook } from './facebook.ts'
import { manual } from './manual.ts'

export const ADAPTERS: Record<LivePlatform, Adapter> = { youtube, facebook, tiktok: manual('tiktok'), instagram: manual('instagram'), shopee: manual('shopee') }
export * from './types.ts'
