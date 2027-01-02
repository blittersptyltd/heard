import 'server-only'
import { serviceId } from '@/lib/automation'
import { linkPreviewSchema } from '@heard/core/links'
import {
  postOrigin,
  postQuote,
  postWarnings,
  warningFields,
  revisionDisclosure,
  type PostWarnings,
  type PostQuote,
} from '@/lib/post-metadata'
import { z } from 'zod'
import { serverEnv } from './env'
import { matrixServerHeaders } from './matrix-fetch'
import { publicMatrixRequest, publicMatrixRuntime } from './public-matrix-transport'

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
  images: {
    url: string
    preview?: string
    thumbnailUrl?: string
    w?: number
    h?: number
    mimetype: string
    description?: string
  }[]
  mentions: string[]
}

export interface PublicProfile {
  accountType?: import('@/lib/account-type').DeclaredAccountType
  userId: string
  displayName: string
  avatarUrl: string | null
  avatarPreview?: string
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
const ASSISTANT = z.object({ agentUserId: serviceId })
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
        thumbnail: z
          .object({ url: z.string().startsWith('mxc://'), file: z.never().optional() })
          .optional()
          .catch(undefined),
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

// Shared with delegated edits so updating a carousel preserves the displayed revision,
// including metadata omitted from the public view.
export function latestPostRevision(original: PublicEvent, owned: PublicEvent[]) {
  let content = original.content
  let parsed = CONTENT.safeParse(original.content)
  if (!parsed.success) return null
  let editedAt: number | undefined
  const revisions = [parsed.data]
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
    revisions.push(next.data)
    if (
      editedAt === undefined ||
      edit.origin_server_ts > editedAt ||
      (edit.origin_server_ts === editedAt && edit.event_id > latestId)
    ) {
      content = edit.content['m.new_content'] as Record<string, unknown>
      parsed = next
      editedAt = edit.origin_server_ts
      latestId = edit.event_id
    }
  }
  if (!parsed.success) return null
  // Older assistant publications only recorded the agent in the original
  // event. Retain the signal on public shares without exposing its identity.
  if (original.content.via && ASSISTANT.safeParse(original.content.via).success) {
    revisions[0].disclosure = { ...revisions[0].disclosure, assistant: true }
  }
  const disclosure = revisionDisclosure(parsed.data, revisions)
  if (disclosure) {
    parsed.data.disclosure = disclosure
    content = { ...content, disclosure }
  }
  return { parsed, editedAt, content, id: latestId || original.event_id }
}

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
      const revision = latestPostRevision(original, owned)
      if (!revision) return []
      const { parsed, editedAt } = revision
      const origin = profilePost ? postOrigin(original.content['au.heard.origin']) : undefined
      return [
        {
          ...(origin && { originalId: origin.id }),
          eventId: original.event_id,
          ts: origin?.ts ?? original.origin_server_ts,
          body: parsed.data.body,
          ...postWarnings({
            ...parsed.data,
            disclosure: parsed.data.disclosure,
          }),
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
            ...(image.thumbnail &&
              image.info?.mimetype !== 'image/gif' && { thumbnailUrl: image.thumbnail.url }),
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

async function loginServiceAccount() {
  const start = performance.now()
  const env = serverEnv()
  const res = await publicMatrixRequest(
    '/_matrix/client/v3/login',
    matrixServerHeaders({ 'Content-Type': 'application/json' }),
    JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: env.HOMESERVER_SERVICE_USER },
      password: env.HOMESERVER_SERVICE_PASSWORD,
      initial_device_display_name: 'heard service',
    }),
  )
  if (!res.ok) throw new Error(`service login failed (${res.status})`)
  const data = z.object({ access_token: z.string().min(1) }).parse(await res.json())
  const loginMs = Math.round(performance.now() - start)
  if (loginMs >= 250) console.info('Public Matrix session setup', { loginMs })
  return data.access_token
}

function serviceSession() {
  const state = publicMatrixRuntime()
  state.session ??= loginServiceAccount().catch((error) => {
    state.session = undefined
    throw error
  })
  return state.session
}

// Overlap only connection setup with an actor lookup. A failed
// speculative login is cleared by serviceSession and the read retries it.
export function preparePublicSession() {
  if (!publicMatrixRuntime().session) void serviceSession().catch(() => {})
}

// Only the trusted gateway can route a read-only check to the private worker.
// Use the ordinary Matrix session, just like the local visibility path.
export async function requestPilotCheck(body: string, needsRoom: boolean, userAuth?: string) {
  const env = serverEnv()
  if (!env.AUTH_GATEWAY_KEY || new URL(env.HOMESERVER_URL).origin !== 'https://matrix.heardme.app')
    return
  const headers = matrixServerHeaders({ 'Content-Type': 'application/json' })
  if (userAuth && !needsRoom) headers.set('authorization', userAuth)
  if (needsRoom) headers.set('authorization', 'Bearer ' + (await serviceSession()))
  return publicMatrixRequest('/_heard/federation/check', headers, body)
}

