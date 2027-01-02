import 'server-only'
import { postWarnings, type PostWarnings } from '@/lib/post-metadata'
import { isDeepStrictEqual } from 'node:util'
import { randomBytes } from 'node:crypto'
import type { AgentRow } from './agents'
import { isPrivateConnectorAccount } from '../agent-role'
import { checkOwnerHerd } from './owner-herds'

/** Same bar as POST_POWER_LEVEL in @heard/core. Before room v12 the owner is normally 100. */
const POST_POWER = 50
const MAX_IMAGES = 6
const MAX_IMAGE_BYTES = 24 * 1024 * 1024
const PROFILE_ACCOUNT = 'au.heard.profile_room'
const PUBLIC_ACCOUNT = 'au.heard.public_profile_room'
const GROUP_TYPE = 'au.heard.group'
const POST_TYPE = 'au.heard.post'
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])

export interface PublishDeps {
  checkPublication?: typeof import('./automation').checkPublication
  homeserverUrl: string
  fetch: typeof fetch
  get(matrixUserId: string): Promise<AgentRow | null>
  hermesArtwork?: typeof import('./hermes-image-grants').hermesArtwork
  rulesAccepted?(roomId: string, ownerId: string): Promise<boolean>
  decrypt(stored: string): string
}

export interface PublishImageInput {
  base64?: string
  mxc?: string
  url?: string
  mimetype?: string
  width?: number
  height?: number
  size?: number
}

export interface PublishInput extends PostWarnings {
  verify?: boolean
  agentToken: string
  herdId?: string
  text: string
  images?: PublishImageInput[]
  audience?: 'connections' | 'everyone'
  /** Defaults to true. Retains internal assistant metadata, not a visible label. */
  viaAgent?: boolean
}

interface Attachment {
  url: string
  info: { mimetype: string; size: number; w?: number; h?: number }
}

export type PublishOutcome =
  | {
      status: 200
      result: {
        eventId: string
        profileCheck?: 'verified' | 'mismatch' | 'unverified'
        imageUrls?: string[]
        roomId: string
        author: string
        via?: { agentUserId: string; displayName?: string }
      }
    }
  | { status: 401; error: 'unauthorised' }
  | { status: 400; error: 'invalid_input' }
  | {
      status: 403
      error:
        | 'not_agent'
        | 'revoked'
        | 'grant_off'
        | 'server_policy'
        | 'publish_unavailable'
        | 'cannot_post'
        | 'herd_unavailable'
        | 'encrypted_herd'
        | 'herd_rules'
        | 'rules_not_accepted'
    }
  | { status: 404; error: 'no_profile_room' }
  | { status: 502; error: 'homeserver_error' }

/**
 * Publishes au.heard.post as the owner, using the encrypted publish token.
 * The Matrix sender is the owner. via records the assistant internally when requested.
 *
 * Connections rooms are encrypted for ordinary posts. This path sends a plain
 * au.heard.post with the owner's token, because the publish device is not an
 * Olm client. The homeserver can read these posts.
 */
