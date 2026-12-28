import type { BoardStatus } from '../../shared/posts.ts'

export type Mark = { tone?: 'ink' | 'red' | 'amber' | 'mint' | 'cyan' | 'orange'; ring?: boolean }

/**
 * What the status of a post or a page is called and what its dot looks like, the same in every part. A ring is still open: somebody
 * has to write it or to decide. A colour says what was decided, or that something went wrong. What is out there needs no colour any more.
 */
export const STATUS: Record<BoardStatus, Mark & { label: string }> = {
  draft: { label: 'Draft', ring: true },
  review: { label: 'To review', tone: 'ink', ring: true },
  sent_back: { label: 'Sent back', tone: 'orange' },
  hold: { label: 'On hold', tone: 'amber' },
  approved: { label: 'Approved', tone: 'mint' },
  scheduled: { label: 'Scheduled', tone: 'cyan' },
  live: { label: 'Live' },
  failed: { label: 'Not sent', tone: 'red' },
}
