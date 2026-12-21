import {
  EventType,
  JoinRule,
  KnownMembership,
  Preset,
  Visibility,
  type MatrixClient,
  type Room,
} from 'matrix-js-sdk'
import { HEARD_GROUP_EVENT_TYPE, MEGOLM_ALGORITHM } from './constants.js'
import { heardGroupState, waitForRoom, type HeardGroupState } from './heard-rooms.js'
import { serverName } from './connections.js'
import { shareHistoryWith } from './history.js'
import { agentMarkOf, assertAgentCapacity, isAgentMember, type AgentMark } from './agents.js'
import { z } from 'zod'
import { isGroupChat } from './group-chats.js'
import {
  herdRoomIdSchema,
  HERD_PROFILE_EVENT_TYPE,
  herdProfileSchema,
  type HerdProfile,
} from './herds.js'
import { clearHerdUnfollow } from './herd-feed.js'

/** Power level at and above which a member manages the group. */
export const ADMIN_POWER_LEVEL = 50

export type GroupRole = 'admin' | 'member'

export interface GroupMember {
  userId: string
  displayName: string | null
  avatarUrl: string | null
  role: GroupRole
  powerLevel: number
  isAgent: boolean
  agent: AgentMark | null
  membership: 'join' | 'invite'
}

export interface GroupJoinRequest {
  userId: string
  displayName: string | null
  avatarUrl: string | null
}

export type GroupJoinMode = 'approval' | 'open'

function randomToken(length = 16): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

/** Alias local part for a group link: `g.<random>`. Unguessable, rotatable. */
export function newGroupAliasLocalpart(): string {
  return `g.${randomToken()}`
}

export function groupAlias(client: MatrixClient, localpart: string): string {
  return `#${localpart}:${serverName(client.getUserId() ?? '')}`
}

/** Shared groups we are in, most recent activity first. Messages group chats are not listed. */
export function groups(client: MatrixClient): Room[] {
  return client
    .getRooms()
    .filter(
      (room) =>
        room.getMyMembership() === KnownMembership.Join &&
        heardGroupState(room)?.kind === 'shared' &&
        !isGroupChat(room) &&
        // A deleted herd that someone could not be removed from is not shown as theirs.
        room.currentState.getStateEvents(HEARD_GROUP_EVENT_TYPE, '')?.getContent().archived !==
          true,
    )
    .sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp())
}

/** Matrix room tags are private account preferences, synced to the user's devices. */
export function isFavouriteGroup(room: Room): boolean {
  return room.tags['m.favourite'] !== undefined
}

export async function setGroupFavourite(
  client: MatrixClient,
  roomId: string,
  favourite: boolean,
): Promise<void> {
  const input = z
    .object({
      roomId: z.string().trim().pipe(herdRoomIdSchema),
      favourite: z.boolean(),
    })
    .parse({ roomId, favourite })
  const room = client.getRoom(input.roomId)
  if (
    !room ||
    room.getMyMembership() !== KnownMembership.Join ||
    heardGroupState(room)?.kind !== 'shared'
  )
    throw new Error('Join this herd before adding it to favourites.')
  if (input.favourite) await client.setRoomTag(input.roomId, 'm.favourite', {})
  else await client.deleteRoomTag(input.roomId, 'm.favourite')
}

/**
 * Creates a shared group, which people see as a herd. The creator is admin; members may invite
 * and post. Herds are unencrypted unless `encrypted` is set, which only private herds offer
 * (Matrix cannot turn encryption off later). `profile` sets topic, content types and AI posts.
 */