/** Reuse the ordinary account's session and renew once on a rejected token. */
async function withServiceSession(read: (auth: string) => Promise<Response>) {
  for (let attempt = 0; ; attempt++) {
    const current = serviceSession()
    const response = await read('Bearer ' + (await current))
    if (response.status !== 401) return response
    const state = publicMatrixRuntime()
    if (state.session === current) state.session = undefined
    if (attempt === 1) return response
    await response.body?.cancel()
  }
}

/** Only used for candidate IDs. Public visibility must be checked separately. */
export async function localDirectory(term: string) {
  const response = await withServiceSession((auth) =>
    publicMatrixRequest(
      '/_matrix/client/v3/user_directory/search',
      new Headers({
        'Content-Type': 'application/json',
        Authorization: auth,
      }),
      JSON.stringify({ search_term: term, limit: 12 }),
    ),
  )
  if (!response.ok) throw Error('Directory unavailable')
  return z
    .object({
      results: z.array(z.object({ user_id: z.string(), display_name: z.string().nullish() })),
    })
    .parse(await response.json()).results
}

export async function matrixGet(path: string, range?: string): Promise<Response> {
  const url = serverEnv().HOMESERVER_URL + path
  return withServiceSession((auth) => {
    const headers = { Authorization: auth, ...(range ? { Range: range } : {}) }
    const visibilityRead =
      !range &&
      (/^\/_matrix\/client\/v3\/directory\/room\/[^/?#]+$/.test(path) ||
        /^\/_matrix\/client\/v(?:1|3)\/rooms\/[^/]+\/(?:state$|messages\?dir=b&limit=50&filter=|event\/|context\/|relations\/[^/]+\/m\.replace\/)/.test(
          path,
        ))
    return visibilityRead
      ? publicMatrixRequest(path, new Headers(headers))
      : fetch(url, { headers, redirect: 'error', cache: 'no-store' })
  })
}

/** Public attribution shared by quoting and reposting an original. */
export async function publicAuthorIdentity(userId: string, read = matrixGet) {
  const identity = await read('/_matrix/client/v3/profile/' + encodeURIComponent(userId))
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

// Some original profile rooms used the full Matrix ID as the room title.
// Call only after the profile has passed its public visibility checks.
export async function publicDisplayName(
  userId: string,
  title: unknown,
  lookup = publicAuthorIdentity,
) {
  const username = userId.slice(1, userId.indexOf(':'))
  const room = typeof title === 'string' ? title.trim() : ''
  if (room && room !== userId && room !== username) return room
  const { displayName } = await lookup(userId)
  return displayName && displayName !== userId ? displayName : username
}

/** A user's Matrix profile avatar (mxc URL), or null when unset or unreadable. */
export async function loadProfileAvatar(
  userId: string,
  read?: typeof matrixGet,
): Promise<string | null> {
  const path = `/_matrix/client/v3/profile/${encodeURIComponent(userId)}`
  const response = read ? await read(path) : await matrixGet(path + '/avatar_url')
  if (!response.ok) return null
  const url = ((await response.json().catch(() => ({}))) as { avatar_url?: unknown }).avatar_url
  return typeof url === 'string' && url.startsWith('mxc://') ? url : null
}

export function profileMessages(roomId: string, userId: string, read = matrixGet) {
  return read(
    `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50&filter=${encodeURIComponent(JSON.stringify({ types: ['au.heard.post'], senders: [userId] }))}`,
  )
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
    profileMessages(roomId, userId),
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
  const displayName = await publicDisplayName(userId, name.ok ? (await name.json()).name : null)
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
export async function fetchPublicMedia(
  mxc: string,
  range?: string,
  mobile = false,
): Promise<Response> {
  const match = /^mxc:\/\/([^/]+)\/(.+)$/.exec(mxc)
  if (!match) return new Response('bad mxc', { status: 400 })
  const id = encodeURIComponent(match[1]!) + '/' + encodeURIComponent(match[2]!)
  if (mobile && !range) {
    // Legacy photos may have no uploaded preview. Use a fixed scale (never crop)
    // and fall back to the original on servers without thumbnail support.
    const preview = await matrixGet(
      `/_matrix/client/v1/media/thumbnail/${id}?width=800&height=800&method=scale`,
    ).catch(() => null)
    if (preview?.ok && preview.headers.get('content-type')?.startsWith('image/')) return preview
    await preview?.body?.cancel()
  }
  return matrixGet(`/_matrix/client/v1/media/download/${id}`, range)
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
