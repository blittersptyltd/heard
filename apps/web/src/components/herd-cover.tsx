'use client'

import { useEffect, useState } from 'react'
import { downloadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { useMediaUrl } from '@/lib/client/media'

/**
 * The herd's feature picture: the image its admins chose, else a stable photo from recent posts
 * (members only, decrypted on this device), else the first letter of its name. Private cover
 * bytes stay on this device and are released when the source or membership changes.
 */
export function HerdCover({
  heard,
  mxc,
  photo,
  name,
}: {
  heard: HeardClient
  mxc: string | null
  photo: Attachment | null
  name: string
}) {
  const assigned = useMediaUrl(heard, mxc, 768)
  const descriptor = !mxc && photo ? JSON.stringify(photo.thumbnail ?? photo) : ''
  const [loaded, setLoaded] = useState<{ descriptor: string; url: string } | null>(null)
  useEffect(() => {
    if (!descriptor) return
    let active = true
    let url: string | null = null
    async function load() {
      try {
        const blob = await downloadAttachment(heard.matrix, JSON.parse(descriptor) as Attachment)
        if (!active) return
        url = URL.createObjectURL(blob)
        setLoaded({ descriptor, url })
      } catch {
        // Keep the initial when a deleted or unavailable attachment cannot be opened.
      }
    }
    void load()
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [heard, descriptor])
  const src = mxc ? assigned : loaded?.descriptor === descriptor ? loaded.url : null
  return <HerdCoverView src={src} name={name} />
}

export function HerdCoverView({ src, name }: { src: string | null; name: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- authenticated or locally decrypted bytes
    <img src={src} alt="" data-testid="group-cover" className="herd-cover" />
  ) : (
    <div
      aria-hidden="true"
      data-testid="group-cover-initial"
      className="herd-cover herd-cover-initial"
    >
      {name.charAt(0).toUpperCase()}
    </div>
  )
}

/** Follow puts a herd's posts in the Followed filters. It does not join the herd. */
export function FollowButton({
  name,
  following,
  busy,
  onToggle,
}: {
  name: string
  following: boolean
  busy?: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      data-testid="follow-herd"
      aria-pressed={following}
      aria-label={`${following ? 'Following' : 'Follow'} ${name}`}
      disabled={busy}
      onClick={onToggle}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium disabled:opacity-50 ${
        following ? 'border-gray-900 dark:border-white' : 'border-gray-400 dark:border-gray-500'
      }`}
    >
      {following ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 12 5 5 9-10" />
        </svg>
      ) : null}
      {following ? 'Following' : 'Follow'}
    </button>
  )
}
