'use client'

import { useLinkStatus } from 'next/link'
import type { ReactNode } from 'react'
import { FeedSkeleton } from './feed-loading'

/** Inside a Next Link, pending follows navigation, including cancellation and Back. */
export function ProfileLinkAvatar({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus()
  return (
    <span className="relative inline-flex shrink-0">
      {children}
      {pending && (
        <span
          role="status"
          className="pointer-events-none absolute inset-0 grid place-items-center rounded-full bg-black/60"
        >
          <span className="spinner !size-5 !border-white/40 !border-t-white" aria-hidden="true" />
          <span className="sr-only">Opening profile…</span>
        </span>
      )}
    </span>
  )
}

export function ProfilePlaceholder({ label = 'Loading profile…' }: { label?: string }) {
  return (
    <div className="profile-tile !aspect-auto gap-5" role="status">
      <div className="flex items-center gap-4" aria-hidden="true">
        <span className="skeleton-block size-16 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-3">
          <span className="skeleton-block h-5 w-3/4 rounded-full" />
          <span className="skeleton-block h-3 w-full rounded-full" />
        </div>
      </div>
      <div aria-hidden="true" className="space-y-2">
        <span className="skeleton-block h-3 rounded-full" />
        <span className="skeleton-block h-3 w-5/6 rounded-full" />
        <span className="skeleton-block h-3 w-2/3 rounded-full" />
      </div>
      <span className="flex items-center gap-2 text-sm">
        <span aria-hidden="true" className="spinner" />
        {label}
      </span>
    </div>
  )
}

export function ProfileSkeleton({ label }: { label?: string }) {
  return <FeedSkeleton leading={<ProfilePlaceholder label={label} />} />
}
