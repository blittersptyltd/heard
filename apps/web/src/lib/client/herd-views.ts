import { HERD_FEED_FILTER_LABELS, HERD_FEED_FILTERS, type HerdFeedFilter } from '@heard/core'

export type HerdView = HerdFeedFilter | 'saved'
export const HERD_VIEWS: HerdView[] = HERD_FEED_FILTERS.flatMap<HerdView>((filter) =>
  filter === 'liked' ? [filter, 'saved'] : [filter],
)
export const HERD_VIEW_LABELS = { ...HERD_FEED_FILTER_LABELS, saved: 'Saved' }