export async function publishAsOwner(
  deps: PublishDeps,
  input: PublishInput,
): Promise<PublishOutcome> {
  const audience = input.audience ?? 'connections'
  if (audience !== 'connections' && audience !== 'everyone')
    return { status: 400, error: 'invalid_input' }
  const text = input.text.trim()
  const images = input.images ?? []
  if (text.length > 25_000 || images.length > MAX_IMAGES)
    return { status: 400, error: 'invalid_input' }
  if (!text && images.length === 0) return { status: 400, error: 'invalid_input' }

  const agentUserId = await whoami(deps, input.agentToken)
  if (!agentUserId) return { status: 401, error: 'unauthorised' }
  const managed = await deps.get(agentUserId)
  const row =
    managed ??
    ((input.herdId && agentUserId.startsWith('@ai.')) || isPrivateConnectorAccount(agentUserId)
      ? await deps.hermesArtwork?.(agentUserId)
      : null)
  if (!row) return { status: 403, error: 'not_agent' }
  if ('revoked_at' in row && row.revoked_at) return { status: 403, error: 'revoked' }
  if (
    !(input.herdId
      ? row.can_post_in_any_herd || (row.owner_herd_ids ?? []).includes(input.herdId)
      : row.can_post_as_owner) ||
    !row.owner_publish_token_ciphertext
  )
    return { status: 403, error: 'grant_off' }

  let ownerToken: string
  try {
    ownerToken = deps.decrypt(row.owner_publish_token_ciphertext)
  } catch {
    return { status: 403, error: 'publish_unavailable' }
  }
  const ownerUserId = await whoami(deps, ownerToken)
  if (ownerUserId !== row.owner_user_id) return { status: 403, error: 'publish_unavailable' }

  if (input.herdId) {
    const herd = await checkOwnerHerd(
      deps,
      ownerToken,
      ownerUserId,
      input.herdId,
      {
        body: text,
        images,
      },
      managed ? 'delegate' : 'creator',
    )
    if (herd.reason) return { status: 403, error: herd.reason }
  }
  const roomId = input.herdId ?? (await resolveProfileRoom(deps, ownerToken, ownerUserId, audience))
  if (!roomId) return { status: 404, error: 'no_profile_room' }

  if (
    await deps.checkPublication?.({
      actor: agentUserId,
      service: true,
      post: true,
      origin: input.disclosure,
    })
  )
    return { status: 403, error: 'server_policy' }
  const prepared = prepareImages(images, ownerUserId)
  if (!prepared.ok) return { status: 400, error: 'invalid_input' }
  const uploaded = await uploadPostImages(deps, ownerToken, prepared.images)
  if (!uploaded) return { status: 502, error: 'homeserver_error' }

  const via =
    managed && !input.herdId && input.viaAgent === false
      ? undefined
      : {
          agentUserId: row.matrix_user_id,
          ...('display_name' in row && cleanName(row.display_name)
            ? { displayName: cleanName(row.display_name) }
            : {}),
        }
  const content: Record<string, unknown> = {
    ...postWarnings(input),
    disclosure: { ...input.disclosure, assistant: true, automated: true },
    body: text,
    version: 1,
    ...(uploaded.length ? { images: uploaded } : {}),
    ...(via ? { via } : {}),
  }
  if ('personaRevision' in row) {
    const fresh = await deps.hermesArtwork?.(agentUserId)
    if (
      !row.personaRevision ||
      fresh?.personaRevision !== row.personaRevision ||
      fresh.owner_user_id !== ownerUserId ||
      fresh.matrix_user_id !== agentUserId ||
      !(input.herdId ? fresh.permissions.publish?.includes(roomId) : fresh.can_post_as_owner)
    )
      return { status: 403, error: 'grant_off' }
  }
  if (
    await deps.checkPublication?.({
      actor: agentUserId,
      service: true,
      post: true,
      origin: input.disclosure,
    })
  )
    return { status: 403, error: 'server_policy' }
  const sent = await sendPost(deps, ownerToken, roomId, content)
  if (sent === 'forbidden') return { status: 403, error: 'cannot_post' }
  if (!sent) return { status: 502, error: 'homeserver_error' }
  return {
    status: 200,
    result: {
      eventId: sent,
      ...(input.verify && input.herdId && uploaded.length
        ? { imageUrls: uploaded.map((image) => image.url) }
        : {}),
      ...((input.verify || 'personaRevision' in row) && !input.herdId
        ? {
            profileCheck: await verifyProfileWrite(
              deps,
              ownerToken,
              ownerUserId,
              roomId,
              sent,
              content,
            ),
          }
        : {}),
      roomId,
      author: ownerUserId,
      ...(via ? { via } : {}),
    },
  }
}

