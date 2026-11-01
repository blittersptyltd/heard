'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useParams } from 'next/navigation'
import { AppHeader } from '@/components/app-header'
import { MessageCreateAction, MessagesInbox } from '@/components/messages-inbox'
import { MessengerLayout } from '@/components/messenger-layout'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'

/**
 * Keeps the conversation list mounted while moving between conversations, so its scroll
 * position and selection survive on tablet and desktop.
 */
export default function MessagesLayout({ children }: { children: ReactNode }) {
  const params = useParams<{ roomId?: string }>()
  const selectedId = params.roomId ? decodeURIComponent(params.roomId) : null
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  useEffect(() => {
    if (!heard) return
    let active = true
    loadOwnProfile(heard)
      .then((value) => {
        if (active) setProfile(value)
      })
      .catch(() => {
        /* The header stays usable while the profile is unavailable. */
      })
    return () => {
      active = false
    }
  }, [heard])
  return (
    <MessengerLayout
      view={selectedId ? 'chat' : 'list'}
      header={
        <AppHeader
          heard={heard}
          profile={profile}
          postAction={<MessageCreateAction heard={heard} />}
        />
      }
      list={<MessagesInbox heard={heard} error={error} selectedId={selectedId} />}
    >
      {children}
    </MessengerLayout>
  )
}
