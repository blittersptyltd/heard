'use client'

import type { PageOption } from './page-options-menu'

type Filters = {
  mediaOnly: boolean
  onMediaOnlyChange: (checked: boolean) => void
  humanOnly: boolean
  onHumanOnlyChange: (checked: boolean) => void
}

// The desktop toolbar and phone menu share the same two filters.
function feedFilterOptions({
  mediaOnly,
  onMediaOnlyChange,
  humanOnly,
  onHumanOnlyChange,
}: Filters) {
  return [
    {
      id: 'media-only',
      label: 'Media',
      checked: mediaOnly,
      icon: (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <circle cx="8" cy="8" r="1.5" />
          <path d="m3 17 6-6 4 4 3-3 5 5" />
        </svg>
      ),
      onSelect: () => onMediaOnlyChange(!mediaOnly),
    },
    {
      id: 'human-only',
      label: 'Human',
      icon: (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21v-2a8 8 0 0 1 16 0v2" strokeLinecap="round" />
        </svg>
      ),
      checked: humanOnly,
      onSelect: () => onHumanOnlyChange(!humanOnly),
    },
  ] satisfies PageOption[]
}

export function FeedFilters(props: Filters) {
  return feedFilterOptions(props).map(({ id, checked, label, onSelect }) => (
    <label key={id} className="herds-media-only">
      <input type="checkbox" checked={checked} onChange={onSelect} />
      {label}
    </label>
  ))
}

export function feedPageOptions(
  filters: Filters,
  feed: 'people' | 'communities',
  onBrowse: () => void,
): PageOption[] {
  const people = feed === 'people'
  return [
    ...feedFilterOptions(filters),
    {
      id: people ? 'find-people' : 'find-herds',
      label: people ? 'Find people' : 'Find communities',
      icon: (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
      ),
      onSelect: onBrowse,
    },
  ]
}