export async function createGroup(
  client: MatrixClient,
  name: string,
  options: { encrypted?: boolean; profile?: HerdProfile; publicHistory?: boolean } = {},
): Promise<string> {
  if (!client.getUserId()) throw new Error('heard: no user id')
  if (options.encrypted && options.publicHistory)
    throw new Error('An encrypted herd cannot have public history.')
  const state: HeardGroupState = { kind: 'shared', version: 1, allowAgents: true }
  const { room_id } = await client.createRoom({
    name,
    visibility: Visibility.Private,
    preset: Preset.PrivateChat,
    room_alias_name: newGroupAliasLocalpart(),
    initial_state: [
      ...(options.encrypted
        ? [
            {
              type: EventType.RoomEncryption,
              state_key: '',
              content: { algorithm: MEGOLM_ALGORITHM },
            },
          ]
        : []),
      { type: HEARD_GROUP_EVENT_TYPE, state_key: '', content: state },
      ...(options.profile
        ? [
            {
              type: HERD_PROFILE_EVENT_TYPE,
              state_key: '',
              content: herdProfileSchema.parse(options.profile),
            },
          ]
        : []),
      {
        type: EventType.RoomHistoryVisibility,
        state_key: '',
        // A public herd is readable before joining, so the herds feed can show its posts.
        content: { history_visibility: options.publicHistory ? 'world_readable' : 'shared' },
      },
      { type: EventType.RoomJoinRules, state_key: '', content: { join_rule: 'knock' } },
    ],
    power_level_content_override: {
      // Matrix assigns creator power. Room v12 forbids creators in the users map.
      users_default: 0,
      events_default: 0,
      state_default: ADMIN_POWER_LEVEL,
      invite: 0,
      kick: ADMIN_POWER_LEVEL,
      ban: ADMIN_POWER_LEVEL,
      redact: ADMIN_POWER_LEVEL,
      events: {
        [EventType.RoomName]: ADMIN_POWER_LEVEL,
        [EventType.RoomMessage]: 0,
        [EventType.Reaction]: 0,
      },
    },
  })
  await waitForRoom(client, room_id)
  return room_id
}

/** The group's current invite link target (its canonical alias), or null. */
export function groupLinkAlias(room: Room): string | null {
  return (
    room.currentState
      .getStateEvents(EventType.RoomCanonicalAlias, '')
      ?.getContent<{ alias?: string }>().alias ?? null
  )
}

/** Revokes every existing link by replacing the alias. Returns the new alias. */
export async function rotateGroupLink(client: MatrixClient, roomId: string): Promise<string> {
  const room = client.getRoom(roomId)
  if (!room) throw new Error('heard: unknown room')
  const old = groupLinkAlias(room)
  const alias = groupAlias(client, newGroupAliasLocalpart())
  await client.createAlias(alias, roomId)
  await client.sendStateEvent(roomId, EventType.RoomCanonicalAlias, { alias }, '')
  if (old) await client.deleteAlias(old).catch(() => undefined)
  return alias
}

export function groupJoinMode(room: Room): GroupJoinMode {
  const rule = room.currentState
    .getStateEvents(EventType.RoomJoinRules, '')
    ?.getContent<{ join_rule?: string }>().join_rule
  return rule === 'public' ? 'open' : 'approval'
}

/**
 * A listed, unencrypted herd is public: signed-in people can read it before joining, which is
 * what puts its posts in the herds feed. Matrix applies this from now on; posts sent while history
 * was members-only stay members-only. An encrypted herd is never made readable.
 */
export async function setHerdPublicHistory(
  client: MatrixClient,
  roomId: string,
  isPublic: boolean,
): Promise<void> {
  const room = client.getRoom(roomId)
  if (!room || heardGroupState(room)?.kind !== 'shared' || isGroupChat(room))
    throw new Error('heard: not a herd')
  if (isPublic && room.hasEncryptionStateEvent())
    throw new Error('An encrypted herd cannot have public history.')
  const wanted = isPublic ? 'world_readable' : 'shared'
  const current = room.currentState
    .getStateEvents(EventType.RoomHistoryVisibility, '')
    ?.getContent().history_visibility
  if (current === wanted) return
  await client.sendStateEvent(
    roomId,
    EventType.RoomHistoryVisibility,
    { history_visibility: wanted } as never,
    '',
  )
}

/** 'open': anyone with the link joins at once. 'approval': they ask and an admin decides. */
export async function setGroupJoinMode(
  client: MatrixClient,
  roomId: string,
  mode: GroupJoinMode,
): Promise<void> {
  await client.sendStateEvent(
    roomId,
    EventType.RoomJoinRules,
    { join_rule: mode === 'open' ? JoinRule.Public : JoinRule.Knock },
    '',
  )
}

export type JoinByLinkResult =
  { status: 'joined' | 'requested' | 'already' | 'refused'; roomId: string } | { status: 'invalid' }

/** Follows a group link: joins if open, knocks if approval is needed. */
export async function joinGroupByLink(
  client: MatrixClient,
  alias: string,
): Promise<JoinByLinkResult> {
  const resolved = await client.getRoomIdForAlias(alias).catch(() => null)
  if (!resolved) return { status: 'invalid' }
  return joinGroupById(client, resolved.room_id)
}

