import 'server-only'
import { serverEnv } from './env'

export interface PublicPost {
  eventId: string
  body: string
  ts: number
  images: { url: string; w?: number; h?: number; mimetype: string }[]
}

export interface PublicProfile {
  userId: string
  displayName: string
  avatarUrl: string | null
  roomId: string
  posts: PublicPost[]
}

let token: { value: string; at: number } | null = null

/** Logs the service account in (cached for an hour). It is an ordinary member account. */
async function serviceToken(): Promise<string> {
  if (token && Date.now() - token.at < 60 * 60 * 1000) return token.value
  const env = serverEnv()
  const res = await fetch(`${env.HOMESERVER_URL}/_matrix/client/v3/login`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: env.HOMESERVER_SERVICE_USER },
      password: env.HOMESERVER_SERVICE_PASSWORD,
      initial_device_display_name: 'heard service',
    }),
  })
  if (!res.ok) throw new Error(`service login failed (${res.status})`)
  const json = (await res.json()) as { access_token: string }
  token = { value: json.access_token, at: Date.now() }
  return token.value
}

async function matrixGet(path: string): Promise<Response> {
  const env = serverEnv()
  return fetch(`${env.HOMESERVER_URL}${path}`, {
    headers: { Authorization: `Bearer ${await serviceToken()}` },
  })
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
  const posts: PublicPost[] = chunk
    .filter(
      (e) =>
        e.type === 'au.heard.post' && e.sender === userId && typeof e.content['body'] === 'string',
    )
    .map((e) => ({
      eventId: e.event_id,
      body: e.content['body'] as string,
      ts: e.origin_server_ts,
      images: (Array.isArray(e.content['images'])
        ? (e.content['images'] as {
            url?: string
            info?: { w?: number; h?: number; mimetype?: string }
          }[])
        : []
      )
        .filter((i) => typeof i.url === 'string')
        .map((i) => ({
          url: i.url as string,
          w: i.info?.w,
          h: i.info?.h,
          mimetype: i.info?.mimetype ?? 'image/jpeg',
        })),
    }))
  const displayName = name.ok
    ? (((await name.json()) as { name?: string }).name ?? username)
    : username
  const avatarUrl = avatar.ok ? (((await avatar.json()) as { url?: string }).url ?? null) : null
  return { userId, displayName, avatarUrl, roomId, posts }
}

/** Streams a public (unencrypted) media item through the service account. */
export async function fetchPublicMedia(mxc: string): Promise<Response> {
  const match = /^mxc:\/\/([^/]+)\/(.+)$/.exec(mxc)
  if (!match) return new Response('bad mxc', { status: 400 })
  return matrixGet(
    `/_matrix/client/v1/media/download/${encodeURIComponent(match[1]!)}/${encodeURIComponent(match[2]!)}`,
  )
}
