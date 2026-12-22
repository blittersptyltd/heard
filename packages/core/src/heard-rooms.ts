import { EventType, type MatrixClient, type Room } from 'matrix-js-sdk'
import {
  HEARD_GROUP_EVENT_TYPE,
  HEARD_POST_EVENT_TYPE,
  MEGOLM_ALGORITHM,
  type HeardGroupKind,
} from './constants.js'
import { profileAliasFor, profileAliasLocalpart } from './connections.js'

/** Content of the `au.heard.group` state event every heard room carries. */
export interface HeardGroupState {
  kind: HeardGroupKind
  version: 1
  /** Whether agent accounts may be invited. Groups can switch this off. */
  allowAgents: boolean
  /** Profile rooms only: who can read. Absent means connections. */
  audience?: 'connections' | 'everyone'
}

/** Account-data key pointing at the user's own profile room, for O(1) lookup. */
export const PROFILE_ROOM_ACCOUNT_DATA = 'au.heard.profile_room'

/** Power level that gates `au.heard.post`. The owner is 100, everyone else 0. */
export const POST_POWER_LEVEL = 50

export function heardGroupState(room: Room): HeardGroupState | null {
  const event = room.currentState.getStateEvents(HEARD_GROUP_EVENT_TYPE, '')
  const content = event?.getContent<Partial<HeardGroupState>>()
  if (!content || !content.kind) return null
  return {
    kind: content.kind,
    version: 1,
    allowAgents: content.allowAgents !== false,
    ...(content.audience === 'everyone' ? { audience: 'everyone' as const } : {}),
  }
}

/** The connections-only profile room of `userId` (the public one is separate). */
export function isProfileRoomOf(room: Room, userId: string): boolean {
  const state = heardGroupState(room)
  if (state?.kind !== 'profile' || state.audience === 'everyone') return false
  const creator = room.currentState.getStateEvents(EventType.RoomCreate, '')?.getSender()
  return creator === userId
}

/** The user's own profile room, or null if it has not been created yet. */
export function getProfileRoom(client: MatrixClient): Room | null {
  const userId = client.getUserId()
  if (!userId) return null
  const pointer = client
    .getAccountData(PROFILE_ROOM_ACCOUNT_DATA)
    ?.getContent<{ room_id?: string }>().room_id
  if (pointer) {
    const room = client.getRoom(pointer)
    if (room && isProfileRoomOf(room, userId)) return room
  }
  return client.getRooms().find((room) => isProfileRoomOf(room, userId)) ?? null
}

/**
 * Resolves once the client's store knows the room AND has its create and heard
 * state. ClientEvent.Room fires before state is populated, so this polls.
 */
