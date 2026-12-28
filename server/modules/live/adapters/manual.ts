import { fail } from '../../../core/errors.ts'
import { LIVE_RULES, type LivePlatform } from '../../../../shared/live.ts'
import type { Adapter } from './types.ts'

/**
 * TikTok, Instagram and Shopee. A person goes live in their app, and the dashboard helps with the plan, the checklist, the rundown
 * and the results. Nothing here talks to these platforms, so every question ends in a sentence that says who does it.
 */
export function manual(platform: Exclude<LivePlatform, 'youtube' | 'facebook'>): Adapter {
  const rule = LIVE_RULES[platform]
  const no = async (): Promise<never> => fail(409, '{platform} lives start and end in the app of {platform}. This dashboard cannot do it.', { platform: rule.name }, 'by-hand')
  return { rule, allowed: no, make: no, find: no, change: no, read: no, start: no, end: no, remove: no, results: no }
}
