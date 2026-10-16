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
import { clearSession, loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { AppHeader } from '@/components/app-header'
import { ShareLink } from '@/components/share-link'
import { PostComposer } from '@/components/post-composer'
import { ownAudiences } from '@/lib/client/audiences'
import { PostList } from '@/components/post-list'
import { useFeed } from '@/lib/client/use-feed'
import { PersonRow } from '@/components/person'
import { DeviceApprovalBanner } from '@/components/device-approval-banner'
import { UnverifiedDeviceBanner } from '@/components/unverified-device-banner'
import { NotificationsToggle } from '@/components/notifications-toggle'
import { handleOf } from '@/lib/client/profile'
import { operatorRequest } from '@/lib/client/operator-api'

export default function HomePage() {
  const router = useRouter()
  // undefined = not read yet (server render / hydration), null = read and absent.
  const session = useSyncExternalStore(subscribeSession, loadSession, () => undefined)
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [state, setState] = useState<'starting' | 'ready' | 'failed'>('starting')
  const [operator, setOperator] = useState(false)
  useEffect(() => {
    if (!heard) return
    let active = true
    operatorRequest<{ operator: boolean }>(heard, undefined, true)
      .then((result) => {
        if (active) setOperator(result.operator)
      })
      .catch(() => {
        if (active) setOperator(false)
      })
    return () => {
      active = false
    }
  }, [heard])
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
  const shareUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/u/${localpart(session.userId)}` : ''

  return (
    <main className="mx-auto flex min-h-dvh w-full flex-col p-6 lg:p-8">
      <AppHeader heard={heard} profile={profile} />
      <DeviceApprovalBanner heard={heard} />
      <UnverifiedDeviceBanner heard={heard} />
      <p data-testid="sync-state" className="sr-only">
        {state === 'ready' ? 'Connected' : state === 'failed' ? 'Could not connect' : 'Connecting…'}
      </p>
      <p className="sr-only" data-testid="user-id">
        {handleOf(session.userId)}
      </p>

      <section className="mt-6 grid items-start gap-6 md:grid-cols-2 xl:grid-cols-3">
        {heard?.profileRoomId ? (
          <PostComposer heard={heard} audiences={ownAudiences(heard)} />
        ) : null}

        {shareUrl ? <ShareLink url={shareUrl} /> : null}

        <NotificationsToggle heard={heard} />
        <Link
          href="/security"
          data-testid="security-link"
          className="rounded-xl border border-gray-200 p-4 text-sm dark:border-gray-700"
        >
          Account security{' '}
          <span className="float-right text-gray-500">Recovery and two-step verification</span>
        </Link>
        {operator && (
          <Link
            href="/operator"
            data-testid="admin-link"
            className="rounded-xl border border-gray-200 p-4 text-sm dark:border-gray-700"
          >
            heard admin <span className="float-right text-gray-500">Settings and reports</span>
          </Link>
        )}

        <Link
          href="/invites"
          data-testid="invites-link"
          className="flex items-center justify-between rounded-lg border border-gray-200 p-4 dark:border-gray-800"
        >
          <span className="font-medium">Invite family and friends</span>
          <span className="text-sm text-gray-500 dark:text-gray-400">Make a link</span>
        </Link>

        <Link
          href="/settings/devices"
          data-testid="devices-link"
          className="flex items-center justify-between rounded-lg border border-gray-200 p-4 dark:border-gray-800"
        >
          <span className="font-medium">Devices</span>
          <span className="text-sm text-gray-500 dark:text-gray-400">Approve or sign out</span>
        </Link>

        <Link
          href="/settings/data"
          data-testid="data-link"
          className="flex items-center justify-between rounded-lg border border-gray-200 p-4 dark:border-gray-800"
        >
          <span className="font-medium">Your data</span>
          <span className="text-sm text-gray-500 dark:text-gray-400">Export or delete</span>
        </Link>

        <Link
          href="/settings/agents"
          data-testid="agents-link"
          className="flex items-center justify-between rounded-lg border border-gray-200 p-4 dark:border-gray-800"
        >
          <span className="font-medium">Agents</span>
          <span className="text-sm text-gray-500 dark:text-gray-400">Bring your own</span>
        </Link>

        <Link
          href="/connections"
          data-testid="people-link"
          className="flex items-center justify-between rounded-lg border border-gray-200 p-4 dark:border-gray-800"
        >
          <span className="font-medium">People</span>
          <span className="text-sm text-gray-500 dark:text-gray-400">
            {requests > 0 ? `${requests} waiting` : `${heard?.connections().length ?? 0} connected`}
          </span>
        </Link>

        <div>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Groups</h2>
            <Link href="/groups/new" data-testid="new-group" className="text-sm underline">
              New group
            </Link>
          </div>
          {heard && groups(heard.matrix).length > 0 ? (
            <ul data-testid="groups" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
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
            <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No groups yet.</p>
          )}
        </div>

        <div>
          <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Messages</h2>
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
                      onClick={() =>
                        heard
                          ?.acceptDm(room.roomId)
                          .then(() => router.push(`/dm/${encodeURIComponent(room.roomId)}`))
                      }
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
            <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No conversations yet.</p>
          ) : (
            <ul data-testid="dms" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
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
      </section>

      <div>
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Feed</h2>
        {heard ? <PostList heard={heard} posts={posts} /> : null}
      </div>

      <button
        type="button"
        onClick={async () => {
          const client = await ensureStarted().catch(() => null)
          await client?.logout()
          clearSession()
          // Drop the running crypto store before the next password login reuses this device.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign('/login')
        }}
        className="mt-10 h-12 w-full rounded-lg border border-gray-300 text-base dark:border-gray-700"
      >
        Sign out
      </button>
    </main>
  )
}
