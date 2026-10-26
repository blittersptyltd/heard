'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { type HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { AppHeader } from '@/components/app-header'
import { PostList } from '@/components/post-list'
import { useFeed } from '@/lib/client/use-feed'
import { DeviceApprovalBanner } from '@/components/device-approval-banner'
import { UnverifiedDeviceBanner } from '@/components/unverified-device-banner'
import { handleOf } from '@/lib/client/profile'

export default function HomePage() {
  const router = useRouter()
  // undefined = not read yet (server render / hydration), null = read and absent.
  const session = useSyncExternalStore(subscribeSession, loadSession, () => undefined)
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [state, setState] = useState<'starting' | 'ready' | 'failed'>('starting')
  const { posts } = useFeed(heard)

  useEffect(() => {
    if (session === null) {
      router.replace('/login')
      return
    }
    if (!session) return
    let cancelled = false
    ensureStarted()
      .then(async (client) => {
        if (cancelled) return
        if (!client) {
          router.replace('/login')
          return
        }
        const own = await loadOwnProfile(client)
        if (cancelled) return
        if (!hasChosenName(own)) {
          router.replace('/welcome')
          return
        }
        // A named account always has a profile room; create it if something interrupted first run.
        if (!client.profileRoomId) await client.ensureProfileRoom(own.displayName ?? undefined)
        if (cancelled) return
        setHeard(client)
        setProfile(own)
        setState('ready')
      })
      .catch((err: unknown) => {
        console.error('home: session resume failed', err)
        if (!cancelled) setState('failed')
      })
    return () => {
      cancelled = true
    }
  }, [session, router])

  if (!session) return null

  return (
    <main className="home-shell">
      <AppHeader heard={heard} profile={profile} />
      <DeviceApprovalBanner heard={heard} />
      <UnverifiedDeviceBanner heard={heard} />
      <p data-testid="sync-state" className="sr-only">
        {state === 'ready' ? 'Connected' : state === 'failed' ? 'Could not connect' : 'Connecting…'}
      </p>
      <p className="sr-only" data-testid="user-id">
        {handleOf(session.userId)}
      </p>

      <div className="home-feed">
        {heard ? (
          <PostList heard={heard} posts={posts} presentation="home" />
        ) : (
          <p role="status" className="p-6">
            {state === 'failed'
              ? 'Could not connect. Please reload to try again.'
              : 'Loading your feed…'}
          </p>
        )}
      </div>
    </main>
  )
}
