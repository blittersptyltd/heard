import 'server-only'
import { linkPreviewSchema } from '@heard/core/links'
import {
  postOrigin,
  postQuote,
  postWarnings,
  warningFields,
  type PostWarnings,
  type PostQuote,
} from '@heard/core/post-identity'
import { z } from 'zod'
import { serverEnv } from './env'
import { matrixServerFetch } from './matrix-fetch'

export interface PublicPost extends PostWarnings {
  originalId?: string
  quote?: PostQuote
  allowQuotes?: boolean
  eventId: string
  body: string
  ts: number
  linkPreview?: { url: string; title: string; description: string; imageMxc?: string }
  editedAt?: number
  videos?: { url: string; duration: number; mimetype?: string; thumbnailUrl?: string }[]
  images: { url: string; w?: number; h?: number; mimetype: string; description?: string }[]
  mentions: string[]
}

export interface PublicProfile {
  userId: string
  displayName: string
  avatarUrl: string | null
  roomId: string
  posts: PublicPost[]
  details?: PublicProfileDetails
}

export interface PublicEvent {
  event_id: string
  sender: string
  origin_server_ts: number
  type: string
  content: Record<string, unknown>
}
const PUBLIC_VIDEO = z.object({
  file: z.never().optional(),
  url: z.string().startsWith('mxc://'),
  info: z.object({
    mimetype: z.enum(['video/mp4', 'video/webm', 'video/quicktime']),
    size: z
      .number()
      .positive()
      .max(24 * 1024 * 1024),
    duration: z.number().positive().max(180_000),
  }),
  thumbnail: z
    .object({ url: z.string().startsWith('mxc://'), file: z.never().optional() })
    .optional(),
})
const PUBLIC_DETAILS = z.object({
  version: z.literal(1),
  bio: z.string().trim().max(500),
  intro: PUBLIC_VIDEO.nullable().default(null),
})
type PublicProfileDetails = z.infer<typeof PUBLIC_DETAILS>
const EMPTY_PROFILE_DETAILS: PublicProfileDetails = {
  version: 1,
  bio: '',
  intro: null,
}
const CONTENT = z.object({
  ...warningFields,
  preview: linkPreviewSchema
    .omit({ image: true })
    .extend({
      image: z
        .object({
          url: z.string().startsWith('mxc://'),
          file: z.never().optional(),
          info: z.object({
            mimetype: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']),
          }),
        })
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
  allowQuotes: z.boolean().optional().catch(false),
  videos: z.array(PUBLIC_VIDEO).max(1).optional(),
  body: z.string().max(25_000),
  images: z
    .array(
      z.object({
        url: z.string().startsWith('mxc://'),
        file: z.never().optional(),
        description: z.string().max(2000).optional().catch(undefined),
        info: z
          .object({
            w: z.number().optional(),
            h: z.number().optional(),
            mimetype: z.string().optional(),
          })
          .optional(),
      }),
    )
    .max(6)
    .optional(),
  'm.mentions': z
    .object({ user_ids: z.array(z.string().regex(/^@[^\s:]+:[^\s]+$/)).max(20) })
    .optional(),
})
const RELATION = z.object({ rel_type: z.literal('m.replace'), event_id: z.string() })

/** Resolve only same-author edits, keeping the original timestamp and id. */
export function resolvePublicPosts(
  events: PublicEvent[],
  owner: string,
  profilePost = true,
): PublicPost[] {
  const owned = events.filter((event) => event.type === 'au.heard.post' && event.sender === owner)
  return owned
    .filter((event) => {
      const relation = event.content['m.relates_to'] as { rel_type?: unknown } | undefined
      return relation?.rel_type !== 'm.replace'
    })
    .flatMap((original) => {
      let parsed = CONTENT.safeParse(original.content)
      if (!parsed.success) return []
      let editedAt: number | undefined
      let latestId = ''
      for (const edit of owned) {
        const relation = RELATION.safeParse(edit.content['m.relates_to'])
        if (
          !relation.success ||
          relation.data.event_id !== original.event_id ||
          edit.origin_server_ts < original.origin_server_ts
        )
          continue
        const next = CONTENT.safeParse(edit.content['m.new_content'])
        if (
          !next.success ||
          (!next.data.body.trim() && !next.data.images?.length && !next.data.videos?.length)
        )
          continue
        if (
          editedAt === undefined ||
          edit.origin_server_ts > editedAt ||
          (edit.origin_server_ts === editedAt && edit.event_id > latestId)
        ) {
          parsed = next
          editedAt = edit.origin_server_ts
          latestId = edit.event_id
        }
      }
      if (!parsed.success) return []
      const origin = profilePost ? postOrigin(original.content['au.heard.origin']) : undefined
      return [
        {
          ...(origin && { originalId: origin.id }),
          eventId: original.event_id,
          ts: origin?.ts ?? original.origin_server_ts,
          body: parsed.data.body,
          ...postWarnings(parsed.data),
          ...(parsed.data.preview && {
            linkPreview: {
              url: parsed.data.preview.url,
              title: parsed.data.preview.title,
              description: parsed.data.preview.description,
              ...(parsed.data.preview.image && { imageMxc: parsed.data.preview.image.url }),
            },
          }),
          quote: postQuote(original.content.quote),
          ...(parsed.data.allowQuotes !== undefined && { allowQuotes: parsed.data.allowQuotes }),
          ...(editedAt !== undefined ? { editedAt } : {}),
          ...(parsed.data.videos?.length
            ? {
                videos: parsed.data.videos.map((v) => ({
                  url: v.url,
                  duration: v.info.duration,
                  mimetype: v.info.mimetype,
                  thumbnailUrl: v.thumbnail?.url,
                })),
              }
            : {}),
          images: (parsed.data.images ?? []).map((image) => ({
            url: image.url,
            ...(image.description && { description: image.description }),
            w: image.info?.w,
            h: image.info?.h,
            mimetype: image.info?.mimetype ?? 'image/jpeg',
          })),
          mentions: parsed.data['m.mentions']?.user_ids ?? [],
        },
      ]
    })
    .sort((a, b) => b.ts - a.ts)
}

// Concurrent public reads share one login to the ordinary service account per instance.
let session: Promise<string> | undefined

async function loginServiceAccount() {
  const env = serverEnv()
  const res = await matrixServerFetch('/_matrix/client/v3/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: env.HOMESERVER_SERVICE_USER },
      password: env.HOMESERVER_SERVICE_PASSWORD,
      initial_device_display_name: 'heard service',
    }),
  })
  if (!res.ok) throw new Error(`service login failed (${res.status})`)
  const data = z.object({ access_token: z.string().min(1) }).parse(await res.json())
  return data.access_token
}

