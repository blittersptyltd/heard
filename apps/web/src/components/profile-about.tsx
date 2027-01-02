'use client'

import { AccountBadge } from './account-badge'
import { useLocalAccountTypes } from '@/lib/client/account-types'
import type { AccountType } from '@/lib/account-type'
import { isPersonaUserId } from '@heard/core'
import Link from 'next/link'
import { AiAvatarIndicator } from './ai-persona-icon'

import { useEffect, useState } from 'react'
import {
  EMPTY_PROFILE_DETAILS,
  ProfileDetailsKeyMissingError,
  loadProfileDetails,
  watchProfileDetailsPointer,
  type HeardClient,
  type ProfileDetails,
} from '@heard/core'
import { AttachmentVideo } from './attachment-video'
import { Avatar } from './person'
import { FediverseHandle } from './fediverse-handle'
import { handleOf } from '@/lib/client/profile'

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
  showFediverseHandle,
  nameHref,
  profileHref,
  fallbackBio,
  compactBio = false,
  showIntroVideo = true,
}: {
  heard: HeardClient
  roomId: string | null
  name: string
  avatarUrl: string | null
  userId: string
  heading?: 'h1' | 'h3'
  showFediverseHandle?: boolean
  nameHref?: string
  /**
   * Avatar and name together become one link to this profile. The avatar is then a plain
   * picture (no enlarge control) so there are no buttons inside the link.
   */
  profileHref?: string
  fallbackBio?: string
  compactBio?: boolean
  showIntroVideo?: boolean
}) {
  const accountTypes = useLocalAccountTypes(heard, showFediverseHandle ? userId : undefined)
  const [details, setDetails] = useState<ProfileDetails>(EMPTY_PROFILE_DETAILS)
  // 'key' = this device lacks the key for the encrypted introduction; 'error' = anything else.
  const [failed, setFailed] = useState<false | 'key' | 'error'>(false)
  const [retry, setRetry] = useState(0)
  const [autoRetried, setAutoRetried] = useState(false)
  const [detailsRoom, setDetailsRoom] = useState(roomId)
  if (detailsRoom !== roomId) {
    setDetailsRoom(roomId)
    setDetails(EMPTY_PROFILE_DETAILS)
    setFailed(false)
    setAutoRetried(false)
  }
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
    const stopPointer = watchProfileDetailsPointer(heard.matrix, roomId, () => {
      void load()
    })
    return () => {
      active = false
      stopPointer()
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
      heard={heard}
      accountKind={accountTypes.get(userId)}
      name={name}
      userId={userId}
      heading={heading}
      showFediverseHandle={showFediverseHandle}
      nameHref={nameHref}
      href={profileHref}
      bio={details.bio || fallbackBio}
      bioClassName={compactBio ? 'line-clamp-3' : undefined}
      avatar={
        // Avatars are always a still photo. Inside the profile link it is a plain picture so
        // there is no button within the link; elsewhere it can be enlarged.
        <Avatar
          heard={heard}
          mxc={avatarUrl}
          name={name}
          size={72}
          userId={userId}
          enlarge={!profileHref}
        />
      }
    >
      {showIntroVideo && details.intro && (
        <div>
          <p className="text-xs text-gray-500">Meet {name}</p>
          <AttachmentVideo heard={heard} attachment={details.intro} />
        </div>
      )}
      <IntroductionStatus
        failed={fallbackBio && !details.bio && failed === 'key' ? false : failed}
        onRetry={() => setRetry(retry + 1)}
      />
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
  heard,
  accountKind,
  name,
  userId,
  avatar,
  bio,
  heading: Heading = 'h1',
  showFediverseHandle,
  nameHref,
  href,
  bioClassName,
  children,
}: {
  name: string
  userId: string
  heard?: HeardClient
  accountKind?: AccountType
  avatar: React.ReactNode
  bio?: string
  heading?: 'h1' | 'h3'
  showFediverseHandle?: boolean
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
          {isPersonaUserId(userId) ? <AiAvatarIndicator>{avatar}</AiAvatarIndicator> : avatar}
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
                </Link>
              ) : (
                <>{name}</>
              )}
            </Heading>
            <AccountBadge heard={heard} author={userId} kind={accountKind} />
            <p className="mt-1 text-sm text-gray-500 [overflow-wrap:anywhere] dark:text-gray-400">
              {handleOf(userId)}
            </p>
          </div>
        </Link>
      ) : (
        <div className="flex items-start gap-4">
          {isPersonaUserId(userId) ? <AiAvatarIndicator>{avatar}</AiAvatarIndicator> : avatar}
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
                </Link>
              ) : (
                <>{name}</>
              )}
            </Heading>
            <AccountBadge heard={heard} author={userId} kind={accountKind} />
            {showFediverseHandle ? (
              <FediverseHandle key={userId} userId={userId} />
            ) : (
              <p className="mt-1 text-sm text-gray-500 [overflow-wrap:anywhere] dark:text-gray-400">
                {handleOf(userId)}
              </p>
            )}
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
