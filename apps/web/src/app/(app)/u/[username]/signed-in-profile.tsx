'use client'
import { ProfileFilter } from '@/components/filter-as'

import { warningFields, postWarnings, postQuote } from '@heard/core/post-identity'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import {
  acceptProfileHistory,
  retryConnectionSync,
  timelineWithPending,
  blockUser,
  blockedByNotices,
  isBlocked,
  isBlockedBy,
  isPersonaUserId,
  unblockUser,
  findPublicProfileRoom,
  type HeardClient,
  followPublic,
  linkedConnectionsPost,
  heardGroupState,
  looksLikeProfileRoomOf,
  unfollowPublic,
  type HeardPost,
  type ProfileRelation,
} from '@heard/core'
import { HOMESERVER_URL } from '@/lib/client/heard'
import { useHeard, useConnectionProgress } from '@/lib/client/use-heard'
import { useProfileAgentSettingsHref } from '@/lib/client/use-profile-agent-settings'
import { useRoomPosts, useRoomPostState } from '@/lib/client/use-feed'
import { ConnectionProgressStatus } from '@/components/connection-progress'
import { ProfilePlaceholder, ProfileSkeleton } from '@/components/profile-loading'
import { ProfileFeedStatus } from '@/components/profile-feed-status'
import { reportWithPrompt } from '@/lib/client/reports-api'
import { FormError } from '@/components/auth-form'
import { ProfileCardActions } from '@/components/profile-card-actions'
import { usePublicReposts } from '@/lib/client/public-reposts'
import { PostList } from '@/components/post-list'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { ProfileAbout } from '@/components/profile-about'
import { AgentProvenance } from '@/components/agent-badge'
import { AppHeader } from '@/components/app-header'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { PostComposer } from '@/components/post-composer'
import { ownAudiences } from '@/lib/client/audiences'
import { ProfileFrequency } from '@/components/profile-frequency'
import { ProfileRelationships } from '@/components/profile-relationships'
import { ProfilePersonDetails } from '@/components/ai-discovery-card'
import type { AiListing } from '@/lib/server/ai-directory'
import { readAi, recordAiFollow } from '@/lib/client/ai-directory'

const SERVER_NAME = process.env['NEXT_PUBLIC_SERVER_NAME'] ?? new URL(HOMESERVER_URL).hostname

