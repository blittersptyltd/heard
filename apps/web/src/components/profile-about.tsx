'use client'

import { isPersonaUserId } from '@heard/core'
import Link from 'next/link'

import { useEffect, useState } from 'react'
import {
  EMPTY_PROFILE_DETAILS,
  ProfileDetailsKeyMissingError,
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
    <div className="relative shrink-0 rounded-full">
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
      <button
        type="button"
        aria-label={playing ? 'Pause animated avatar' : 'Play animated avatar'}
        aria-pressed={playing}
        className="absolute right-0 bottom-0 min-h-6 min-w-6 rounded-full bg-black px-1.5 text-xs text-white"
        onClick={() => setPlaying(!playing)}
      >
        {playing ? 'Ⅱ' : '▶'}
      </button>
    </div>
  )
}

export const INTRODUCTION_KEY_MISSING =
  "This introduction is encrypted and this device doesn't have the key yet."
const KEY_RETRY_DELAY_MS = 15_000

export function ProfileAbout({
  heard,
  roomId,
  name,
  avatarUrl,
  userId,
  heading = 'h1',
  nameHref,
  profileHref,
  fallbackBio,
  compactBio = false,
}: {
  heard: HeardClient
  roomId: string | null
  name: string
  avatarUrl: string | null
  userId: string
  heading?: 'h1' | 'h3'
  nameHref?: string
  /**
   * Avatar and name together become one link to this profile. The avatar is then a plain
   * picture (no enlarge or animation controls) so there are no buttons inside the link.
   */
  profileHref?: string
  fallbackBio?: string
  compactBio?: boolean
}) {
  const [details, setDetails] = useState<ProfileDetails>(EMPTY_PROFILE_DETAILS)
  // 'key' = this device lacks the key for the encrypted introduction; 'error' = anything else.
  const [failed, setFailed] = useState<false | 'key' | 'error'>(false)
  const [retry, setRetry] = useState(0)
  const [autoRetried, setAutoRetried] = useState(false)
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
      } catch (error) {
        if (active && call === sequence)
          setFailed(error instanceof ProfileDetailsKeyMissingError ? 'key' : 'error')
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
  // A missing key can still arrive (another device, key backup); try once more, quietly.
  useEffect(() => {
    if (failed !== 'key' || autoRetried) return
    const timer = window.setTimeout(() => {
      setAutoRetried(true)
      setRetry((value) => value + 1)
    }, KEY_RETRY_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [failed, autoRetried])
  return (
    <ProfileSummary
      name={name}
      userId={userId}
      heading={heading}
      nameHref={nameHref}
      href={profileHref}
      bio={details.bio || fallbackBio}
      bioClassName={compactBio ? 'line-clamp-3' : undefined}
      avatar={
        profileHref ? (
          <Avatar heard={heard} mxc={avatarUrl} name={name} size={72} />
        ) : details.animation ? (
          <AnimatedAvatar
            key={details.animation.file?.url ?? details.animation.url}
            heard={heard}
            attachment={details.animation}
            fallback={<Avatar heard={heard} mxc={avatarUrl} name={name} size={72} enlarge />}
          />
        ) : (
          <Avatar heard={heard} mxc={avatarUrl} name={name} size={72} enlarge />
        )
      }
    >
      {details.intro && (
        <div>
          <p className="text-xs text-gray-500">Meet {name}</p>
          <AttachmentVideo heard={heard} attachment={details.intro} />
        </div>
      )}
      <IntroductionStatus failed={failed} onRetry={() => setRetry(retry + 1)} />
    </ProfileSummary>
  )
}

/**
 * Why the introduction is missing. A missing key gets an honest message and no button,
 * because retrying cannot fetch a key; other failures (network) offer a retry.
 */
export function IntroductionStatus({
  failed,
  onRetry,
}: {
  failed: false | 'key' | 'error'
  onRetry: () => void
}) {
  if (failed === 'key')
    return (
      <p data-testid="introduction-key-missing" className="text-sm text-gray-500">
        {INTRODUCTION_KEY_MISSING}
      </p>
    )
  if (failed === 'error')
    return (
      <button type="button" className="text-sm underline" onClick={onRetry}>
        Retry introduction
      </button>
    )
  return null
}

/** Shared profile identity for feeds, People and component previews. */
export function ProfileSummary({
  name,
  userId,
  avatar,
  bio,
  heading: Heading = 'h1',
  nameHref,
  href,
  bioClassName,
  children,
}: {
  name: string
  userId: string
  avatar: React.ReactNode
  bio?: string
  heading?: 'h1' | 'h3'
  nameHref?: string
  /** The avatar, name and handle together are one link (the avatar must not be interactive). */
  href?: string
  bioClassName?: string
  children?: React.ReactNode
}) {
  return (
    <div className="space-y-4">
      {href ? (
        <Link
          href={href}
          data-testid="profile-link"
          aria-label={`View profile: ${name}${isPersonaUserId(userId) ? ' · AI' : ''}`}
          className="flex w-fit max-w-full min-h-11 items-start gap-4 rounded-full pr-4 hover:bg-gray-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 hover:[&_[data-testid=profile-name]]:underline"
        >
          {avatar}
          <div className="min-w-0 self-center">
            <Heading
              data-testid="profile-name"
              className={`${Heading === 'h1' ? 'text-2xl' : 'text-xl'} font-semibold tracking-tight [overflow-wrap:anywhere]`}
            >
              {nameHref ? (
                <Link
                  href={nameHref}
                  className="rounded-sm hover:underline focus-visible:underline"
                >
                  {name}
                  {isPersonaUserId(userId) ? ' · AI' : ''}
                </Link>
              ) : (
                <>
                  {name}
                  {isPersonaUserId(userId) ? ' · AI' : ''}
                </>
              )}
            </Heading>
            <p className="mt-1 text-sm text-gray-500 [overflow-wrap:anywhere] dark:text-gray-400">
              {handleOf(userId)}
            </p>
          </div>
        </Link>
      ) : (
        <div className="flex items-start gap-4">
          {avatar}
          <div className="min-w-0 self-center">
            <Heading
              data-testid="profile-name"
              className={`${Heading === 'h1' ? 'text-2xl' : 'text-xl'} font-semibold tracking-tight [overflow-wrap:anywhere]`}
            >
              {nameHref ? (
                <Link
                  href={nameHref}
                  className="rounded-sm hover:underline focus-visible:underline"
                >
                  {name}
                  {isPersonaUserId(userId) ? ' · AI' : ''}
                </Link>
              ) : (
                <>
                  {name}
                  {isPersonaUserId(userId) ? ' · AI' : ''}
                </>
              )}
            </Heading>
            <p className="mt-1 text-sm text-gray-500 [overflow-wrap:anywhere] dark:text-gray-400">
              {handleOf(userId)}
            </p>
          </div>
        </div>
      )}
      {bio && (
        <p
          data-testid="profile-bio"
          className={`text-sm whitespace-pre-wrap [overflow-wrap:anywhere] ${bioClassName ?? ''}`}
        >
          {bio}
        </p>
      )}
      {children}
    </div>
  )
}