/** Joins a discovered group using the same server-enforced membership rules as a link. */
export async function joinGroupById(
  client: MatrixClient,
  roomId: string,
): Promise<JoinByLinkResult> {
  const membership = client.getRoom(roomId)?.getMyMembership()
  if (membership === KnownMembership.Knock) return { status: 'requested', roomId }
  if (membership === KnownMembership.Join) {
    // The SDK skips the server when the store says we are in, and a ban may not have synced yet.
    const remote = (await client
      .getStateEvent(roomId, EventType.RoomMember, client.getUserId() ?? '')
      .catch(() => null)) as { membership?: string } | null
    if (remote?.membership === 'join') return { status: 'already', roomId }
    if (remote?.membership === 'ban') return { status: 'refused', roomId }
  }
  try {
    await client.joinRoom(roomId)
    // Joining follows a herd by default, even if it was unfollowed during an earlier membership.
    if (membership !== KnownMembership.Join)
      await clearHerdUnfollow(client, roomId).catch(() => undefined)
    return { status: membership === KnownMembership.Join ? 'already' : 'joined', roomId }
  } catch {
    try {
      await client.knockRoom(roomId)
      return { status: 'requested', roomId }
    } catch {
      // Banned, or otherwise not allowed in. The server decides; we just say so.
      return { status: 'refused', roomId }
    }
  }
}

export function groupJoinRequests(room: Room): GroupJoinRequest[] {
  return room.getMembersWithMembership(KnownMembership.Knock).map((m) => ({
    userId: m.userId,
    displayName: m.name || null,
    avatarUrl: m.getMxcAvatarUrl() ?? null,
  }))
}

export async function acceptGroupRequest(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<void> {
  const room = client.getRoom(roomId)
  if (room) assertAgentCapacity(room, userId)
  await client.invite(roomId, userId)
  await shareHistoryWith(client, roomId, userId)
}

export async function declineGroupRequest(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<void> {
  await client.kick(roomId, userId, 'declined')
}

export function powerLevelOf(room: Room, userId: string): number {
  // The SDK includes implicit creator power in v12. Fall back to state for unknown members.
  const member = room.getMember(userId)
  if (member) return member.powerLevel
  const levels = room.currentState.getStateEvents(EventType.RoomPowerLevels, '')?.getContent<{
    users?: Record<string, number>
    users_default?: number
  }>()
  return levels?.users?.[userId] ?? levels?.users_default ?? 0
}

export function roleOf(room: Room, userId: string): GroupRole {
  return powerLevelOf(room, userId) >= ADMIN_POWER_LEVEL ? 'admin' : 'member'
}

export function groupMembers(room: Room): GroupMember[] {
  return room
    .getMembers()
    .filter((m) => m.membership === KnownMembership.Join || m.membership === KnownMembership.Invite)
    .map((m) => ({
      userId: m.userId,
      displayName: m.name || null,
      avatarUrl: m.getMxcAvatarUrl() ?? null,
      powerLevel: powerLevelOf(room, m.userId),
      role: roleOf(room, m.userId),
      isAgent: isAgentMember(m),
      agent: agentMarkOf(room, m.userId),
      membership: m.membership === KnownMembership.Invite ? ('invite' as const) : ('join' as const),
    }))
    .sort(
      (a, b) =>
        Number(a.membership === 'invite') - Number(b.membership === 'invite') ||
        b.powerLevel - a.powerLevel ||
        (a.displayName ?? a.userId).localeCompare(b.displayName ?? b.userId),
    )
}

export async function setGroupRole(
  client: MatrixClient,
  roomId: string,
  userId: string,
  role: GroupRole,
): Promise<void> {
  await client.setPowerLevel(roomId, userId, role === 'admin' ? ADMIN_POWER_LEVEL : 0)
}

export async function removeGroupMember(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<void> {
  await client.kick(roomId, userId)
}

export async function renameGroup(
  client: MatrixClient,
  roomId: string,
  name: string,
): Promise<void> {
  await client.setRoomName(roomId, name)
}

export async function inviteToGroup(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<void> {
  const room = client.getRoom(roomId)
  if (room) assertAgentCapacity(room, userId)
  await client.invite(roomId, userId)
  await shareHistoryWith(client, roomId, userId)
}

/** Leaves and forgets. Future messages are encrypted without this device. */
export async function leaveGroup(client: MatrixClient, roomId: string): Promise<void> {
  await client.leave(roomId)
  await client.forget(roomId).catch(() => undefined)
  // Leaving ends the membership follow; forget any unfollow so a later rejoin follows again.
  await clearHerdUnfollow(client, roomId).catch(() => undefined)
}
