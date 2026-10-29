'use client'

import { Children, useEffect, useState, type ReactNode } from 'react'
import { isPersonaUserId, localpart, type HeardClient } from '@heard/core'
import { ProfileAbout } from './profile-about'
import { readAi } from '@/lib/client/ai-directory'
import { TAP_CARD_HOVER, TapCardLink } from './tap-card-link'

/**
 * A person's card. With `href` the whole card opens their profile (a stretched link named
 * `linkLabel`); any `children` controls stay separate actions in the footer.
 */
export function PeopleCard({
  profile,
  children,
  href,
  linkLabel,
}: {
  profile: ReactNode
  children?: ReactNode
  href?: string
  linkLabel?: string
}) {
  const hasActions = Children.toArray(children).length > 0
  return (
    <li
      className={`flex min-w-0 flex-col gap-6 rounded-3xl border border-gray-200 bg-stone-50 p-5 sm:p-6 dark:border-gray-800 dark:bg-stone-900 ${href ? TAP_CARD_HOVER : ''}`}
      data-testid="person-card"
    >
      {href ? <TapCardLink href={href} label={linkLabel ?? 'View profile'} /> : null}
      {profile}
      {hasActions ? (
        <div className="mt-auto flex flex-wrap gap-2 border-t border-gray-200 pt-4 dark:border-gray-700">
          {children}
        </div>
      ) : null}
    </li>
  )
}

export function PersonProfileCard({
  heard,
  userId,
  displayName,
  avatarUrl,
  roomId = null,
  href,
  children,
}: {
  heard: HeardClient | null
  userId: string
  displayName: string | null
  avatarUrl: string | null
  roomId?: string | null
  /** Makes the whole card open this link (their profile). */
  href?: string
  children?: ReactNode
}) {
  const [profile, setProfile] = useState<{ displayname?: string; avatar_url?: string } | null>(null)
  const [fallbackBio, setFallbackBio] = useState('')
  useEffect(() => {
    let active = true
    const abort = new AbortController()
    async function load() {
      if (!heard) return
      setFallbackBio('')
      const [profileResult, listingResult] = await Promise.allSettled([
        heard.matrix.getProfileInfo(userId),
        isPersonaUserId(userId) ? readAi(heard, userId, abort.signal) : Promise.resolve(null),
      ])
      if (!active) return
      if (profileResult.status === 'fulfilled') setProfile(profileResult.value)
      // The room member's identity and private profile details remain authoritative.
      if (listingResult.status === 'fulfilled') setFallbackBio(listingResult.value?.summary ?? '')
    }
    void load()
    return () => {
      active = false
      abort.abort()
    }
  }, [heard, userId])
  if (!heard) return null
  const name = profile?.displayname || displayName || localpart(userId)
  return (
    <PeopleCard
      href={href}
      linkLabel={`View profile: ${name}`}
      profile={
        <ProfileAbout
          key={roomId ?? userId}
          heard={heard}
          roomId={roomId}
          name={name}
          avatarUrl={profile?.avatar_url ?? avatarUrl}
          userId={userId}
          heading="h3"
          fallbackBio={fallbackBio}
          compactBio
        />
      }
    >
      {children}
    </PeopleCard>
  )
}
