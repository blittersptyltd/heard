'use client'
import { isAutomatedPublication } from './publication-metadata'
import { useServerLabels } from './account-labels'
import { feedBlocks, filterAs, type FilterAs } from './filter-as'

import { useLocalAccountTypes } from './account-types'
import { useRemoteNonPeople } from './remote-profile'
import type { DeclaredAccountType } from '@/lib/account-type'
import { herdRoomIdSchema } from '@heard/core/herd-content'
import { warningFields, postWarnings, postQuote } from '@/lib/post-metadata'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import {
  HERD_FOLLOWS_EVENT_TYPE,
  isAgentUserId,
  followedHerds,
  joinedHerdFeedItems,
  mergeHerdFeedItems,
  rankHerdFeed,
  setHerdFollow,
  uniqueInteractions,
  watchFeed,
  type HeardClient,
  type HeardPost,
  type HerdFeedFilter,
  type HerdFeedItem,
} from '@heard/core'

/** Media means an attached photo or video, not a text post's link preview. */
export function mediaOnlyPosts(posts: HeardPost[]): HeardPost[] {
  return posts.filter(
    (post) =>
      post.images.length > 0 ||
      (post.videos?.length ?? 0) > 0 ||
      !!post.repost?.photos?.length ||
      !!post.remote?.photos.length,
  )
}

