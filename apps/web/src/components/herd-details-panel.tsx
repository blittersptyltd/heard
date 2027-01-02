'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { herdProfile, type HeardClient } from '@heard/core'
import { HerdTags } from './herd-tags'
import { SidePanel } from '@/components/side-panel'
import { directoryRequest, type DirectoryEntry } from '@/lib/client/group-directory'
import { useMediaUrl } from '@/lib/client/media'

export interface HerdDetailsTarget {
  roomId: string
  /** Name from the post, shown until the directory or room answers. */
  name: string
}

/**
 * A community's details over the Communities feed: opened by a swipe right on one of its posts or by tapping
 * its name on the post. The community page itself is one tap away.
 */
export function HerdDetailsPanel({
  heard,
  herd,
  following,
  onFollow,
  onClose,
}: {
  heard: HeardClient | null
  herd: HerdDetailsTarget | null
  following: boolean
  onFollow: (follow: boolean) => Promise<void>
  onClose: () => void
}) {
  return (
    <SidePanel
      open={herd !== null}
      title="Community details"
      onClose={onClose}
      testId="herd-details-panel"
    >
      {heard && herd ? (
        <HerdDetailsBody
          key={herd.roomId}
          heard={heard}
          herd={herd}
          following={following}
          onFollow={onFollow}
        />
      ) : null}
    </SidePanel>
  )
}

function HerdDetailsBody({
  heard,
  herd,
  following,
  onFollow,
}: {
  heard: HeardClient
  herd: HerdDetailsTarget
  following: boolean
  onFollow: (follow: boolean) => Promise<void>
}) {
  const [entry, setEntry] = useState<DirectoryEntry | null>(null)
  useEffect(() => {
    let active = true
    directoryRequest(heard, `?roomId=${encodeURIComponent(herd.roomId)}`)
      .then((data) => {
        if (active) setEntry(data.entry ?? null)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, herd.roomId])
  const room = heard.matrix.getRoom(herd.roomId)
  const joined = room?.getMyMembership() === 'join'
  const topic = room ? herdProfile(room).topic : undefined
  const members = joined ? room!.getJoinedMemberCount() : null
  const access = entry ? (entry.joinMode === 'open' ? 'Open to join' : 'Ask to join') : null
  return (
    <HerdDetailsContent
      heard={heard}
      roomId={herd.roomId}
      name={entry?.name || room?.name || herd.name}
      imageMxc={entry?.imageMxc ?? null}
      topic={topic ?? ''}
      description={entry?.description ?? ''}
      tags={entry?.tags}
      meta={[
        joined ? 'You’re in this community' : access,
        members === null ? null : `${members} ${members === 1 ? 'member' : 'members'}`,
      ]
        .filter(Boolean)
        .join(' · ')}
      following={following}
      onFollow={onFollow}
    />
  )
}

/** The panel's contents, separate from loading so stories can render it. */
export function HerdDetailsContent({
  heard,
  roomId,
  name,
  imageMxc,
  topic = '',
  description,
  tags,
  meta,
  following,
  onFollow,
}: {
  heard: HeardClient | null
  roomId: string
  name: string
  imageMxc: string | null
  topic?: string
  description: string
  tags?: string[]
  meta: string
  following: boolean
  onFollow: (follow: boolean) => Promise<void>
}) {
  const image = useMediaUrl(heard, imageMxc, 128)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <div className="mt-4 flex flex-col gap-4" data-testid="herd-details">
      <div className="flex items-center gap-3">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-200 to-sky-300 text-lg font-semibold text-gray-800 dark:from-emerald-900 dark:to-sky-900 dark:text-gray-100">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- object URL from authenticated media
            <img src={image} alt="" className="h-full w-full object-cover" />
          ) : (
            name.charAt(0).toUpperCase()
          )}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold" data-testid="herd-details-name">
            {name}
          </p>
          {meta ? <p className="text-sm text-gray-600 dark:text-gray-400">{meta}</p> : null}
        </div>
      </div>
      {topic ? (
        <p className="text-sm font-medium" data-testid="herd-details-topic">
          {topic}
        </p>
      ) : null}
      {description ? (
        <p className="whitespace-pre-line text-sm [overflow-wrap:anywhere]">{description}</p>
      ) : null}
      <HerdTags tags={tags} />
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="herd-details-follow"
          aria-pressed={following}
          disabled={busy}
          className={`min-h-11 flex-1 rounded-full px-4 text-sm font-medium ${
            following ? 'border border-gray-400/60' : 'heard-glass-action'
          }`}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              await onFollow(!following)
            } catch {
              setError('Could not change Follow. Try again.')
            } finally {
              setBusy(false)
            }
          }}
        >
          {following ? 'Following' : 'Follow'}
        </button>
        <Link
          href={`/g/${encodeURIComponent(roomId)}`}
          data-testid="herd-details-open"
          className="flex min-h-11 flex-1 items-center justify-center rounded-full border border-gray-400/60 text-sm"
        >
          Open community
        </Link>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  )
}
