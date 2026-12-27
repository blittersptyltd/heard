import { warningFields, postWarnings, postQuote } from '@heard/core/post-identity'
import { z } from 'zod'
import type { HeardClient, HeardPost } from '@heard/core'

const publicPost = z.object({
  eventId: z.string(),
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
})
const entry = z.object({
  taggedUserId: z.string(),
  authorUserId: z.string(),
  authorName: z.string(),
  authorAvatarUrl: z.string().nullable(),
  roomId: z.string(),
  eventId: z.string(),
  postTs: z.number(),
  post: publicPost,
})
export type PublicMentionEntry = z.infer<typeof entry>

function headers(heard: HeardClient): HeadersInit {
  return { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` }
}

// Connection setup only. The real POST still waits for a Matrix event ID.
let nextHint = 0
export async function preparePublicPost() {
  if (process.env.NEXT_PUBLIC_SERVER_NAME !== 'heardme.app' || Date.now() < nextHint) return
  nextHint = Date.now() + 30_000
  try {
    await fetch('/api/post-mentions', {
      method: 'HEAD',
      headers: { 'X-Heard-Prepare': 'post' },
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    })
  } catch {
    // A speculative connection must never block publishing.
  }
}

export async function syncPublicPostMentions(
  heard: HeardClient,
  roomId: string,
  eventId: string,
): Promise<Response> {
  const response = await fetch('/api/post-mentions', {
    method: 'POST',
    headers: {
      ...headers(heard),
      'X-Heard-User': heard.userId,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ roomId, eventId }),
  })
  if (!response.ok) throw new Error('Could not publish post tags.')
  return response
}

export async function loadPublicPostMentions(
  heard: HeardClient,
  userId: string,
): Promise<{ entries: PublicMentionEntry[]; posts: HeardPost[] }> {
  const response = await fetch(`/api/post-mentions?userId=${encodeURIComponent(userId)}`, {
    headers: headers(heard),
    cache: 'no-store',
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not load tagged posts.')
  const parsed = z.object({ entries: z.array(entry) }).parse(await response.json())
  return {
    entries: parsed.entries,
    posts: parsed.entries.map(({ authorUserId, authorName, authorAvatarUrl, roomId, post }) => ({
      roomId,
      eventId: post.eventId,
      author: authorUserId,
      authorName,
      authorAvatarUrl,
      ...postWarnings(post),
      body: post.body,
      quote: post.quote,
      allowQuotes: post.allowQuotes,
      ts: post.ts,
      wasEncrypted: false,
      mentions: post.mentions,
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
    })),
  }
}
