'use client'

import Link from 'next/link'
import { useEffect, useRef } from 'react'
import type { HeardClient } from '@heard/core'
import { localpart } from '@/lib/client/profile'

/** The other person in a conversation, beside the chat. Filled in by BLI-1700. */
export function ConversationProfilePanel({
  heard,
  userId,
  name,
  onClose,
}: {
  heard: HeardClient | null
  userId: string
  name: string
  onClose: () => void
}) {
  void heard
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [userId])
  return (
    <div className="messenger-panel-inner">
      <div className="messenger-panel-head">
        <h2 ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">
          Profile
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close profile"
          className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-gray-500/10"
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <p className="font-medium">{name}</p>
      <Link
        href={`/u/${encodeURIComponent(localpart(userId))}`}
        className="inline-flex min-h-11 items-center self-start rounded-full border px-4 text-sm"
      >
        View profile
      </Link>
    </div>
  )
}
