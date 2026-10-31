'use client'

import { useEffect, useState, type ReactNode } from 'react'
import {
  downloadAttachment,
  groupCoverImage,
  groupJoinMode,
  isFavouriteGroup,
  setGroupFavourite,
  type Attachment,
  type HeardClient,
} from '@heard/core'
import { directoryRequest, type DirectoryEntry } from '@/lib/client/group-directory'
import { useMediaUrl } from '@/lib/client/media'
import { TAP_CARD_HOVER, TapCardLink } from './tap-card-link'

export function GroupCardView({
  name,
  description,
  image,
  cover,
  members,
  access,
  href,
  action,
  favourite,
  onFavourite,
  busy,
  error,
  testId = 'group-card',
}: {
  name: string
  description: string
  image?: string | null
  cover?: ReactNode
  members?: number
  access: string
  href: string
  action: string
  favourite?: boolean
  onFavourite?: () => void
  busy?: boolean
  error?: string
  testId?: string
}) {
  return (
    <article
      data-testid={testId}
      className={`flex min-w-0 flex-col overflow-hidden rounded-3xl border border-gray-200 bg-stone-50 dark:border-gray-800 dark:bg-stone-900 ${TAP_CARD_HOVER}`}
    >
      <TapCardLink href={href} label={`${action}: ${name}`} />
      <div>
        {cover ??
          (image ? (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated media URL
            <img src={image} alt="" className="h-40 w-full object-cover" />
          ) : (
            <div className="flex h-40 items-center justify-center bg-stone-200 text-5xl text-stone-500 dark:bg-gray-800">
              {name.charAt(0).toUpperCase()}
            </div>
          ))}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 text-xl font-semibold [overflow-wrap:anywhere]">{name}</h3>
          {onFavourite && (
            <button
              type="button"
              aria-label={`Favourite ${name}`}
              aria-pressed={favourite}
              disabled={busy}
              onClick={onFavourite}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-gray-300 text-xl disabled:opacity-50 dark:border-gray-700"
            >
              {favourite ? '★' : '☆'}
            </button>
          )}
        </div>
        <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
          {description || 'A shared space for your people.'}
        </p>
        <p className="text-xs text-gray-500">
          {members !== undefined && `${members} ${members === 1 ? 'member' : 'members'} · `}
          {access}
        </p>
        {error && (
          <p role="alert" className="text-sm">
            {error}
          </p>
        )}
        {action !== 'Open herd' ? (
          // Joining is a different step from opening, so say so quietly. The card is the link.
          <p
            aria-hidden="true"
            className="mt-auto text-sm font-medium"
            data-testid="group-card-hint"
          >
            {action} →
          </p>
        ) : null}
      </div>
    </article>
  )
}

/** Private cover bytes stay on this device and are released when the source or membership changes. */
function GroupCardCover({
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
  const assigned = useMediaUrl(heard, mxc, 512)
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
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- authenticated or locally decrypted bytes
    <img src={src} alt="" data-testid="group-cover" className="h-40 w-full object-cover" />
  ) : (
    <div className="flex h-40 items-center justify-center bg-stone-200 text-5xl text-stone-500 dark:bg-gray-800">
      {name.charAt(0).toUpperCase()}
    </div>
  )
}

export function GroupCard({
  heard,
  roomId,
  entry,
  invitation = false,
  requested = false,
}: {
  heard: HeardClient
  roomId: string
  entry?: DirectoryEntry
  invitation?: boolean
  /** The user has asked to join and is waiting for an admin. */
  requested?: boolean
}) {
  const [details, setDetails] = useState<DirectoryEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const room = heard.matrix.getRoom(roomId)
  const joined = room?.getMyMembership() === 'join'
  useEffect(() => {
    if (entry || !joined) return
    let active = true
    async function load() {
      try {
        const result = await directoryRequest(heard, `?roomId=${encodeURIComponent(roomId)}`)
        if (active) setDetails(result.entry ?? null)
      } catch {
        /* Room metadata still provides a usable card. */
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, roomId, joined, entry])
  const metadata = entry ?? details
  const assignedMxc =
    metadata?.imageMxc ??
    room?.currentState.getStateEvents('m.room.avatar', '')?.getContent().url ??
    null
  const photo = !assignedMxc && room ? groupCoverImage(heard.matrix, roomId) : null
  const name = room?.name || metadata?.name || 'Herd'
  const mode = metadata?.joinMode ?? (room ? groupJoinMode(room) : 'approval')
  async function favourite() {
    if (!room) return
    setBusy(true)
    setError('')
    try {
      await setGroupFavourite(heard.matrix, roomId, !isFavouriteGroup(room))
    } catch {
      setError('Could not save this favourite. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <GroupCardView
      name={name}
      description={
        metadata?.description ??
        room?.currentState.getStateEvents('m.room.topic', '')?.getContent().topic ??
        ''
      }
      cover={
        <GroupCardCover
          key={`${heard.userId}:${roomId}:${assignedMxc ?? ''}:${joined}`}
          heard={heard}
          mxc={assignedMxc}
          photo={photo}
          name={name}
        />
      }
      members={joined ? room?.getJoinedMemberCount() : undefined}
      access={
        metadata
          ? `${metadata.listed ? 'Listed' : 'Private'} · ${mode === 'open' ? 'Open to join' : 'Admin approval'}`
          : 'Members only'
      }
      href={
        joined || invitation
          ? `/g/${encodeURIComponent(roomId)}`
          : `/g/join/${encodeURIComponent(roomId)}`
      }
      action={
        invitation
          ? 'Review invitation'
          : joined
            ? 'Open herd'
            : requested
              ? 'Request sent'
              : mode === 'open'
                ? 'Join herd'
                : 'Request to join'
      }
      favourite={room ? isFavouriteGroup(room) : false}
      onFavourite={joined ? () => void favourite() : undefined}
      busy={busy}
      error={error}
      testId={entry ? 'directory-group' : 'group-card'}
    />
  )
}
