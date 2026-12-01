import { HERD_FEED_FILTER_LABELS, type HerdFeedFilter } from '@heard/core'

export type HerdView = HerdFeedFilter | 'saved'
export const HERD_VIEWS: HerdView[] = [
  'latest',
  'trending',
  'liked',
  'saved',
  'random',
  'followed',
  // 'followed-mix',
]
export const HERD_VIEW_LABELS = { ...HERD_FEED_FILTER_LABELS, saved: 'Saved' }
