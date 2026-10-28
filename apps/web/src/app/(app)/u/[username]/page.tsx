'use client'

import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import {
  blockUser,
  blockedByNotices,
  isBlocked,
  isBlockedBy,
  isPersonaUserId,
  unblockUser,
  findPublicProfileRoom,
  followPublic,
  roomPosts,
  heardGroupState,
  looksLikeProfileRoomOf,
  unfollowPublic,
  type HeardPost,
  type ProfileRelation,
} from '@heard/core'
import { HOMESERVER_URL } from '@/lib/client/heard'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { useRoomPosts } from '@/lib/client/use-feed'
import { reportWithPrompt } from '@/lib/client/reports-api'
import { FormError, PrimaryButton, SecondaryButton } from '@/components/auth-form'
import { PostList } from '@/components/post-list'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { ProfileAbout } from '@/components/profile-about'
import { AppHeader } from '@/components/app-header'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { PostComposer } from '@/components/post-composer'
import { ownAudiences } from '@/lib/client/audiences'
import { recordAiFollow } from '@/lib/client/ai-directory'
import { loadPublicPostMentions } from '@/lib/client/post-mentions'

const SERVER_NAME = process.env['NEXT_PUBLIC_SERVER_NAME'] ?? new URL(HOMESERVER_URL).hostname

const publicPreviewSchema = z.object({
  profile: z.object({
    roomId: z.string(),
    userId: z.string(),
    posts: z.array(
      z.object({
        eventId: z.string(),
        body: z.string(),
        ts: z.number(),
        editedAt: z.number().optional(),
        mentions: z.array(z.string()),
        images: z.array(
          z.object({
            url: z.string().startsWith('mxc://'),
            w: z.number().optional(),
            h: z.number().optional(),
            mimetype: z.string(),
          }),
        ),
        videos: z
          .array(
            z.object({
              url: z.string().startsWith('mxc://'),
              duration: z.number(),
              thumbnailUrl: z.string().startsWith('mxc://').optional(),
            }),
          )
          .optional(),
      }),
    ),
  }),
})

async function loadPublicPreview(username: string): Promise<{
  roomId: string
  posts: HeardPost[]
} | null> {
  const response = await fetch(`/api/public-profile?username=${encodeURIComponent(username)}`)
  if (response.status === 404) return null
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not load public profile.')
  const { profile } = publicPreviewSchema.parse(await response.json())
  return {
    roomId: profile.roomId,
    posts: profile.posts.map((post) => ({
      roomId: profile.roomId,
      eventId: post.eventId,
      author: profile.userId,
      body: post.body,
      ts: post.ts,
      wasEncrypted: false,
      images: post.images.map((image) => ({
        url: image.url,
        info: { mimetype: image.mimetype, size: 0, w: image.w, h: image.h },
      })),
      videos: post.videos?.map((video) => ({
        url: video.url,
        info: { mimetype: 'video/mp4', size: 0, duration: video.duration },
        ...(video.thumbnailUrl
          ? {
              thumbnail: {
                url: video.thumbnailUrl,
                info: { mimetype: 'image/jpeg', size: 0 },
              },
            }
          : {}),
      })),
      ...(post.editedAt === undefined ? {} : { editedAt: post.editedAt }),
      mentions: post.mentions,
    })),
  }
}