// Check only the event just sent. No owner token, profile contents or general
// profile-read capability is returned to the assistant.
async function verifyProfileWrite(
  deps: PublishDeps,
  token: string,
  owner: string,
  roomId: string,
  eventId: string,
  content: Record<string, unknown>,
): Promise<'verified' | 'mismatch' | 'unverified'> {
  try {
    const path =
      '/_matrix/client/v3/rooms/' +
      encodeURIComponent(roomId) +
      '/event/' +
      encodeURIComponent(eventId)
    const res = await matrix(deps, token, path, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    if (!res?.ok) return 'unverified'
    const event = await res.json()
    if (
      event?.event_id !== eventId ||
      event.room_id !== roomId ||
      event.sender !== owner ||
      event.type !== POST_TYPE ||
      event.state_key !== undefined ||
      event.unsigned?.redacted_because ||
      event.unsigned?.['m.relations']?.['m.replace'] ||
      typeof event.content?.body !== 'string' ||
      event.content['m.relates_to']
    )
      return 'unverified'
    return isDeepStrictEqual(event.content, content) ? 'verified' : 'mismatch'
  } catch {
    // A successful send must retain its receipt even if the read fails.
    return 'unverified'
  }
}

function cleanName(name: string): string {
  let out = ''
  for (const char of name) {
    if (char.charCodeAt(0) >= 32) out += char
  }
  return out.trim().slice(0, 64)
}

export async function whoami(deps: PublishDeps, token: string): Promise<string | null> {
  const res = await matrix(deps, token, '/_matrix/client/v3/account/whoami')
  if (!res?.ok) return null
  const json = (await res.json().catch(() => null)) as { user_id?: string } | null
  return typeof json?.user_id === 'string' ? json.user_id : null
}

export async function resolveProfileRoom(
  deps: PublishDeps,
  token: string,
  ownerUserId: string,
  audience: 'connections' | 'everyone',
): Promise<string | null> {
  const accountType = audience === 'everyone' ? PUBLIC_ACCOUNT : PROFILE_ACCOUNT
  const fromAccount = await accountRoom(deps, token, ownerUserId, accountType)
  if (fromAccount && (await roomMatches(deps, token, fromAccount, ownerUserId, audience)))
    return fromAccount

  const fromAlias = await aliasRoom(deps, token, profileAlias(ownerUserId, audience))
  if (fromAlias && (await roomMatches(deps, token, fromAlias, ownerUserId, audience)))
    return fromAlias

  const joined = await joinedRooms(deps, token)
  for (const roomId of joined.slice(0, 80)) {
    if (roomId === fromAccount || roomId === fromAlias) continue
    if (await roomMatches(deps, token, roomId, ownerUserId, audience)) return roomId
  }
  return null
}

function profileAlias(userId: string, audience: 'connections' | 'everyone'): string {
  const local = userId.replace(/^@/, '').split(':')[0] ?? ''
  const server = userId.includes(':') ? userId.slice(userId.indexOf(':') + 1) : ''
  const prefix = audience === 'everyone' ? 'p' : 'u'
  return `#${prefix}.${local}:${server}`
}

async function accountRoom(
  deps: PublishDeps,
  token: string,
  userId: string,
  type: string,
): Promise<string | null> {
  const res = await matrix(
    deps,
    token,
    `/_matrix/client/v3/user/${encodeURIComponent(userId)}/account_data/${type}`,
  )
  if (!res?.ok) return null
  const json = (await res.json().catch(() => null)) as { room_id?: string } | null
  return typeof json?.room_id === 'string' ? json.room_id : null
}

async function aliasRoom(deps: PublishDeps, token: string, alias: string): Promise<string | null> {
  const res = await matrix(
    deps,
    token,
    `/_matrix/client/v3/directory/room/${encodeURIComponent(alias)}`,
  )
  if (!res?.ok) return null
  const json = (await res.json().catch(() => null)) as { room_id?: string } | null
  return typeof json?.room_id === 'string' ? json.room_id : null
}

export async function joinedRooms(deps: PublishDeps, token: string): Promise<string[]> {
  const res = await matrix(deps, token, '/_matrix/client/v3/joined_rooms')
  if (!res?.ok) return []
  const json = (await res.json().catch(() => null)) as { joined_rooms?: unknown } | null
  return Array.isArray(json?.joined_rooms)
    ? json.joined_rooms.filter((id): id is string => typeof id === 'string')
    : []
}

async function roomMatches(
  deps: PublishDeps,
  token: string,
  roomId: string,
  ownerUserId: string,
  audience: 'connections' | 'everyone',
): Promise<boolean> {
  const state = `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`
  const [groupRes, createRes] = await Promise.all([
    matrix(deps, token, `${state}/${encodeURIComponent(GROUP_TYPE)}/`),
    matrix(deps, token, `${state}/m.room.create/?format=event`),
  ])
  if (!groupRes?.ok || !createRes?.ok) return false
  const group = (await groupRes.json().catch(() => null)) as {
    kind?: string
    audience?: string
  } | null
  if (group?.kind !== 'profile' || (group.audience ?? 'connections') !== audience) return false
  // Match core's profileOwner. Having posting power in another user's room
  // does not make it our profile. Older servers may only return create content.
  const create = await createRes.json().catch(() => null)
  if (create?.type === 'm.room.create' && create.state_key === '') {
    if (create.sender !== ownerUserId) return false
    // v12 creators have implicit power and are omitted from power_levels.users.
    if (create.content?.room_version === '12') return true
  } else if (create?.creator !== ownerUserId) return false
  const powerRes = await matrix(deps, token, `${state}/m.room.power_levels/`)
  if (!powerRes?.ok) return false
  const power = (await powerRes.json().catch(() => null)) as {
    users?: Record<string, number>
    users_default?: number
  } | null
  const level = power?.users?.[ownerUserId] ?? power?.users_default ?? 0
  return level >= POST_POWER
}

type Prepared =
  | { kind: 'mxc'; attachment: Attachment }
  | { kind: 'bytes'; bytes: Buffer; mimetype: string; width?: number; height?: number }

export async function uploadPostImages(deps: PublishDeps, ownerToken: string, images: Prepared[]) {
  const uploaded: Attachment[] = []
  for (const image of images) {
    if (image.kind === 'mxc') {
      uploaded.push(image.attachment)
      continue
    }
    const url = await uploadMedia(deps, ownerToken, image.bytes, image.mimetype)
    if (!url) return null
    uploaded.push({
      url,
      info: {
        mimetype: image.mimetype,
        size: image.bytes.length,
        ...(image.width ? { w: image.width } : {}),
        ...(image.height ? { h: image.height } : {}),
      },
    })
  }

  return uploaded
}

export function prepareImages(
  images: PublishImageInput[],
  ownerUserId: string,
): { ok: true; images: Prepared[] } | { ok: false } {
  const prepared: Prepared[] = []
  for (const image of images) {
    const remote =
      image.mxc?.trim() || (image.url?.trim().startsWith('mxc://') ? image.url.trim() : '')
    const hasBase64 = Boolean(image.base64?.trim())
    if (remote && hasBase64) return { ok: false }
    if (!remote && image.url?.trim() && !image.url.trim().startsWith('mxc://')) return { ok: false }
    if (remote) {
      const mxc = ownerMxc(remote, ownerUserId)
      if (!mxc) return { ok: false }
      const mimetype = imageMime(image.mimetype) ?? 'image/jpeg'
      if (image.mimetype && !imageMime(image.mimetype)) return { ok: false }
      prepared.push({
        kind: 'mxc',
        attachment: {
          url: mxc,
          info: {
            mimetype,
            size: positiveInt(image.size) ?? 0,
            ...(positiveInt(image.width) ? { w: positiveInt(image.width) } : {}),
            ...(positiveInt(image.height) ? { h: positiveInt(image.height) } : {}),
          },
        },
      })
      continue
    }
    if (!hasBase64) return { ok: false }
    const decoded = decodeBase64(image.base64 ?? '')
    if (!decoded || decoded.bytes.length === 0 || decoded.bytes.length > MAX_IMAGE_BYTES)
      return { ok: false }
    const sniffed = sniffMime(decoded.bytes)
    const hinted = imageMime(image.mimetype) ?? imageMime(decoded.mimetype)
    const mimetype = sniffed ?? hinted
    if (!mimetype) return { ok: false }
    const measured = mimetype === 'image/png' ? pngSize(decoded.bytes) : null
    const width = positiveInt(image.width) ?? measured?.w
    const height = positiveInt(image.height) ?? measured?.h
    prepared.push({
      kind: 'bytes',
      bytes: decoded.bytes,
      mimetype,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    })
  }
  return { ok: true, images: prepared }
}

function ownerMxc(value: string, ownerUserId: string): string | null {
  const match = /^mxc:\/\/([A-Za-z0-9.:-]+)\/([A-Za-z0-9_-]+)$/.exec(value.trim())
  if (!match?.[1] || !match[2]) return null
  const server = ownerUserId.includes(':') ? ownerUserId.slice(ownerUserId.indexOf(':') + 1) : ''
  if (!server || match[1] !== server) return null
  return `mxc://${match[1]}/${match[2]}`
}

function imageMime(value: string | undefined): string | null {
  if (!value) return null
  const mime = value.toLowerCase().split(';')[0]?.trim() ?? ''
  return IMAGE_MIMES.has(mime) ? mime : null
}

function positiveInt(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function decodeBase64(input: string): { bytes: Buffer; mimetype?: string } | null {
  const trimmed = input.trim()
  if (trimmed.length > 34_000_000) return null
  const dataUrl = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(trimmed)
  const b64 = (dataUrl?.[2] ?? trimmed).replace(/\s/g, '')
  if (!b64 || !/^[A-Za-z0-9+/]+=*$/.test(b64)) return null
  const bytes = Buffer.from(b64, 'base64')
  const hinted = dataUrl?.[1]?.toLowerCase()
  return { bytes, ...(hinted ? { mimetype: hinted } : {}) }
}

function sniffMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg'
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46)
    return 'image/gif'
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp'
  return null
}

