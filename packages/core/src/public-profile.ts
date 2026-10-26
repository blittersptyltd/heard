import {
  EventType,
  JoinRule,
  KnownMembership,
  Preset,
  Visibility,
  type MatrixClient,
  type Room,
} from 'matrix-js-sdk'
import { HEARD_GROUP_EVENT_TYPE, HEARD_POST_EVENT_TYPE } from './constants.js'
import {
  POST_POWER_LEVEL,
  heardGroupState,
  waitForRoom,
  type HeardGroupState,
} from './heard-rooms.js'
import { localpart, profileOwner, serverName } from './connections.js'
import { loadOlder } from './timeline.js'

/** Account-data key pointing at the user's public profile room. */
export const PUBLIC_PROFILE_ROOM_ACCOUNT_DATA = 'au.heard.public_profile_room'

/** Every public profile room carries this alias; anyone can resolve it. */
export function publicAliasFor(userId: string): string {
  return `#p.${localpart(userId)}:${serverName(userId)}`
}

export function isPublicProfileRoomOf(room: Room, userId: string): boolean {
  const state = heardGroupState(room)
  return state?.kind === 'profile' && state.audience === 'everyone' && profileOwner(room) === userId
}

/** The user's own public profile room, or null if they never went public. */
export function getPublicProfileRoom(client: MatrixClient): Room | null {
  const userId = client.getUserId()
  if (!userId) return null
  const pointer = client
    .getAccountData(PUBLIC_PROFILE_ROOM_ACCOUNT_DATA)
    ?.getContent<{ room_id?: string }>().room_id
  if (pointer) {
    const room = client.getRoom(pointer)
    if (room && isPublicProfileRoomOf(room, userId)) return room
  }
  return client.getRooms().find((room) => isPublicProfileRoomOf(room, userId)) ?? null
}

/** True while the public room exists and is open to the world. */
export function isProfilePublic(client: MatrixClient): boolean {
  const room = getPublicProfileRoom(client)
  if (!room) return false
  const rule = room.currentState
    .getStateEvents(EventType.RoomJoinRules, '')
    ?.getContent<{ join_rule?: string }>().join_rule
  return rule === JoinRule.Public
}

/**
 * Creates the public profile room once: unencrypted (public means public), joinable
 * by anyone, history readable without joining. Only the owner can post; the server
 * enforces that here because nothing is encrypted. Followers join to comment.
 */
export async function ensurePublicProfileRoom(
  client: MatrixClient,
  displayName?: string,
): Promise<string> {
  const existing = getPublicProfileRoom(client)
  if (existing) return existing.roomId
  const userId = client.getUserId()
  if (!userId) throw new Error('heard: no user id')
  const alias = publicAliasFor(userId)
  const resolved = await client.getRoomIdForAlias(alias).catch(() => null)
  if (resolved) {
    const room = await waitForRoom(client, resolved.room_id).catch(() => null)
    if (room && isPublicProfileRoomOf(room, userId)) {
      await client.setAccountData(PUBLIC_PROFILE_ROOM_ACCOUNT_DATA, { room_id: resolved.room_id })
      return resolved.room_id
    }
    await client.deleteAlias(alias).catch(() => undefined)
  }
  const state: HeardGroupState = {
    kind: 'profile',
    version: 1,
    allowAgents: true,
    audience: 'everyone',
  }
  const { room_id } = await client.createRoom({
    name: displayName ?? userId,
    visibility: Visibility.Private,
    preset: Preset.PublicChat,
    room_alias_name: `p.${localpart(userId)}`,
    initial_state: [
      { type: HEARD_GROUP_EVENT_TYPE, state_key: '', content: state },
      {
        type: EventType.RoomHistoryVisibility,
        state_key: '',
        content: { history_visibility: 'world_readable' },
      },
      { type: EventType.RoomJoinRules, state_key: '', content: { join_rule: JoinRule.Public } },
    ],
    power_level_content_override: {
      users: { [userId]: 100 },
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
  for (const blocked of client.getIgnoredUsers()) await client.ban(room_id, blocked, 'blocked')
  await client.setAccountData(PUBLIC_PROFILE_ROOM_ACCOUNT_DATA, { room_id })
  await waitForRoom(client, room_id)
  const profile = await client.getProfileInfo(userId).catch(() => null)
  if (profile?.avatar_url)
    await client.sendStateEvent(room_id, EventType.RoomAvatar, { url: profile.avatar_url }, '')
  return room_id
}

/**
 * Switches the public profile on or off. Off keeps the room and its members but
 * stops new readers and joiners; posts already made public stay with whoever
 * saved them, as anything public does.
 */
export async function setProfilePublic(
  client: MatrixClient,
  enabled: boolean,
  displayName?: string,
): Promise<void> {
  const roomId = await ensurePublicProfileRoom(client, displayName)
  await client.sendStateEvent(
    roomId,
    EventType.RoomJoinRules,
    { join_rule: enabled ? JoinRule.Public : JoinRule.Invite },
    '',
  )
  await client.sendStateEvent(
    roomId,
    EventType.RoomHistoryVisibility,
    { history_visibility: enabled ? 'world_readable' : 'shared' } as never,
    '',
  )
}

/** Someone else's public profile room, if we know it (joined or peeked). */
export function findPublicProfileRoom(client: MatrixClient, userId: string): Room | null {
  return client.getRooms().find((room) => isPublicProfileRoomOf(room, userId)) ?? null
}

/** Follow a public profile: join its room (required to comment). Returns the room id. */
export async function followPublic(client: MatrixClient, userId: string): Promise<string> {
  const { room_id } = await client.getRoomIdForAlias(publicAliasFor(userId))
  if (client.getRoom(room_id)?.getMyMembership() !== KnownMembership.Join)
    await client.joinRoom(room_id)
  const room = await waitForRoom(client, room_id)
  await loadOlder(client, room, 50)
  return room_id
}

export async function unfollowPublic(client: MatrixClient, userId: string): Promise<void> {
  const room = findPublicProfileRoom(client, userId)
  if (!room) return
  await client.leave(room.roomId)
  await client.forget(room.roomId).catch(() => undefined)
}