export function excludedAccount(
  author: string | undefined,
  local: ReadonlyMap<string, DeclaredAccountType | undefined>,
  remote: ReadonlySet<string>,
  override: FilterAs = 'default',
) {
  if (!author) return false
  if (override !== 'default') return true
  if (author.startsWith('https://')) {
    const name = /^https:\/\/[^/]+\/ap\/([^/?#]+)\/?$/.exec(author)?.[1]
    return remote.has(author) || !!(name && isAgentUserId(name))
  }
  return isAgentUserId(author) || !!local.get(author)
}

export function useAccountFilter(heard: HeardClient | null, humanOnly: boolean) {
  const local = useLocalAccountTypes(heard)
  const remote = useRemoteNonPeople(humanOnly)
  const labels = useServerLabels(heard)
  const blocks = heard ? feedBlocks(heard) : new Set<string>()
  return (author?: string) =>
    !!author &&
    (blocks.has(author) ||
      !!heard?.matrix.isUserIgnored?.(author) ||
      (humanOnly &&
        (labels.has(author) ||
          excludedAccount(
            author,
            local,
            remote,
            heard && author && author !== heard.userId ? filterAs(heard, author) : 'default',
          ))))
}

/** Check the author, original and sharer before Highlights chooses its posts. */
export function filterAccounts(
  posts: HeardPost[],
  shouldHide: (id?: string) => boolean,
  humanOnly = true,
) {
  // Matrix account data can change on every sync. Reuse a decision only within this pass.
  const decisions = new Map<string, boolean>()
  function excluded(actor?: string) {
    if (!actor) return false
    const prior = decisions.get(actor)
    if (prior !== undefined) return prior
    const hide = shouldHide(actor)
    decisions.set(actor, hide)
    return hide
  }
  return posts.filter(
    (post) =>
      (!humanOnly || !isAutomatedPublication(post)) &&
      !excluded(post.author) &&
      !excluded(post.repost?.author) &&
      !excluded(post.remote?.repostedBy?.actor),
  )
}

export function humanOnlyPosts(posts: HeardPost[], nonPeople: ReadonlySet<string> = new Set()) {
  const local = new Map()
  return filterAccounts(posts, (id) => excludedAccount(id, local, nonPeople))
}

const mxc = z.string().startsWith('mxc://')
const interaction = z.object({ userId: z.string(), ts: z.number() })
const publicHerdPostSchema = z.object({
  roomId: herdRoomIdSchema,
  herdName: z.string().max(64),
  eventId: z.string(),
  author: z.string(),
  authorName: z.string().max(256).optional(),
  authorAvatarUrl: mxc.nullable().optional(),
  quote: z.unknown().transform(postQuote).optional(),
  ...warningFields,
  allowQuotes: z.boolean().optional(),
  body: z.string(),
  ts: z.number(),
  editedAt: z.number().optional(),
  question: z.boolean().optional(),
  mentions: z.array(z.string()),
  images: z.array(
    z.object({
      url: mxc,
      w: z.number().optional(),
      h: z.number().optional(),
      mimetype: z.string(),
    }),
  ),
  videos: z
    .array(z.object({ url: mxc, duration: z.number(), thumbnailUrl: mxc.optional() }))
    .optional(),
  likes: z.array(interaction).max(1000),
  comments: z.array(interaction).max(1000),
})
type PublicHerdPost = z.infer<typeof publicHerdPostSchema>

/** A server post as a HeardPost (unencrypted, with the community name and counts as fallbacks). */
export function publicHerdItem(post: PublicHerdPost, now = Date.now()): HerdFeedItem {
  const likes = uniqueInteractions(post.likes, now)
  const heardPost: HeardPost = {
    roomId: post.roomId,
    eventId: post.eventId,
    author: post.author,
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
    ...(post.videos?.length
      ? {
          videos: post.videos.map((video) => ({
            url: video.url,
            info: { mimetype: 'video/mp4', size: 0, duration: video.duration },
            ...(video.thumbnailUrl
              ? {
                  thumbnail: { url: video.thumbnailUrl, info: { mimetype: 'image/jpeg', size: 0 } },
                }
              : {}),
          })),
        }
      : {}),
    ...(post.editedAt === undefined ? {} : { editedAt: post.editedAt }),
    mentions: post.mentions,
    ...(post.authorName ? { authorName: post.authorName } : {}),
    authorAvatarUrl: post.authorAvatarUrl ?? null,
    ...(post.question ? { question: true } : {}),
    herdName: post.herdName,
    publicCounts: { likes: likes.length, comments: post.comments.length },
  }
  return { post: heardPost, likes, comments: post.comments }
}

/** Public community posts from the server: every listed public community, or one when roomId is given. */
export async function loadPublicHerdFeed(
  heard: HeardClient,
  roomId?: string,
): Promise<{ items: HerdFeedItem[]; isPublic: boolean }> {
  const response = await fetch(
    `/api/herd-feed${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''}`,
    { headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` } },
  )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not load public community posts.')
  const data = z
    .object({ posts: z.array(z.unknown()), public: z.boolean().optional() })
    .parse(await response.json())
  // One malformed post must not hide the rest.
  const items = data.posts.flatMap((raw) => {
    const parsed = publicHerdPostSchema.safeParse(raw)
    return parsed.success ? [publicHerdItem(parsed.data)] : []
  })
  return { items, isPublic: data.public ?? true }
}

/** Followed communities, live across devices, with an optimistic toggle. */
export function useHerdFollows(heard: HeardClient | null): {
  followed: ReadonlySet<string>
  setFollow: (roomId: string, follow: boolean) => Promise<void>
} {
  const [version, setVersion] = useState(0)
  const [pending, setPending] = useState<Map<string, boolean>>(new Map())
  useEffect(() => {
    if (!heard) return
    // matrix-js-sdk's ClientEvent.AccountData, and RoomEvent.MyMembership (joining or leaving a
    // community follows or unfollows it implicitly).
    const onData = (event: { getType(): string }) => {
      if (event.getType() !== HERD_FOLLOWS_EVENT_TYPE) return
      // Synced account data is the truth again.
      setPending(new Map())
      setVersion((v) => v + 1)
    }
    const onMembership = () => setVersion((v) => v + 1)
    const matrix = heard.matrix as unknown as {
      on(name: string, listener: (...args: never[]) => void): void
      off(name: string, listener: (...args: never[]) => void): void
    }
    matrix.on('accountData', onData)
    matrix.on('Room.myMembership', onMembership)
    return () => {
      matrix.off('accountData', onData)
      matrix.off('Room.myMembership', onMembership)
    }
  }, [heard])
  const followed = useMemo(() => {
    void version
    const set = heard ? followedHerds(heard.matrix) : new Set<string>()
    for (const [roomId, follow] of pending) {
      if (follow) set.add(roomId)
      else set.delete(roomId)
    }
    return set
  }, [heard, version, pending])
  const setFollow = useCallback(
    async (roomId: string, follow: boolean) => {
      if (!heard) return
      setPending((old) => new Map(old).set(roomId, follow))
      try {
        await setHerdFollow(heard.matrix, roomId, follow)
      } catch (error) {
        setPending((old) => {
          const next = new Map(old)
          next.delete(roomId)
          return next
        })
        throw error
      }
    },
    [heard],
  )
  return { followed, setFollow }
}

/**
 * The /herds feed: public communities from the server merged with joined communities read on this device
 * (where encrypted communities are decrypted), ranked by the chosen filter. Refreshes every minute and
 * whenever a joined community changes.
 */
export function useHerdFeed(
  heard: HeardClient | null,
  filter: HerdFeedFilter,
  seed: string,
  followed: ReadonlySet<string>,
): { posts: HeardPost[]; loading: boolean; error: string } {
  const [remote, setRemote] = useState<HerdFeedItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Bumped on every refresh, so time decay and live counts move on together.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!heard) return
    let active = true
    const load = () =>
      loadPublicHerdFeed(heard)
        .then(({ items }) => {
          if (!active) return
          setRemote(items)
          setError('')
        })
        .catch(() => {
          if (active)
            setError('Could not load posts from public communities. Your communities still show.')
        })
        .finally(() => {
          if (active) setLoading(false)
        })
    void load()
    const update = () => setNow(Date.now())
    const stop = watchFeed(heard.matrix, update)
    const timer = window.setInterval(() => {
      update()
      void load()
    }, 60_000)
    return () => {
      active = false
      stop()
      window.clearInterval(timer)
    }
  }, [heard])
  const posts = useMemo(() => {
    if (!heard) return []
    const ignored = new Set(heard.matrix.getIgnoredUsers())
    const items = mergeHerdFeedItems(
      heard.matrix,
      joinedHerdFeedItems(heard.matrix, now),
      remote,
    ).filter((item) => !ignored.has(item.post.author))
    return rankHerdFeed(items, filter, { now, seed, followed, viewer: heard.userId })
  }, [heard, remote, filter, seed, followed, now])
  return { posts, loading, error }
}
