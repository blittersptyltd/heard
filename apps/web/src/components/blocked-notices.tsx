'use client'

import Link from 'next/link'
import { useState } from 'react'
import { blockedByNotices, localpart, type HeardClient } from '@heard/core'
import { useRoomsVersion } from '@/lib/client/use-heard'

const DISMISSED_KEY = 'heard.blockedNotices.dismissed'

function readDismissed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

/**
 * Tells someone, on their feed, that another account blocked them. Derived only from their own
 * client's view of being banned from that account's profile rooms; nothing is fetched or sent.
 */
export function BlockedNotices({ heard }: { heard: HeardClient | null }) {
  const version = useRoomsVersion(heard)
  void version
  const [dismissed, setDismissed] = useState<string[]>(() =>
    typeof window === 'undefined' ? [] : readDismissed(),
  )
  if (!heard) return null
  const notices = blockedByNotices(heard.matrix).filter(
    (notice) => !dismissed.includes(`${notice.userId}:${notice.ts}`),
  )
  if (notices.length === 0) return null
  function dismiss(key: string) {
    const next = [...new Set([...readDismissed(), key])].slice(-200)
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next))
    } catch {
      // Private browsing: the notice simply returns next visit.
    }
    setDismissed(next)
  }
  return (
    <div data-testid="blocked-notices" className="mt-4 space-y-2">
      {notices.map((notice) => {
        const name = heard.matrix.getUser(notice.userId)?.displayName ?? localpart(notice.userId)
        const key = `${notice.userId}:${notice.ts}`
        return (
          <div
            key={key}
            role="status"
            data-testid="blocked-notice"
            className="rounded-lg border border-gray-300 bg-gray-50 p-4 text-sm dark:border-gray-700 dark:bg-gray-900"
          >
            <p className="font-medium">
              <Link
                href={`/u/${encodeURIComponent(localpart(notice.userId))}`}
                className="underline"
              >
                {name}
              </Link>{' '}
              has blocked you
            </p>
            <p className="mt-1 text-gray-700 dark:text-gray-200">
              You can no longer see their private posts, connect, message, like or comment on their
              profile.
            </p>
            <button
              type="button"
              onClick={() => dismiss(key)}
              className="mt-3 h-9 rounded-lg border border-gray-300 px-4 dark:border-gray-700"
            >
              Dismiss
            </button>
          </div>
        )
      })}
    </div>
  )
}