export async function waitForRoom(
  client: MatrixClient,
  roomId: string,
  timeoutMs = 15_000,
): Promise<Room> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const room = client.getRoom(roomId)
    if (room && room.currentState.getStateEvents(EventType.RoomCreate, '') && heardGroupState(room))
      return room
    if (Date.now() > deadline)
      throw new Error(`heard: room ${roomId} did not arrive in ${timeoutMs}ms`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

const inFlight = new WeakMap<MatrixClient, Promise<string>>()

/**
 * Creates the profile room once. Connections-only by default (invite join rule,
 * encrypted); T13 adds the public switch. Only the owner can send posts; anyone
 * in the room can comment (m.room.message) and react. Safe to call concurrently.
 */
export function ensureProfileRoom(client: MatrixClient, displayName?: string): Promise<string> {
  const existing = getProfileRoom(client)
  if (existing) return Promise.resolve(existing.roomId)
  const pending = inFlight.get(client)
  if (pending) return pending
  const created = createProfileRoom(client, displayName).finally(() => inFlight.delete(client))
  inFlight.set(client, created)
  return created
}

async function createProfileRoom(client: MatrixClient, displayName?: string): Promise<string> {
  const userId = client.getUserId()
  if (!userId) throw new Error('heard: no user id')

  // The alias is the server-side truth. If it already points at a room (for example
  // the local store has not finished loading after a reload), adopt that room.
  const alias = profileAliasFor(userId)
  const existing = await client.getRoomIdForAlias(alias).catch(() => null)
  if (existing) {
    const room = await waitForRoom(client, existing.room_id).catch(() => null)
    if (room && isProfileRoomOf(room, userId)) {
      await client.setAccountData(PROFILE_ROOM_ACCOUNT_DATA, { room_id: existing.room_id })
      return existing.room_id
    }
    // Stale alias from an abandoned room: free it so creation can claim it.
    await client.deleteAlias(alias).catch(() => undefined)
  }

  const state: HeardGroupState = { kind: 'profile', version: 1, allowAgents: true }
  const { room_id } = await client.createRoom({
    name: displayName ?? userId,
    visibility: 'private' as never,
    preset: 'private_chat' as never,
    // Share links resolve this alias; strangers may knock and the owner decides.
    room_alias_name: profileAliasLocalpart(userId),
    initial_state: [
      { type: EventType.RoomEncryption, state_key: '', content: { algorithm: MEGOLM_ALGORITHM } },
      { type: HEARD_GROUP_EVENT_TYPE, state_key: '', content: state },
      { type: EventType.RoomJoinRules, state_key: '', content: { join_rule: 'knock' } },
      {
        type: EventType.RoomHistoryVisibility,
        state_key: '',
        content: { history_visibility: 'shared' },
      },
    ],
    power_level_content_override: {
      // Let the homeserver assign creator power according to the room version.
      users_default: 0,
      events_default: 0,
      state_default: 50,
      invite: 50,
      kick: 50,
      ban: 50,
      redact: 50,
      events: {
        [HEARD_POST_EVENT_TYPE]: POST_POWER_LEVEL,
        [EventType.RoomMessage]: 0,
        [EventType.Reaction]: 0,
      },
    },
  })
  await client.setAccountData(PROFILE_ROOM_ACCOUNT_DATA, { room_id })
  await ensureProfileAlias(client, userId, room_id)
  await waitForRoom(client, room_id)
  return room_id
}

/**
 * Makes sure the profile alias points at this room. `room_alias_name` at
 * creation usually does it; this repairs a stale alias left by an abandoned room.
 */
async function ensureProfileAlias(
  client: MatrixClient,
  userId: string,
  roomId: string,
): Promise<void> {
  const alias = profileAliasFor(userId)
  const current = await client.getRoomIdForAlias(alias).catch(() => null)
  if (current?.room_id === roomId) return
  if (current) await client.deleteAlias(alias).catch(() => undefined)
  await client.createAlias(alias, roomId)
  await client
    .sendStateEvent(roomId, EventType.RoomCanonicalAlias, { alias }, '')
    .catch(() => undefined)
}

/** Sets the Matrix display name and, when the profile room exists, keeps its name in step. */
export async function setDisplayName(client: MatrixClient, displayName: string): Promise<void> {
  await client.setDisplayName(displayName)
  const room = getProfileRoom(client)
  if (room) await client.setRoomName(room.roomId, displayName)
}

/** Uploads a profile photo and points both the user avatar and the profile room at it. */
export async function setAvatar(
  client: MatrixClient,
  file: Blob,
  contentType: string,
): Promise<string> {
  const { content_uri } = await client.uploadContent(file, {
    type: contentType,
    includeFilename: false,
  })
  await client.setAvatarUrl(content_uri)
  const room = getProfileRoom(client)
  if (room) await client.sendStateEvent(room.roomId, EventType.RoomAvatar, { url: content_uri }, '')
  return content_uri
}

/**
 * Whether a post event counts. In an encrypted room the server only sees
 * `m.room.encrypted`, so it cannot gate `au.heard.post` by power level; heard
 * clients enforce owner-only posting here, and the server enforces it only in
 * public (unencrypted) profiles. A post from a sender below POST_POWER_LEVEL is
 * ignored everywhere heard renders posts.
 */
export function isValidPost(
  room: Room,
  event: { getType(): string; getSender(): string | undefined },
): boolean {
  if (event.getType() !== HEARD_POST_EVENT_TYPE) return false
  const sender = event.getSender()
  if (!sender) return false
  const levels = room.currentState.getStateEvents(EventType.RoomPowerLevels, '')?.getContent<{
    users?: Record<string, number>
    users_default?: number
  }>()
  const level = levels?.users?.[sender] ?? levels?.users_default ?? 0
  const kind = heardGroupState(room)?.kind
  if (level >= (kind === 'shared' ? 0 : POST_POWER_LEVEL)) return true
  // Matrix v12 omits the creator from power_levels.users. Match the sender
  // of the room creation event, never an owner field supplied by the post.
  if (kind !== 'profile') return false
  const create = room.currentState.getStateEvents(EventType.RoomCreate, '')
  return create?.getContent().room_version === '12' && create.getSender() === sender
}
