'use client'

import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { looksLikeProfileRoomOf, type ProfileRelation } from '@heard/core'
import { HOMESERVER_URL } from '@/lib/client/heard'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { Avatar } from '@/components/person'
import { FormError, PrimaryButton, SecondaryButton } from '@/components/auth-form'
import { PostComposer } from '@/components/post-composer'
import { PostList } from '@/components/post-list'
import { useRoomPosts } from '@/lib/client/use-feed'

const SERVER_NAME = process.env['NEXT_PUBLIC_SERVER_NAME'] ?? new URL(HOMESERVER_URL).hostname

const RELATION_TEXT: Record<ProfileRelation, string> = {
  self: 'This is you.',
  connected: 'You are connected.',
  requested: 'Request sent. They will see it next time they open heard.',
  invited: 'They accepted. Joining…',
  none: '',
}

export default function ProfilePage() {
  const params = useParams<{ username: string }>()
  const router = useRouter()
  const { heard, error: startError } = useHeard()
  const version = useRoomsVersion(heard)
  const userId = `@${params.username}:${SERVER_NAME}`
  const [profile, setProfile] = useState<
    { displayName: string | null; avatarUrl: string | null } | null | undefined
  >(undefined)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!heard) return
    let cancelled = false
    heard.matrix
      .getProfileInfo(userId)
      .then((info) => {
        if (!cancelled)
          setProfile({ displayName: info.displayname ?? null, avatarUrl: info.avatar_url ?? null })
      })
      .catch(() => {
        if (!cancelled) setProfile(null)
      })
    return () => {
      cancelled = true
    }
  }, [heard, userId])

  const relation: ProfileRelation = heard ? heard.relationTo(userId) : 'none'
  void version
  const profileRoomId =
    relation === 'self'
      ? (heard?.profileRoomId ?? null)
      : (heard?.matrix
          .getRooms()
          .find((r) => r.getMyMembership() === 'join' && looksLikeProfileRoomOf(r, userId))
          ?.roomId ?? null)
  const posts = useRoomPosts(heard, profileRoomId)

  async function connect(): Promise<void> {
    if (!heard) return
    setBusy(true)
    setError(null)
    try {
      await heard.requestConnection(userId)
    } catch {
      setError('Could not send the request. Check the link and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function message(): Promise<void> {
    if (!heard) return
    setBusy(true)
    setError(null)
    try {
      const roomId = await heard.ensureDm(userId)
      router.push(`/dm/${encodeURIComponent(roomId)}`)
    } catch {
      setError('Could not open a conversation. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const name = profile?.displayName ?? params.username

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col p-6 lg:p-8">
      <button
        type="button"
        onClick={() => router.back()}
        className="mb-4 -ml-2 self-start text-sm text-gray-500"
      >
        ← Back
      </button>
      {profile === null ? (
        <p className="text-gray-600 dark:text-gray-300">No one is here by that name.</p>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <Avatar heard={heard} mxc={profile?.avatarUrl ?? null} name={name} size={72} />
            <div className="min-w-0">
              <h1
                data-testid="profile-name"
                className="truncate text-2xl font-semibold tracking-tight"
              >
                {name}
              </h1>
              <p className="truncate text-sm text-gray-500 dark:text-gray-400">{userId}</p>
            </div>
          </div>
          <p data-testid="relation" className="mt-4 text-sm text-gray-600 dark:text-gray-300">
            {RELATION_TEXT[relation]}
          </p>
          <FormError message={startError ?? error} />
          <div className="mt-6 space-y-3">
            {relation === 'none' ? (
              <PrimaryButton
                type="button"
                disabled={busy || !heard || profile === undefined}
                onClick={connect}
              >
                Connect
              </PrimaryButton>
            ) : null}
            {relation === 'connected' ? (
              <PrimaryButton type="button" disabled={busy || !heard} onClick={message}>
                Message
              </PrimaryButton>
            ) : null}
            {relation === 'self' ? (
              <SecondaryButton onClick={() => router.push('/welcome')}>
                Edit profile
              </SecondaryButton>
            ) : null}
          </div>
          {heard && relation === 'self' && profileRoomId ? (
            <div className="mt-6">
              <PostComposer heard={heard} roomId={profileRoomId} />
            </div>
          ) : null}
          {heard && profileRoomId ? (
            <section className="mt-6">
              <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Posts</h2>
              <PostList heard={heard} posts={posts} showAuthor={false} />
            </section>
          ) : null}
        </>
      )}
    </main>
  )
}
