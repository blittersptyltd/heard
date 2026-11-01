'use client'

import { useRef, type KeyboardEvent } from 'react'

/**
 * The visible equivalent of swiping between views: tabs (arrow keys move between them), dots,
 * and a polite announcement when the view changes. On desktop it is the only control.
 */
export function ViewTabs<T extends string>({
  label,
  views,
  labels,
  current,
  onSelect,
  testId,
}: {
  label: string
  views: readonly T[]
  labels: Record<T, string>
  current: T
  onSelect: (view: T) => void
  testId?: string
}) {
  const list = useRef<HTMLDivElement>(null)
  const index = Math.max(0, views.indexOf(current))
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowLeft'
          ? -1
          : event.key === 'Home'
            ? -index
            : event.key === 'End'
              ? views.length - 1 - index
              : 0
    if (!step) return
    event.preventDefault()
    const next = Math.max(0, Math.min(views.length - 1, index + step))
    onSelect(views[next]!)
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }
  return (
    <div className="view-tabs" data-testid={testId}>
      <div
        ref={list}
        role="tablist"
        aria-label={label}
        className="view-tabs-list"
        data-swipe-ignore=""
        onKeyDown={onKeyDown}
      >
        {views.map((view) => (
          <button
            key={view}
            type="button"
            role="tab"
            data-testid={`view-tab-${view}`}
            aria-selected={view === current}
            tabIndex={view === current ? 0 : -1}
            onClick={() => onSelect(view)}
          >
            {labels[view]}
          </button>
        ))}
      </div>
      <div className="view-position" aria-hidden="true">
        <span className="view-title" data-testid="view-title">
          {labels[current]}
        </span>
        <div className="view-dots">
          {views.map((view) => (
            <span key={view} data-active={view === current ? '' : undefined} />
          ))}
        </div>
      </div>
      <p className="sr-only" aria-live="polite" data-testid="view-announcement">
        {labels[current]}, {index + 1} of {views.length}
      </p>
    </div>
  )
}
