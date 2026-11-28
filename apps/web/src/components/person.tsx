'use client'

import Link from 'next/link'
import {
  isAgentUserId,
  isPersonaUserId,
  reportedAgentPresence,
  watchAgentPresence,
  type HeardClient,
} from '@heard/core'
import { useMediaUrl } from '@/lib/client/media'
import { handleOf } from '@/lib/client/profile'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { PhotoViewerDialog } from '@/components/post-images'
import { cachedProfileInfo } from '@/lib/client/profile-cache'
import { AiAvatarIndicator } from './ai-persona-icon'
import { AiTag } from '@/components/ai-tag'

function AgentLight({
  heard,
  userId,
  direct,
}: {
  heard: HeardClient | null
  userId: string
  direct: boolean
}) {
  const subscribe = useCallback(
    (refresh: () => void) =>
      heard && !direct ? watchAgentPresence(heard.matrix, refresh) : () => {},
    [heard, direct],
  )
  const status = useSyncExternalStore(
    subscribe,
    () => (direct ? 'direct' : heard ? reportedAgentPresence(heard.matrix, userId) : 'unknown'),
    () => (direct ? 'direct' : 'unknown'),
  )
  const label = {
    direct: 'Direct management chat',
    online: 'Online',
    offline: 'Offline',
    unknown: 'Presence unavailable',
  }[status]
  return (
    <span
      className="agent-avatar-light"
      data-state={status}
      role="img"
      aria-label={label}
      title={label}
    />
  )
}

export function Avatar({
  heard,
  mxc,
  name,
  size = 40,
  enlarge = false,
  src: suppliedSrc,
  userId,
  robotFallback = false,
  aiIndicator = false,
  managedChat = false,
  photoUserId = userId,
}: {
  heard: HeardClient | null
  mxc: string | null
  name: string
  /**
   * When set and there is no mxc (e.g. the room member event predates their photo), the
   * picture comes from their Matrix profile, looked up once per user and shared.
   */
  userId?: string
  managedChat?: boolean
  photoUserId?: string
  robotFallback?: boolean
  /** Show the AI identity badge over the photo instead of beside the name. */
  aiIndicator?: boolean
  size?: number
  enlarge?: boolean
  /** A public media URL that does not need an authenticated Matrix request. */
  src?: string
}) {
  const [profileMxc, setProfileMxc] = useState<{ id: string; mxc?: string } | null>(null)
  useEffect(() => {
    if ((mxc && photoUserId === userId) || suppliedSrc || !photoUserId || !heard) return
    let active = true
    cachedProfileInfo(heard, photoUserId)
      .then((info) => {
        if (active) setProfileMxc({ id: photoUserId, mxc: info.avatar_url })
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, mxc, suppliedSrc, photoUserId, userId])
  const fetchedPhoto = profileMxc?.id === photoUserId ? profileMxc?.mxc : undefined
  const effectiveMxc =
    photoUserId !== userId ? (fetchedPhoto ?? mxc) : (mxc ?? fetchedPhoto ?? null)
  const mediaUrl = useMediaUrl(heard, effectiveMxc, size * 2, true)
  const url = suppliedSrc ?? mediaUrl
  const [zoomed, setZoomed] = useState(false)
  const initial = name.replace(/^@/, '').charAt(0).toUpperCase() || '?'
  const picture = (
    <span
      aria-hidden={robotFallback ? undefined : true}
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 text-sm font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- object URL from authenticated media
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : robotFallback ? (
        <span className="conversation-robot" aria-label="Agent">
          <svg
            aria-hidden="true"
            width="26"
            height="26"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <rect x="4" y="7" width="16" height="13" rx="4" />
            <path d="M12 7V3m-2 0h4M1 12v4m22-4v4M9 16h6" />
            <circle cx="9" cy="12" r="1" />
            <circle cx="15" cy="12" r="1" />
          </svg>
        </span>
      ) : (
        initial
      )}
    </span>
  )
  const marked =
    aiIndicator && userId && isPersonaUserId(userId) ? (
      <AiAvatarIndicator small={size < 48}>{picture}</AiAvatarIndicator>
    ) : (
      picture
    )
  const avatar =
    userId && isAgentUserId(userId) ? (
      <span className="relative inline-flex shrink-0">
        {marked}
        <AgentLight heard={heard} userId={userId} direct={managedChat} />
      </span>
    ) : (
      marked
    )
  if (!enlarge || (!effectiveMxc && !suppliedSrc)) return avatar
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
            mxc={effectiveMxc}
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
  detail,
  action,
  expanded = false,
  timestamp,
  postTimestamp,
}: {
  heard: HeardClient | null
  userId: string
  displayName: string | null
  avatarUrl: string | null
  href?: string
  children?: React.ReactNode
  /** Activity: what they did, after the name (and its AI tag), e.g. "replied in Crew to …". */
  action?: string
  expanded?: boolean
  timestamp?: number
  postTimestamp?: number
  /** Activity: a short quote of what they said, shown in place of the handle. */
  detail?: string | null
}) {
  const name = displayName ?? userId
  const content = (
    <>
      <Avatar heard={heard} mxc={avatarUrl} name={name} userId={userId} />
      <div className="min-w-0 flex-1">
        <p
          className={`font-medium ${expanded ? '[overflow-wrap:anywhere]' : action !== undefined ? 'line-clamp-2 [overflow-wrap:anywhere]' : 'truncate'}`}
        >
          {name}
          {action !== undefined ? (
            <>
              {isPersonaUserId(userId) ? (
                <>
                  {' '}
                  <AiTag testId="activity-ai" />
                </>
              ) : null}{' '}
              <span className="font-normal">{action}</span>
            </>
          ) : isPersonaUserId(userId) ? (
            ' · AI'
          ) : (
            ''
          )}
        </p>
        {detail ? (
          <p
            className={`${expanded ? 'mt-2 whitespace-pre-wrap' : 'line-clamp-2'} text-sm text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300`}
            data-testid="activity-snippet"
          >
            {detail}
          </p>
        ) : (
          <p className="truncate text-xs text-gray-500 dark:text-gray-400">{handleOf(userId)}</p>
        )}
        {timestamp !== undefined && timestamp > 0 && (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
            <time dateTime={new Date(timestamp).toISOString()}>
              {new Date(timestamp).toLocaleString(undefined, {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </time>
            {postTimestamp !== undefined && postTimestamp > 0 && (
              <span>
                Post:{' '}
                <time dateTime={new Date(postTimestamp).toISOString()}>
                  {new Date(postTimestamp).toLocaleString(undefined, {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </time>
              </span>
            )}
          </div>
        )}
      </div>
      {children}
    </>
  )
  return href ? (
    <li>
      <Link
        href={href}
        className={`flex ${expanded ? 'items-start py-5' : 'items-center py-3'} gap-3 rounded-lg hover:bg-gray-500/10 focus-visible:outline-2`}
      >
        {content}
      </Link>
    </li>
  ) : (
    <li className="flex items-center gap-3 py-3">{content}</li>
  )
}