const publicPreviewSchema = z.object({
  profile: z.object({
    roomId: z.string(),
    userId: z.string(),
    posts: z.array(
      z.object({
        eventId: z.string(),
        originalId: z.string().optional(),
        quote: z.unknown().transform(postQuote).optional(),
        ...warningFields,
        allowQuotes: z.boolean().optional(),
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
  return previewFeed(profile)
}

function previewFeed(profile: z.infer<typeof publicPreviewSchema>['profile']) {
  return {
    roomId: profile.roomId,
    posts: profile.posts.map((post) => ({
      roomId: profile.roomId,
      eventId: post.eventId,
      originalId: post.originalId,
      author: profile.userId,
      ...postWarnings(post),
      body: post.body,
      quote: post.quote,
      allowQuotes: post.allowQuotes,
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
  connecting: '',
  requested: 'Request sent. They will see it next time they open heard.',
  invited: 'They accepted. Joining…',
  none: '',
}

export default function SignedInProfile({
  linkedProfile,
}: {
  linkedProfile?: z.infer<typeof publicPreviewSchema>['profile']
}) {
  const params = useParams<{ username: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { heard, error: startError } = useHeard()
  const connectionProgress = useConnectionProgress(heard)
  const userId = `@${params.username}:${SERVER_NAME}`
  const agentSettingsHref = useProfileAgentSettingsHref(heard, userId)
  const [otherProfile, setProfile] = useState<
    { displayName: string | null; avatarUrl: string | null } | null | undefined
  >(undefined)
  const [listing, setListing] = useState<AiListing | null>(null)
  useEffect(() => {
    if (!heard || !isPersonaUserId(userId)) return
    const abort = new AbortController()
    async function load() {
      try {
        const entry = await readAi(heard!, userId, abort.signal)
        if (!abort.signal.aborted) setListing(entry)
      } catch {
        /* Public metadata is optional; profile actions remain available. */
      }
    }
    void load()
    return () => abort.abort()
  }, [heard, userId])
  const [publicExists, setPublicExists] = useState<boolean | null>(null)
  const [publicRoomId, setPublicRoomId] = useState<string | null>(null)
  const [publicPreviewPosts, setPublicPreviewPosts] = useState<HeardPost[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [historyAttempt, setHistoryAttempt] = useState(0)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [ownProfile, setOwnProfile] = useState<OwnProfile | null>(null)
  const profile = heard?.userId === userId ? (ownProfile ?? undefined) : otherProfile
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
    if (userId !== heard.userId)
      heard.matrix
        .getProfileInfo(userId)
        .then((info) => {
          if (!cancelled)
            setProfile({
              displayName: info.displayname ?? null,
              avatarUrl: info.avatar_url ?? null,
            })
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

  const relation: ProfileRelation = heard ? heard.relationTo(userId) : 'none'
  const privateRoomId =
    relation === 'self'
      ? (heard?.profileRoomId ?? null)
      : relation === 'connected' || relation === 'connecting'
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
  const privateFeed = useRoomPostState(heard, blocked || blockedBy ? null : privateRoomId)
  const privatePosts = privateFeed.posts
  const joinedPublicPosts = useRoomPosts(
    heard,
    blocked || blockedBy || !following ? null : (publicRoom?.roomId ?? null),
  )
  const publicPosts = blocked
    ? []
    : following && !blockedBy
      ? joinedPublicPosts
      : publicPreviewPosts
  const linked =
    !blocked &&
    linkedProfile?.userId === userId &&
    [linkedProfile.posts[0]?.originalId, linkedProfile.posts[0]?.eventId].includes(
      searchParams.get('post') ?? '',
    ) &&
    !publicPosts.some((post) =>
      [post.originalId, post.eventId].includes(searchParams.get('post') ?? ''),
    )
      ? previewFeed(linkedProfile).posts
      : []
  const requestedPost = searchParams.get('post')
  const privatePostLoaded = privatePosts.some(
    (p) => p.eventId === requestedPost || p.originalId === requestedPost,
  )
  const [olderPrivate, setOlderPrivate] = useState<{
    client: HeardClient
    room: string
    post: HeardPost
  } | null>(null)
  useEffect(() => {
    if (!heard || !privateRoomId || !requestedPost || privatePostLoaded || blocked || blockedBy)
      return
    let active = true
    linkedConnectionsPost(heard.matrix, privateRoomId, userId, requestedPost)
      .then((post) => {
        if (active && post) setOlderPrivate({ client: heard, room: privateRoomId, post })
      })
      .catch(() => {
        if (active) setOlderPrivate(null)
      })
    return () => {
      active = false
    }
  }, [heard, privateRoomId, requestedPost, privatePostLoaded, userId, blocked, blockedBy])
  const older =
    !blocked &&
    !blockedBy &&
    !privatePostLoaded &&
    olderPrivate?.client === heard &&
    olderPrivate?.room === privateRoomId &&
    (olderPrivate.post.originalId ?? olderPrivate.post.eventId) === requestedPost
      ? [olderPrivate.post]
      : []
  const boosts = usePublicReposts(blocked || blockedBy ? [] : [params.username])
  const posts: HeardPost[] = [...privatePosts, ...older, ...publicPosts, ...linked, ...boosts].sort(
    (a, b) => b.ts - a.ts,
  )
  const progress = connectionProgress.find((person) => person.userId === userId)
  const missingAccess =
    (relation === 'connecting' || relation === 'connected') &&
    !privateRoomId &&
    !blocked &&
    !blockedBy
  const incomplete = !!progress || missingAccess || privateFeed.unreadable

  useEffect(() => {
    if (!heard || !privateRoomId || blocked || blockedBy || relation === 'self') return
    let active = true
    const timer = setTimeout(() => {
      active = false
      setHistoryBusy(false)
      setHistoryError('Loading is taking longer than expected. You can retry.')
    }, 15_000)
    async function recover() {
      try {
        await acceptProfileHistory(heard!.matrix, privateRoomId!)
        const room = heard!.matrix.getRoom(privateRoomId!)
        if (room && active)
          await Promise.allSettled(
            timelineWithPending(room)
              .filter((event) => event.isEncrypted() && !event.isRedacted())
              .map((event) => heard!.matrix.decryptEventIfNeeded(event)),
          )
      } catch {
        if (active) setHistoryError('Could not load shared history. Try again shortly.')
      } finally {
        clearTimeout(timer)
        if (active) setHistoryBusy(false)
      }
    }
    void recover()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [heard, privateRoomId, blocked, blockedBy, relation, historyAttempt])

  async function retryPosts() {
    if (!heard || blocked || blockedBy) return
    setHistoryBusy(true)
    setHistoryError(null)
    if (!missingAccess) {
      setHistoryAttempt((value) => value + 1)
      return
    }
    try {
      await heard.requestConnection(userId)
      await heard.acceptPendingProfileInvites()
    } catch {
      setHistoryError('Could not resume access to their posts. Try again shortly.')
    } finally {
      setHistoryBusy(false)
    }
  }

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
  const showStatusUnderMessage = !blocked && !blockedBy && relation === 'connected'
  const relationStatus = (
    <p data-testid="relation" className="mt-4 text-sm text-gray-600 dark:text-gray-300">
      {blocked
        ? 'You have blocked this person.'
        : blockedBy
          ? 'You are blocked.'
          : progress
            ? ''
            : RELATION_TEXT[relation]}
      {relation !== 'self' && following && !blockedBy ? ' You follow their public posts.' : ''}
    </p>
  )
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
          fallbackBio={
            !blocked && !blockedBy && listing?.userId === userId ? listing.summary : undefined
          }
          showFediverseHandle={!!publicExists && !blocked && !blockedBy}
          nameHref={relation === 'self' ? '/settings/profile' : undefined}
        />
      )}
      {heard && !blocked && !blockedBy && (
        <ProfileRelationships key={userId} heard={heard} userId={userId} />
      )}
      {heard && relation !== 'self' && !blocked && !blockedBy && (
        <div className="flex flex-wrap gap-x-5">
          {(following || relation === 'connected') && (
            <ProfileFrequency heard={heard} source={userId} label={name} />
          )}
          <ProfileFilter heard={heard} actor={userId} label={name} />
        </div>
      )}
      {!showStatusUnderMessage && relationStatus}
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
      {progress && !blocked && !blockedBy && (
        <ConnectionProgressStatus
          progress={progress}
          busy={busy || historyBusy}
          onRetry={() =>
            void run(async () => {
              if (progress.needsConfirmation) await heard!.requestConnection(userId)
              await retryConnectionSync(heard!.matrix)
            }, 'Could not sync the connection. Heard will retry automatically.')
          }
        />
      )}
      {incomplete && !progress && (
        <ProfileFeedStatus
          state={missingAccess ? 'access' : 'encrypted'}
          busy={historyBusy}
          error={historyError}
          onRetry={() => void retryPosts()}
        />
      )}
      <ProfileCardActions
        messageDescription={showStatusUnderMessage ? relationStatus : undefined}
        agentSettingsHref={agentSettingsHref}
        relation={relation}
        blocked={blocked}
        blockedBy={blockedBy}
        following={following}
        publicExists={!!publicExists}
        busy={busy}
        ready={!!heard}
        profileLoading={profile === undefined}
        onUnblock={() => run(() => unblockUser(heard!.matrix, userId), 'Could not unblock.')}
        onConnect={() =>
          run(
            () => heard!.requestConnection(userId),
            'Could not send the request. Check the link and try again.',
          )
        }
        onMessage={() =>
          run(async () => {
            const roomId = await heard!.ensureDm(userId)
            router.push(`/messages/${encodeURIComponent(roomId)}`)
          }, 'Could not open a conversation. Try again.')
        }
        onDisconnect={() =>
          run(() => heard!.disconnectConnection(userId), 'Could not disconnect. Try again.')
        }
        onFollow={() =>
          run(async () => {
            setPublicRoomId(await followPublic(heard!.matrix, userId))
            if (isPersonaUserId(userId))
              await recordAiFollow(heard!, userId, true).catch(() => undefined)
          }, 'Could not follow. Their profile may not be public.')
        }
        onUnfollow={() =>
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
        onBlock={() => {
          if (
            !window.confirm(
              `Block ${name}? They will not reach you, any conversation ends, and they lose access to your posts.`,
            )
          )
            return
          run(() => blockUser(heard!.matrix, userId), 'Could not block.')
        }}
        onReport={() =>
          run(
            () =>
              reportWithPrompt(heard!, {
                roomId: privateRoomId ?? publicRoom?.roomId ?? '-',
                reportedUserId: userId,
              }),
            'Could not send the report.',
          )
        }
      >
        {relation === 'self' && heard?.profileRoomId && (
          <CreatePostDialog
            context="Your profile"
            label="Post"
            openRequested={searchParams.get('compose') === '1'}
            onRequestClose={() => {
              const url = new URL(window.location.href)
              url.searchParams.delete('compose')
              window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
            }}
          >
            {(close) => (
              <PostComposer heard={heard} audiences={ownAudiences(heard)} onPosted={close} />
            )}
          </CreatePostDialog>
        )}
      </ProfileCardActions>
      {!blocked && !blockedBy && listing?.userId === userId && (
        <ProfilePersonDetails entry={listing} />
      )}
      {/* Small print, last on the card: who manages an agent or AI persona and where it runs. */}
      <div className="mt-4 empty:hidden">
        <AgentProvenance heard={heard} roomId={privateRoomId ?? null} userId={userId} />
      </div>
    </div>
  )
  return (
    <main className="home-shell profile-shell">
      <AppHeader heard={heard} profile={ownProfile} />
      {!heard && !startError ? (
        <div className="home-feed">
          <ProfileSkeleton />
        </div>
      ) : profile === null ? (
        <p>No one is here by that name.</p>
      ) : (
        <>
          <div className="home-feed">
            {heard ? (
              <PostList
                key={userId}
                heard={heard}
                posts={posts}
                incomplete={incomplete}
                showAuthor={false}
                presentation="home"
                // You post from your own profile card, so you can edit and delete your posts here too.
                allowEdit={relation === 'self'}
                allowEngagement={
                  !blockedBy && (following || !!privateRoomId || relation === 'self')
                }
                loading={
                  !blocked && (profile === undefined || (!following && publicExists === null))
                }
                leading={profile === undefined ? <ProfilePlaceholder /> : profileCard}
                roomIds={[
                  blocked || blockedBy ? null : privateRoomId,
                  following && !blocked && !blockedBy ? (publicRoom?.roomId ?? null) : null,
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