const RELATION_TEXT: Record<ProfileRelation, string> = {
  self: '',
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
  const [publicRoomId, setPublicRoomId] = useState<string | null>(null)
  const [publicPreviewPosts, setPublicPreviewPosts] = useState<HeardPost[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ownProfile, setOwnProfile] = useState<OwnProfile | null>(null)
  const [view, setView] = useState<'posts' | 'tagged'>('posts')
  const [publicTaggedPosts, setPublicTaggedPosts] = useState<HeardPost[]>([])
  useEffect(() => {
    if (!heard) return
    let active = true
    void loadOwnProfile(heard).then((value) => {
      if (active) setOwnProfile(value)
    })
    return () => {
      active = false
    }
  }, [heard])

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
    loadPublicPreview(params.username)
      .then((preview) => {
        if (cancelled) return
        setPublicExists(Boolean(preview))
        setPublicRoomId(preview?.roomId ?? null)
        setPublicPreviewPosts(preview?.posts ?? [])
      })
      .catch(() => {
        if (!cancelled) {
          setPublicExists(false)
          setPublicRoomId(null)
          setPublicPreviewPosts([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [heard, params.username, userId])
  // Whether this person blocked us: our own membership in their profile rooms says so.
  const [blockedByServer, setBlockedByServer] = useState(false)
  useEffect(() => {
    if (!heard) return
    let active = true
    isBlockedBy(heard.matrix, userId)
      .then((value) => {
        if (active) setBlockedByServer(value)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, userId])
  useEffect(() => {
    if (!heard) return
    let active = true
    loadPublicPostMentions(heard, userId)
      .then(({ posts }) => {
        if (active) setPublicTaggedPosts(posts)
      })
      .catch(() => {
        if (active) setPublicTaggedPosts([])
      })
    return () => {
      active = false
    }
  }, [heard, userId])

  const relation: ProfileRelation = heard ? heard.relationTo(userId) : 'none'
  void version
  const privateRoomId =
    relation === 'self'
      ? (heard?.profileRoomId ?? null)
      : relation === 'connected'
        ? (heard?.matrix
            .getRooms()
            .find(
              (room) =>
                room.getMyMembership() === 'join' &&
                heardGroupState(room)?.audience !== 'everyone' &&
                looksLikeProfileRoomOf(room, userId),
            )?.roomId ?? null)
        : null
  const publicRoom = heard ? findPublicProfileRoom(heard.matrix, userId) : null
  const following = publicRoom?.getMyMembership() === 'join'
  const blocked = heard && relation !== 'self' ? isBlocked(heard.matrix, userId) : false
  // They blocked us. Public posts stay readable, as when signed out, but nothing is actionable.
  const blockedBy =
    !!heard &&
    relation !== 'self' &&
    !blocked &&
    (blockedByServer || blockedByNotices(heard.matrix).some((notice) => notice.userId === userId))
  const privatePosts = useRoomPosts(heard, blockedBy ? null : privateRoomId)
  const joinedPublicPosts = useRoomPosts(
    heard,
    blocked || blockedBy || !following ? null : publicRoomId,
  )
  const publicPosts = blocked
    ? []
    : following && !blockedBy
      ? joinedPublicPosts
      : publicPreviewPosts
  const posts: HeardPost[] = [...privatePosts, ...publicPosts].sort((a, b) => b.ts - a.ts)
  const localTaggedPosts = heard
    ? heard.matrix
        .getRooms()
        .filter((room) => room.getMyMembership() === 'join')
        .flatMap(roomPosts)
        .filter((post) => post.author !== userId && post.mentions.includes(userId))
    : []
  const taggedPosts = [
    ...new Map(
      [...localTaggedPosts, ...publicTaggedPosts].map((post) => [post.eventId, post]),
    ).values(),
  ].sort((a, b) => b.ts - a.ts)
  // Your own profile tile holds the create-post action, so it has no Posts/Tagged tabs (BLI-1705).
  const activeView = relation === 'self' ? 'posts' : view
  const displayedPosts = activeView === 'tagged' ? taggedPosts : posts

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
  const profileCard = (
    <div data-testid="profile-tile" className="profile-tile !aspect-auto">
      {heard && (
        <ProfileAbout
          key={`${userId}:${blocked ? 'blocked' : (privateRoomId ?? publicRoomId ?? 'none')}`}
          heard={heard}
          roomId={blocked ? null : (privateRoomId ?? publicRoomId)}
          name={name}
          avatarUrl={profile?.avatarUrl ?? null}
          userId={userId}
          nameHref={relation === 'self' ? '/settings/profile' : undefined}
        />
      )}
      <p data-testid="relation" className="mt-4 text-sm text-gray-600 dark:text-gray-300">
        {blocked
          ? 'You have blocked this person.'
          : blockedBy
            ? 'You are blocked.'
            : RELATION_TEXT[relation]}
        {relation !== 'self' && following && !blockedBy ? ' You follow their public posts.' : ''}
      </p>
      {blockedBy && (
        <p data-testid="blocked-by" role="status" className="mt-2 text-sm text-gray-500">
          {name} has blocked you. You cannot connect, message, follow, like or comment.
        </p>
      )}
      {!blocked && !blockedBy && relation === 'none' && (
        <p className="mt-2 text-sm text-gray-500">
          Once accepted, you will share profile posts with each other.
        </p>
      )}
      <FormError message={startError ?? error} />
      {relation !== 'self' && (
        <div role="tablist" aria-label="Profile posts" className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'posts'}
            onClick={() => setView('posts')}
            className={`h-10 rounded-full border text-sm ${view === 'posts' ? 'bg-white text-gray-950' : ''}`}
          >
            Posts
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'tagged'}
            onClick={() => setView('tagged')}
            className={`h-10 rounded-full border text-sm ${view === 'tagged' ? 'bg-white text-gray-950' : ''}`}
          >
            Tagged{taggedPosts.length ? ` (${taggedPosts.length})` : ''}
          </button>
        </div>
      )}
      <div className="mt-4 w-full space-y-3">
        {relation === 'self' && heard?.profileRoomId && (
          <CreatePostDialog context="Your profile">
            {(close) => (
              <PostComposer heard={heard} audiences={ownAudiences(heard)} onPosted={close} />
            )}
          </CreatePostDialog>
        )}
        {blocked ? (
          <SecondaryButton
            onClick={() => run(() => unblockUser(heard!.matrix, userId), 'Could not unblock.')}
          >
            Unblock
          </SecondaryButton>
        ) : null}

        {!blocked && !blockedBy && relation === 'none' ? (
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
        {!blocked && !blockedBy && relation === 'connected' ? (
          <>
            <PrimaryButton
              type="button"
              disabled={busy || !heard}
              onClick={() =>
                run(async () => {
                  const roomId = await heard!.ensureDm(userId)
                  router.push(`/messages/${encodeURIComponent(roomId)}`)
                }, 'Could not open a conversation. Try again.')
              }
            >
              Message
            </PrimaryButton>
            <SecondaryButton
              type="button"
              disabled={busy || !heard}
              onClick={() =>
                run(() => heard!.disconnectConnection(userId), 'Could not disconnect. Try again.')
              }
            >
              Disconnect
            </SecondaryButton>
          </>
        ) : null}
        {!blockedBy && relation !== 'self' && publicExists && !following ? (
          <SecondaryButton
            onClick={() =>
              run(async () => {
                setPublicRoomId(await followPublic(heard!.matrix, userId))
                if (isPersonaUserId(userId))
                  await recordAiFollow(heard!, userId, true).catch(() => undefined)
              }, 'Could not follow. Their profile may not be public.')
            }
          >
            Follow public posts
          </SecondaryButton>
        ) : null}
        {!blockedBy && relation !== 'self' && following ? (
          <SecondaryButton
            onClick={() =>
              run(async () => {
                setPublicPreviewPosts(joinedPublicPosts)
                await unfollowPublic(heard!.matrix, userId)
                if (isPersonaUserId(userId))
                  await recordAiFollow(heard!, userId, false).catch(() => undefined)
                try {
                  const preview = await loadPublicPreview(params.username)
                  setPublicRoomId(preview?.roomId ?? null)
                  setPublicPreviewPosts(preview?.posts ?? joinedPublicPosts)
                } catch {
                  // The joined timeline already provides a public snapshot while leave sync settles.
                }
              }, 'Could not unfollow.')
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
      </div>
    </div>
  )
  return (
    <main className="home-shell profile-shell">
      <AppHeader heard={heard} profile={ownProfile} />
      {profile === null ? (
        <p>No one is here by that name.</p>
      ) : (
        <>
          <div className="home-feed">
            {heard ? (
              <PostList
                key={userId}
                heard={heard}
                posts={displayedPosts}
                showAuthor={activeView === 'tagged'}
                presentation="home"
                // You post from your own profile card, so you can edit and delete your posts here too.
                allowEdit={relation === 'self'}
                allowEngagement={
                  activeView === 'posts' &&
                  !blockedBy &&
                  (following || relation === 'connected' || relation === 'self')
                }
                leading={profileCard}
                roomIds={[
                  blockedBy ? null : privateRoomId,
                  following && !blockedBy ? publicRoomId : null,
                ].filter((id): id is string => id !== null)}
              />
            ) : (
              <div className="post-grid">{profileCard}</div>
            )}
          </div>
        </>
      )}
    </main>
  )
}