function serviceSession() {
  session ??= loginServiceAccount().catch((error) => {
    session = undefined
    throw error
  })
  return session
}

/** Read with the ordinary account's token and renew once if Matrix rejects it. */
export async function matrixGet(path: string, range?: string): Promise<Response> {
  const url = serverEnv().HOMESERVER_URL + path
  for (let attempt = 0; ; attempt++) {
    const current = serviceSession()
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${await current}`, ...(range ? { Range: range } : {}) },
      redirect: 'error',
      cache: 'no-store',
    })
    if (response.status !== 401) return response
    if (session === current) session = undefined
    if (attempt === 1) return response
    await response.body?.cancel()
  }
}

/** Public attribution shared by quoting and reposting an original. */
export async function publicAuthorIdentity(userId: string) {
  const identity = await matrixGet('/_matrix/client/v3/profile/' + encodeURIComponent(userId))
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null)
  return {
    displayName: typeof identity?.displayname === 'string' ? identity.displayname.trim() : '',
    avatarUrl:
      typeof identity?.avatar_url === 'string' && identity.avatar_url.startsWith('mxc://')
        ? '/api/public-media?mxc=' + encodeURIComponent(identity.avatar_url)
        : null,
  }
}

/** A user's Matrix profile avatar (mxc URL), or null when unset or unreadable. */
export async function loadProfileAvatar(userId: string): Promise<string | null> {
  const response = await matrixGet(
    `/_matrix/client/v3/profile/${encodeURIComponent(userId)}/avatar_url`,
  )
  if (!response.ok) return null
  const url = ((await response.json().catch(() => ({}))) as { avatar_url?: unknown }).avatar_url
  return typeof url === 'string' && url.startsWith('mxc://') ? url : null
}

/**
 * Reads a public profile the way any authenticated non-member may: alias, state and
 * the owner's posts. Returns null when the profile is not public (or does not exist).
 */
export async function loadPublicProfile(
  username: string,
  serverName: string,
): Promise<PublicProfile | null> {
  const userId = `@${username}:${serverName}`
  const alias = `#p.${username}:${serverName}`
  const resolved = await matrixGet(`/_matrix/client/v3/directory/room/${encodeURIComponent(alias)}`)
  if (!resolved.ok) return null
  const { room_id: roomId } = (await resolved.json()) as { room_id: string }

  const [rules, name, avatar, messages] = await Promise.all([
    matrixGet(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.join_rules/`),
    matrixGet(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.name/`),
    matrixGet(`/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.avatar/`),
    matrixGet(
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50&filter=${encodeURIComponent(JSON.stringify({ types: ['au.heard.post'], senders: [userId] }))}`,
    ),
  ])
  if (!rules.ok || !messages.ok) return null
  const joinRule = ((await rules.json()) as { join_rule?: string }).join_rule
  if (joinRule !== 'public') return null

  const chunk = (
    (await messages.json()) as {
      chunk: {
        event_id: string
        sender: string
        origin_server_ts: number
        type: string
        content: Record<string, unknown>
      }[]
    }
  ).chunk
  const posts = resolvePublicPosts(chunk, userId)
  const displayName = name.ok
    ? (((await name.json()) as { name?: string }).name ?? username)
    : username
  const avatarUrl = avatar.ok ? (((await avatar.json()) as { url?: string }).url ?? null) : null
  let details: PublicProfileDetails = EMPTY_PROFILE_DETAILS
  const pointer = await matrixGet(
    `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/au.heard.profile_details_pointer/`,
  )
  if (pointer.ok) {
    const id = z.object({ event_id: z.string().startsWith('$') }).safeParse(await pointer.json())
    if (id.success) {
      const response = await matrixGet(
        `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(id.data.event_id)}`,
      )
      if (response.ok) details = publicProfileDetails(await response.json(), userId)
    }
  }
  return { userId, displayName, avatarUrl, roomId, posts, details }
}

/** Streams a public (unencrypted) media item through the service account. */
export async function fetchPublicMedia(mxc: string, range?: string): Promise<Response> {
  const match = /^mxc:\/\/([^/]+)\/(.+)$/.exec(mxc)
  if (!match) return new Response('bad mxc', { status: 400 })
  return matrixGet(
    `/_matrix/client/v1/media/download/${encodeURIComponent(match[1]!)}/${encodeURIComponent(match[2]!)}`,
    range,
  )
}

/** Never expose encrypted descriptors through the logged-out profile proxy. */
export function publicProfileDetails(event: unknown, owner: string): PublicProfileDetails {
  const parsed = z
    .object({
      sender: z.literal(owner),
      type: z.literal('au.heard.profile_details'),
      content: PUBLIC_DETAILS,
    })
    .safeParse(event)
  if (!parsed.success) return EMPTY_PROFILE_DETAILS
  const details = parsed.data.content
  for (const media of [details.intro]) {
    if (media && (media.file || !media.url || media.thumbnail?.file)) return EMPTY_PROFILE_DETAILS
  }
  return details
}