function pngSize(bytes: Uint8Array): { w: number; h: number } | null {
  if (bytes.length < 24) return null
  const w =
    (bytes[16] ?? 0) * 0x1000000 +
    ((bytes[17] ?? 0) << 16) +
    ((bytes[18] ?? 0) << 8) +
    (bytes[19] ?? 0)
  const h =
    (bytes[20] ?? 0) * 0x1000000 +
    ((bytes[21] ?? 0) << 16) +
    ((bytes[22] ?? 0) << 8) +
    (bytes[23] ?? 0)
  return w > 0 && h > 0 ? { w, h } : null
}

export async function uploadMedia(
  deps: PublishDeps,
  token: string,
  bytes: Buffer,
  mimetype: string,
): Promise<string | null> {
  for (const path of ['/_matrix/media/v3/upload', '/_matrix/client/v1/media/upload']) {
    const res = await matrix(deps, token, path, {
      method: 'POST',
      headers: { 'content-type': mimetype },
      body: new Uint8Array(bytes),
    })
    if (!res?.ok) continue
    const json = (await res.json().catch(() => null)) as { content_uri?: string } | null
    if (typeof json?.content_uri === 'string' && json.content_uri.startsWith('mxc://'))
      return json.content_uri
  }
  return null
}

async function sendPost(
  deps: PublishDeps,
  token: string,
  roomId: string,
  content: Record<string, unknown>,
): Promise<string | 'forbidden' | null> {
  const txn = `h${randomBytes(12).toString('hex')}`
  const res = await matrix(
    deps,
    token,
    `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/${POST_TYPE}/${txn}`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(content),
    },
  )
  if (!res) return null
  if (res.status === 403) return 'forbidden'
  if (!res.ok) return null
  const json = (await res.json().catch(() => null)) as { event_id?: string } | null
  return typeof json?.event_id === 'string' ? json.event_id : null
}

export function matrix(
  deps: PublishDeps,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<Response | null> {
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${token}`)
  const base = deps.homeserverUrl.replace(/\/+$/, '')
  return deps
    .fetch(`${base}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(15_000),
    })
    .catch(() => null)
}
