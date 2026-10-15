'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import {
  blockUser,
  isBlocked,
  unblockUser,
  findPublicProfileRoom,
  followPublic,
  isProfilePublic,
  looksLikeProfileRoomOf,
  publicAliasFor,
  setProfilePublic,
  unfollowPublic,
  type HeardPost,
  type ProfileRelation,
} from '@heard/core'
import { HOMESERVER_URL } from '@/lib/client/heard'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { useRoomPosts } from '@/lib/client/use-feed'
import { ownAudiences } from '@/lib/client/audiences'
import { reportWithPrompt } from '@/lib/client/reports-api'
import { Avatar } from '@/components/person'
import { FormError, PrimaryButton, SecondaryButton } from '@/components/auth-form'
import { PostComposer } from '@/components/post-composer'
import { PostList } from '@/components/post-list'
import { prepareAvatar } from '@/lib/client/images'
import { handleOf, rememberOwnProfile } from '@/lib/client/profile'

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
  const [publicExists, setPublicExists] = useState<boolean | null>(null)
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
    heard.matrix
      .getRoomIdForAlias(publicAliasFor(userId))
      .then(() => !cancelled && setPublicExists(true))
      .catch(() => !cancelled && setPublicExists(false))
    return () => {
      cancelled = true
    }
  }, [heard, userId])

  const relation: ProfileRelation = heard ? heard.relationTo(userId) : 'none'
  void version
  const privateRoomId =
    relation === 'self'
      ? (heard?.profileRoomId ?? null)
      : (heard?.matrix
          .getRooms()
          .find((r) => r.getMyMembership() === 'join' && looksLikeProfileRoomOf(r, userId))
          ?.roomId ?? null)
  const publicRoom = heard ? findPublicProfileRoom(heard.matrix, userId) : null
  const following = publicRoom?.getMyMembership() === 'join'
  const privatePosts = useRoomPosts(heard, privateRoomId)
  const publicPosts = useRoomPosts(heard, following ? publicRoom!.roomId : null)
  const posts: HeardPost[] = [...privatePosts, ...publicPosts].sort((a, b) => b.ts - a.ts)
  const selfPublic = heard && relation === 'self' ? isProfilePublic(heard.matrix) : false
  const blocked = heard && relation !== 'self' ? isBlocked(heard.matrix, userId) : false

  async function run(action: () => Promise<unknown>, failure: string): Promise<void> {
    if (!heard) return
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  const name = profile?.displayName ?? params.username
  const photoInput = useRef<HTMLInputElement>(null)

  async function changePhoto(file: File): Promise<void> {
    await run(async () => {
      const prepared = await prepareAvatar(file)
      const avatarUrl = await heard!.setAvatar(prepared.blob, prepared.mimetype)
      const displayName = profile?.displayName ?? null
      setProfile({ displayName, avatarUrl })
      rememberOwnProfile({ userId: heard!.userId, displayName, avatarUrl })
    }, 'Could not change the photo. Try again.')
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full flex-col p-6 lg:p-8">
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
              <p className="truncate text-sm text-gray-500 dark:text-gray-400">
                {handleOf(userId)}
              </p>
            </div>
          </div>
          <p data-testid="relation" className="mt-4 text-sm text-gray-600 dark:text-gray-300">
            {blocked ? 'You have blocked this person.' : RELATION_TEXT[relation]}
            {relation !== 'self' && following ? ' You follow their public posts.' : ''}
          </p>
          <FormError message={startError ?? error} />
          <div className="mt-6 w-full max-w-md space-y-3">
            {blocked ? (
              <SecondaryButton
                onClick={() => run(() => unblockUser(heard!.matrix, userId), 'Could not unblock.')}
              >
                Unblock
              </SecondaryButton>
            ) : null}
            {relation === 'self' ? (
              <>
                <input
                  ref={photoInput}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void changePhoto(file)
                  }}
                />
                <SecondaryButton onClick={() => photoInput.current?.click()}>
                  Change photo
                </SecondaryButton>
              </>
            ) : null}
            {!blocked && relation === 'none' ? (
              <PrimaryButton
                type="button"
                disabled={busy || !heard || profile === undefined}
                onClick={() =>
                  run(
                    () => heard!.requestConnection(userId),
                    'Could not send the request. Check the link and try again.',
                  )
                }
              >
                Connect
              </PrimaryButton>
            ) : null}
            {!blocked && relation === 'connected' ? (
              <PrimaryButton
                type="button"
                disabled={busy || !heard}
                onClick={() =>
                  run(async () => {
                    const roomId = await heard!.ensureDm(userId)
                    router.push(`/dm/${encodeURIComponent(roomId)}`)
                  }, 'Could not open a conversation. Try again.')
                }
              >
                Message
              </PrimaryButton>
            ) : null}
            {relation !== 'self' && publicExists && !following ? (
              <SecondaryButton
                onClick={() =>
                  run(
                    () => followPublic(heard!.matrix, userId),
                    'Could not follow. Their profile may not be public.',
                  )
                }
              >
                Follow public posts
              </SecondaryButton>
            ) : null}
            {relation !== 'self' && following ? (
              <SecondaryButton
                onClick={() =>
                  run(() => unfollowPublic(heard!.matrix, userId), 'Could not unfollow.')
                }
              >
                Unfollow
              </SecondaryButton>
            ) : null}
            {!blocked && relation !== 'self' ? (
              <div className="flex gap-4 text-sm">
                <button
                  type="button"
                  data-testid="block"
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Block ${name}? They will not reach you, any conversation ends, and they lose access to your posts.`,
                      )
                    )
                      return
                    run(() => blockUser(heard!.matrix, userId), 'Could not block.')
                  }}
                  className="text-red-600 underline"
                >
                  Block
                </button>
                <button
                  type="button"
                  data-testid="report-person"
                  onClick={() =>
                    run(
                      () =>
                        reportWithPrompt(heard!, {
                          roomId: privateRoomId ?? publicRoom?.roomId ?? '-',
                          reportedUserId: userId,
                        }),
                      'Could not send the report.',
                    )
                  }
                  className="underline"
                >
                  Report
                </button>
              </div>
            ) : null}
            {relation === 'self' ? (
              <>
                <SecondaryButton onClick={() => router.push('/welcome')}>
                  Edit profile
                </SecondaryButton>
                <label className="flex items-start gap-3 rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-800">
                  <input
                    type="checkbox"
                    data-testid="public-toggle"
                    checked={selfPublic}
                    disabled={busy || !heard}
                    onChange={(e) => {
                      const on = e.target.checked
                      if (
                        on &&
                        !window.confirm(
                          'Make your profile public? Posts you mark "Everyone" will be readable by anyone on the internet, unencrypted, and can be copied. Connections-only posts stay private.',
                        )
                      )
                        return
                      run(
                        () =>
                          setProfilePublic(heard!.matrix, on, profile?.displayName ?? undefined),
                        'Could not change that.',
                      )
                    }}
                    className="mt-0.5 h-5 w-5"
                  />
                  <span>
                    <span className="font-medium">Public profile</span>
                    <span className="block text-gray-500 dark:text-gray-400">
                      {selfPublic ? (
                        <>
                          On. Anyone can read your public posts at{' '}
                          <Link href={`/p/${params.username}`} className="underline">
                            /p/{params.username}
                          </Link>
                          .
                        </>
                      ) : (
                        'Off. Only connections can read your posts.'
                      )}
                    </span>
                  </span>
                </label>
              </>
            ) : null}
          </div>
          {heard && relation === 'self' && privateRoomId ? (
            <div className="mt-6 w-full max-w-2xl">
              <PostComposer heard={heard} audiences={ownAudiences(heard)} />
            </div>
          ) : null}
          {heard && (privateRoomId || following) ? (
            <section className="mt-6">
              <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Posts</h2>
              <PostList
                heard={heard}
                posts={posts}
                showAuthor={false}
                roomIds={[privateRoomId, following ? publicRoom!.roomId : null].filter(
                  (id): id is string => id !== null,
                )}
              />
            </section>
          ) : null}
        </>
      )}
    </main>
  )
}
