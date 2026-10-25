'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  groups,
  localpart,
  looksLikeProfileRoomOf,
  roomMessages,
  type HeardClient,
} from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { AppHeader } from '@/components/app-header'
import { PostComposer } from '@/components/post-composer'
import { ownAudiences } from '@/lib/client/audiences'
import { PostList } from '@/components/post-list'
import { useFeed } from '@/lib/client/use-feed'
import { PersonRow } from '@/components/person'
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
  const dms = heard?.dms() ?? []
  // Conversation invites. Profile-room invites (a connection accepting us) are joined automatically.
  const invites =
    heard?.matrix.getRooms().filter((r) => {
      if (r.getMyMembership() !== 'invite') return false
      const inviter =
        r.getDMInviter() ?? r.getMember(session.userId)?.events.member?.getSender() ?? ''
      if (heard.matrix.isUserIgnored(inviter)) return false
      return !looksLikeProfileRoomOf(r, inviter)
    }) ?? []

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
                <p className="text-xs uppercase tracking-widest text-gray-500">Your space</p>
                <h1 className="mt-2 text-2xl font-semibold">
                  {profile?.displayName ?? localpart(session.userId)}
                </h1>
                <p className="mt-1 mb-5 text-sm text-gray-500">A little closer to your people.</p>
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
                <details className="home-action">
                  <summary>
                    Groups <span aria-hidden="true">＋</span>
                  </summary>
                  <div className="home-action-body">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">
                        Groups
                      </h2>
                      <Link
                        href="/groups/new"
                        data-testid="new-group"
                        className="text-sm underline"
                      >
                        New group
                      </Link>
                    </div>
                    <Link href="/groups" className="mt-3 block text-sm underline">
                      Discover groups
                    </Link>
                    {heard && groups(heard.matrix).length > 0 ? (
                      <ul
                        data-testid="groups"
                        className="mt-2 divide-y divide-gray-200 dark:divide-gray-800"
                      >
                        {groups(heard.matrix).map((room) => (
                          <li key={room.roomId}>
                            <Link
                              href={`/g/${encodeURIComponent(room.roomId)}`}
                              className="flex items-center gap-3 py-3"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium">{room.name}</p>
                                <p className="truncate text-sm text-gray-500 dark:text-gray-400">
                                  {roomMessages(room).at(-1)?.body ??
                                    `${room.getJoinedMemberCount()} members`}
                                </p>
                              </div>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                        No groups yet.
                      </p>
                    )}
                  </div>
                </details>

                <details className="home-action">
                  <summary>
                    Messages{' '}
                    <span className="text-sm text-gray-500">
                      {invites.length ? `${invites.length} waiting` : dms.length}
                    </span>
                  </summary>
                  <div className="home-action-body">
                    {invites.length > 0 ? (
                      <ul className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
                        {invites.map((room) => {
                          const inviter =
                            room.getDMInviter() ??
                            room.getMember(session.userId)?.events.member?.getSender() ??
                            ''
                          return (
                            <PersonRow
                              key={room.roomId}
                              heard={heard}
                              userId={inviter}
                              displayName={room.getMember(inviter)?.name ?? null}
                              avatarUrl={room.getMember(inviter)?.getMxcAvatarUrl() ?? null}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (!room.getDMInviter()) {
                                    router.push(`/g/${encodeURIComponent(room.roomId)}`)
                                    return
                                  }
                                  heard
                                    ?.acceptDm(room.roomId)
                                    .then(() =>
                                      router.push(`/dm/${encodeURIComponent(room.roomId)}`),
                                    )
                                }}
                                className="h-10 rounded-lg bg-gray-900 px-4 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
                              >
                                Accept
                              </button>
                            </PersonRow>
                          )
                        })}
                      </ul>
                    ) : null}
                    {dms.length === 0 && invites.length === 0 ? (
                      <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                        No conversations yet.
                      </p>
                    ) : (
                      <ul
                        data-testid="dms"
                        className="mt-2 divide-y divide-gray-200 dark:divide-gray-800"
                      >
                        {dms.map((room) => {
                          const partner = heard?.dmPartner(room) ?? ''
                          const last = roomMessages(room).at(-1)
                          return (
                            <li key={room.roomId}>
                              <Link
                                href={`/dm/${encodeURIComponent(room.roomId)}`}
                                className="flex items-center gap-3 py-3"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="truncate font-medium">
                                    {room.getMember(partner)?.name ?? partner}
                                  </p>
                                  <p className="truncate text-sm text-gray-500 dark:text-gray-400">
                                    {last?.body ?? 'Say hello'}
                                  </p>
                                </div>
                              </Link>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                </details>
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
