'use client'

import { useEffect, useState, type ReactNode } from 'react'
import type { feedSyncState } from '@heard/core'

/**
 * Loading states for feeds. Skeleton post cards hold the shape of the feed while the first posts
 * load (header, photo, text), so it reads as "loading" at a glance and there's nothing to swipe
 * yet. The spinner marks smaller waits, such as older posts loading at the end of the feed.
 * Both announce once through a polite status. Feed cards stay still; spinners respect reduced motion.
 */

export function FeedSkeleton({
  count = 8,
  leading,
  label = 'Loading posts…',
  presentation = 'home',
}: {
  count?: number
  leading?: ReactNode
  presentation?: 'home' | 'stream'
  label?: string
}) {
  return (
    <div
      role={leading ? undefined : 'status'}
      aria-busy={leading ? undefined : true}
      data-testid="feed-skeleton"
      className={`feed-skeleton feed-skeleton-${presentation}`}
    >
      {leading ?? <span className="sr-only">{label}</span>}
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton-card" aria-hidden="true">
          <div className="flex items-center gap-3 px-4 pt-4">
            <span className="skeleton-block h-10 w-10 shrink-0 rounded-full" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="skeleton-block h-3.5 w-3/4 rounded-full" />
              <span className="skeleton-block h-3 w-20 rounded-full" />
            </span>
          </div>
          {i % 4 !== 2 ? <span className="skeleton-block skeleton-media mt-4" /> : null}
          <span className="flex flex-col gap-2 p-4">
            <span className="skeleton-block h-3 w-full rounded-full" />
            <span className="skeleton-block h-3 w-11/12 rounded-full" />
            <span className="skeleton-block h-3 w-2/3 rounded-full" />
          </span>
          <div className="flex gap-4 px-4 pb-4">
            <span className="skeleton-block h-3 w-8 rounded-full" />
            <span className="skeleton-block h-3 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Mounted only during catch-up. Skip the flash for fast syncs. */
export function FeedRefresh({
  state,
}: {
  state: Exclude<ReturnType<typeof feedSyncState>, 'live'>
}) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 400)
    return () => window.clearTimeout(timer)
  }, [])
  if (!visible) return null
  return (
    <div role="status" data-testid="feed-refresh" className="feed-refresh">
      {state !== 'stopped' && <span className="spinner" aria-hidden="true" />}
      {state === 'checking'
        ? 'Checking for new posts…'
        : state === 'reconnecting'
          ? 'Reconnecting to update posts…'
          : 'Updates paused. Reload to reconnect.'}
    </div>
  )
}

export function Spinner({
  label,
  testId = 'spinner',
  size = 'md',
}: {
  /** Read out by screen readers, and shown beside the ring. */
  label: string
  testId?: string
  size?: 'md' | 'lg'
}) {
  return (
    <div role="status" data-testid={testId} className="spinner-row">
      <span className={`spinner ${size === 'lg' ? 'spinner-lg' : ''}`} aria-hidden="true" />
      <span className="spinner-label">{label}</span>
    </div>
  )
}

/** Quiet conversation placeholders; older-history loads never replace existing messages. */
export function ChatSkeleton({
  compact = false,
  label = 'Connecting…',
}: {
  compact?: boolean
  label?: string
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      data-testid="chat-skeleton"
      className="w-full space-y-4 px-3 py-3"
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: compact ? 1 : 3 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className={`space-y-2 rounded-2xl bg-gray-100 p-4 dark:bg-gray-800/60 ${index === 1 ? 'ml-auto w-1/2' : 'w-3/4'} max-w-md`}
        >
          <span className="skeleton-block h-3 w-4/5 rounded-full" />
          <span className="skeleton-block h-3 w-3/5 rounded-full" />
          {!compact && index !== 1 ? (
            <span className="skeleton-block h-3 w-2/3 rounded-full" />
          ) : null}
        </div>
      ))}
    </div>
  )
}

export function ConversationsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-2" data-testid="conversations-skeleton">
      <span className="sr-only">Loading conversations…</span>
      {Array.from({ length: 4 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="flex items-center gap-3 rounded-2xl px-3 py-4"
        >
          <span className="skeleton-block h-11 w-11 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <span className="skeleton-block h-3 w-1/2 rounded-full" />
            <span className="skeleton-block h-3 w-4/5 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
}
