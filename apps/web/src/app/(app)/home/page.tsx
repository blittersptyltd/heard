'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { localpart, type HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { AppHeader } from '@/components/app-header'
import { PostComposer } from '@/components/post-composer'
import { ownAudiences } from '@/lib/client/audiences'
import { PostList } from '@/components/post-list'
import { useFeed } from '@/lib/client/use-feed'
import { DeviceApprovalBanner } from '@/components/device-approval-banner'
import { UnverifiedDeviceBanner } from '@/components/unverified-device-banner'
import { handleOf } from '@/lib/client/profile'
import { ProfileAbout } from '@/components/profile-about'

export default function HomePage() {
  const router = useRouter()
  // undefined = not read yet (server render / hydration), null = read and absent.
  const session = useSyncExternalStore(subscribeSession, loadSession, () => undefined)
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [state, setState] = useState<'starting' | 'ready' | 'failed'>('starting')
  const version = useRoomsVersion(heard)
  void version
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

  const requests = heard?.connectionRequests().length ?? 0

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
          <PostList
            heard={heard}
            posts={posts}
            presentation="home"
            leading={
              <section className="home-controls" aria-label="Your home" data-testid="home-controls">
                <ProfileAbout
                  heard={heard}
                  roomId={heard.profileRoomId}
                  name={profile?.displayName ?? localpart(session.userId)}
                  avatarUrl={profile?.avatarUrl ?? null}
                  userId={session.userId}
                />
                <div className="my-4 flex flex-wrap gap-2">
                  <Link
                    href={`/u/${encodeURIComponent(localpart(session.userId))}`}
                    className="inline-flex min-h-11 items-center rounded-full border border-gray-400/40 px-4 text-sm"
                  >
                    View profile
                  </Link>
                  <Link
                    href="/welcome"
                    className="inline-flex min-h-11 items-center rounded-full px-4 text-sm underline"
                  >
                    Edit profile
                  </Link>
                </div>
                <details className="home-action" data-testid="create-post">
                  <summary>
                    Create a post <span aria-hidden="true">＋</span>
                  </summary>
                  {heard.profileRoomId ? (
                    <PostComposer heard={heard} audiences={ownAudiences(heard)} />
                  ) : null}
                </details>
                <Link href="/connections" data-testid="people-link" className="home-action-link">
                  People{' '}
                  <span className="text-sm text-gray-500">
                    {requests > 0
                      ? `${requests} waiting`
                      : `${heard.connections().length} connected`}
                  </span>
                </Link>
                <Link href="/invites" data-testid="invites-link" className="home-action-link">
                  Invite someone <span aria-hidden="true">↗</span>
                </Link>
                <p className="mt-6 text-xs text-gray-500 lg:hidden">Swipe up to see what’s new ↓</p>
              </section>
            }
          />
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
