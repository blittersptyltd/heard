'use client'

import { isPersonaUserId } from '@heard/core'

import { useEffect, useState } from 'react'
import {
  EMPTY_PROFILE_DETAILS,
  loadProfileDetails,
  watchRoom,
  type HeardClient,
  type ProfileDetails,
} from '@heard/core'
import { AttachmentVideo } from './attachment-video'
import { Avatar } from './person'
import { handleOf } from '@/lib/client/profile'
import { downloadAttachment, type Attachment } from '@heard/core'

/** A local decrypted URL is released when leaving this profile. */
export function AnimatedAvatar({
  heard,
  attachment,
  fallback,
}: {
  heard: HeardClient
  attachment: Attachment
  fallback: React.ReactNode
}) {
  const [source] = useState(attachment)
  const [url, setUrl] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const stop = () => {
      if (query.matches) setPlaying(false)
    }
    query.addEventListener('change', stop)
    return () => query.removeEventListener('change', stop)
  }, [])
  useEffect(() => {
    if (!playing) return
    let active = true
    let objectUrl: string | undefined
    async function load() {
      try {
        const blob = await downloadAttachment(heard.matrix, source)
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      } catch {
        if (active) setPlaying(false)
      }
    }
    void load()
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      setUrl(null)
    }
  }, [heard, source, playing])
  return (
    <button
      type="button"
      aria-label={playing ? 'Pause animated avatar' : 'Play animated avatar'}
      aria-pressed={playing}
      className="relative shrink-0 rounded-full"
      onClick={() => setPlaying(!playing)}
    >
      {url && playing ? (
        <video
          src={url}
          muted
          loop
          autoPlay
          playsInline
          aria-label="Animated avatar"
          className="h-18 w-18 rounded-full object-cover"
          onError={() => setPlaying(false)}
        />
      ) : (
        fallback
      )}
      <span className="absolute right-0 bottom-0 rounded-full bg-black px-1.5 text-xs text-white">
        {playing ? 'Ⅱ' : '▶'}
      </span>
    </button>
  )
}

export function ProfileAbout({
  heard,
  roomId,
  name,
  avatarUrl,
  userId,
}: {
  heard: HeardClient
  roomId: string | null
  name: string
  avatarUrl: string | null
  userId: string
}) {
  const [details, setDetails] = useState<ProfileDetails>(EMPTY_PROFILE_DETAILS)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!roomId) return
    let active = true
    let sequence = 0
    async function load() {
      const call = ++sequence
      try {
        const value = await loadProfileDetails(heard.matrix, roomId!)
        if (active && call === sequence) {
          setDetails(value)
          setFailed(false)
        }
      } catch {
        if (active && call === sequence) setFailed(true)
      }
    }
    void load()
    const stop = watchRoom(heard.matrix, roomId, () => {
      void load()
    })
    return () => {
      active = false
      stop()
    }
  }, [heard, roomId, retry])
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4">
        {details.animation ? (
          <AnimatedAvatar
            key={details.animation.file?.url ?? details.animation.url}
            heard={heard}
            attachment={details.animation}
            fallback={<Avatar heard={heard} mxc={avatarUrl} name={name} size={72} />}
          />
        ) : (
          <Avatar heard={heard} mxc={avatarUrl} name={name} size={72} />
        )}
        <div className="min-w-0">
          <h1 data-testid="profile-name" className="truncate text-2xl font-semibold tracking-tight">
            {name}
            {isPersonaUserId(userId) ? ' · AI' : ''}
          </h1>
          <p className="truncate text-sm text-gray-500">{handleOf(userId)}</p>
        </div>
      </div>
      {details.bio && (
        <p data-testid="profile-bio" className="text-sm whitespace-pre-wrap break-words">
          {details.bio}
        </p>
      )}
      {details.intro && (
        <div>
          <p className="text-xs text-gray-500">Meet {name}</p>
          <AttachmentVideo heard={heard} attachment={details.intro} />
        </div>
      )}
      {failed && (
        <button type="button" className="text-sm underline" onClick={() => setRetry(retry + 1)}>
          Retry introduction
        </button>
      )}
    </div>
  )
}
