'use client'

import Link from 'next/link'
import { isPersonaUserId, type HeardClient } from '@heard/core'
import { useMediaUrl } from '@/lib/client/media'
import { handleOf } from '@/lib/client/profile'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { PhotoViewerDialog } from '@/components/post-images'

export function Avatar({
  heard,
  mxc,
  name,
  size = 40,
  enlarge = false,
  src: suppliedSrc,
}: {
  heard: HeardClient | null
  mxc: string | null
  name: string
  size?: number
  enlarge?: boolean
  /** A public media URL that does not need an authenticated Matrix request. */
  src?: string
}) {
  const mediaUrl = useMediaUrl(heard, mxc, size * 2)
  const url = suppliedSrc ?? mediaUrl
  const [zoomed, setZoomed] = useState(false)
  const initial = name.replace(/^@/, '').charAt(0).toUpperCase() || '?'
  const avatar = (
    <span
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 text-sm font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- object URL from authenticated media
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        initial
      )}
    </span>
  )
  if (!enlarge || (!mxc && !suppliedSrc)) return avatar
  return (
    <>
      <button
        type="button"
        aria-label="Enlarge profile photo"
        className="shrink-0 cursor-zoom-in rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => setZoomed(true)}
      >
        {avatar}
      </button>
      {zoomed &&
        createPortal(
          <ProfilePhotoViewer
            heard={heard}
            mxc={mxc}
            src={suppliedSrc}
            name={name}
            onClose={() => setZoomed(false)}
          />,
          document.body,
        )}
    </>
  )
}

function ProfilePhotoViewer({
  heard,
  mxc,
  src,
  name,
  onClose,
}: {
  heard: HeardClient | null
  mxc: string | null
  src?: string
  name: string
  onClose: () => void
}) {
  const fullMediaUrl = useMediaUrl(heard, mxc, null)
  const fullSrc = src ?? fullMediaUrl
  return (
    <PhotoViewerDialog onClose={onClose} label="Full-size profile photo">
      {fullSrc ? (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated object URL or public proxy
        <img src={fullSrc} alt={`${name}'s profile photo`} />
      ) : (
        <div className="h-40 w-40 animate-pulse rounded-full bg-gray-800" />
      )}
    </PhotoViewerDialog>
  )
}

export function PersonRow({
  heard,
  userId,
  displayName,
  avatarUrl,
  children,
  href,
}: {
  heard: HeardClient | null
  userId: string
  displayName: string | null
  avatarUrl: string | null
  href?: string
  children?: React.ReactNode
}) {
  const name = displayName ?? userId
  const content = (
    <>
      <Avatar heard={heard} mxc={avatarUrl} name={name} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          {name}
          {isPersonaUserId(userId) ? ' · AI' : ''}
        </p>
        <p className="truncate text-xs text-gray-500 dark:text-gray-400">{handleOf(userId)}</p>
      </div>
      {children}
    </>
  )
  return href ? (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 rounded-lg py-3 hover:bg-gray-500/10 focus-visible:outline-2"
      >
        {content}
      </Link>
    </li>
  ) : (
    <li className="flex items-center gap-3 py-3">{content}</li>
  )
}
