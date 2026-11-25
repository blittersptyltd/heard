import { EventType, KnownMembership, type MatrixClient, type MatrixEvent } from 'matrix-js-sdk'
import { getProfileRoom, isProfileRoomOf } from './heard-rooms.js'
import {
  getPublicProfileRoom,
  isPublicProfileRoomOf,
  publicAliasFor,
  unfollowPublic,
} from './public-profile.js'
import { looksLikeProfileRoomOf, profileAliasFor, revokeConnectionIntent } from './connections.js'
import { findDm } from './dm.js'

/** People this user has blocked (the Matrix ignore list). */
export function blockedUsers(client: MatrixClient): string[] {
  return client.getIgnoredUsers()
}

export function isBlocked(client: MatrixClient, userId: string): boolean {
  return client.isUserIgnored(userId)
}

/**
 * Block a person: the server stops delivering anything they send, we leave any
 * conversation with them, and they are put out of our profile room so they no
 * longer see our posts. Reversible with unblockUser, except the room memberships.
 */
export async function blockUser(client: MatrixClient, userId: string): Promise<void> {
  const ignored = new Set(client.getIgnoredUsers())
  ignored.add(userId)
  await client.setIgnoredUsers([...ignored])
  await revokeConnectionIntent(client, userId)
  const dm = findDm(client, userId)
  if (dm) {
    // Banning first means they cannot rejoin or keep writing into the old conversation.
    await client.ban(dm.roomId, userId, 'blocked').catch(() => undefined)
    await client.leave(dm.roomId).catch(() => undefined)
    await client.forget(dm.roomId).catch(() => undefined)
  }
  for (const room of [getProfileRoom(client), getPublicProfileRoom(client)]) {
    if (room) await client.ban(room.roomId, userId, 'blocked')
  }
  // Leave their profile room too: a blocked person should not keep us as a follower.
  for (const room of client.getRooms()) {
    if (room.getMyMembership() === KnownMembership.Join && isProfileRoomOf(room, userId)) {
      await client.leave(room.roomId).catch(() => undefined)
      await client.forget(room.roomId).catch(() => undefined)
    }
  }
  await unfollowPublic(client, userId)
}

export async function unblockUser(client: MatrixClient, userId: string): Promise<void> {
  await client.setIgnoredUsers(client.getIgnoredUsers().filter((id) => id !== userId))
  for (const room of [getProfileRoom(client), getPublicProfileRoom(client)]) {
    if (room?.getMember(userId)?.membership === KnownMembership.Ban)
      await client.unban(room.roomId, userId)
  }
}

/** Someone who blocked this account, as the blocked account's own client can see it. */
export interface BlockedByNotice {
  userId: string
  ts: number
}

/**
 * People who have blocked us. A block bans us from the blocker's profile rooms, and our own
 * client receives that ban for rooms we were in. Read only from local state: nothing is sent,
 * and it reveals nothing beyond our own membership. Group bans are not blocks.
 */
export function blockedByNotices(client: MatrixClient): BlockedByNotice[] {
  const me = client.getUserId()
  if (!me) return []
  const latest = new Map<string, number>()
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== KnownMembership.Ban) continue
    const ban: MatrixEvent | null = room.currentState.getStateEvents(EventType.RoomMember, me)
    const by: string | undefined = ban?.getSender()
    if (!ban || !by || by === me) continue
    if (!looksLikeProfileRoomOf(room, by) && !isPublicProfileRoomOf(room, by)) continue
    latest.set(by, Math.max(latest.get(by) ?? 0, ban.getTs()))
  }
  return [...latest]
    .map(([userId, ts]) => ({ userId, ts }))
    .sort((a, b) => b.ts - a.ts || a.userId.localeCompare(b.userId))
}

/**
 * Whether `userId` has blocked us. Asks the homeserver for our own membership in their profile
 * rooms (readable for a public profile, or one we were in), then falls back to local state.
 */
export async function isBlockedBy(client: MatrixClient, userId: string): Promise<boolean> {
  const me = client.getUserId()
  if (!me || userId === me) return false
  const answered = new Set<string>()
  for (const alias of [profileAliasFor(userId), publicAliasFor(userId)]) {
    let roomId: string
    try {
      roomId = (await client.getRoomIdForAlias(alias)).room_id
    } catch {
      continue
    }
    try {
      const member = (await client.getStateEvent(roomId, EventType.RoomMember, me)) as {
        membership?: string
      }
      answered.add(roomId)
      if (member.membership === KnownMembership.Ban) return true
    } catch {
      // Not readable: a private profile we never joined. Local state may still know.
    }
  }
  // Trust the homeserver where it answered; local state covers rooms it would not show us.
  return client
    .getRooms()
    .some(
      (room) =>
        !answered.has(room.roomId) &&
        room.getMyMembership() === KnownMembership.Ban &&
        room.currentState.getStateEvents(EventType.RoomMember, me)?.getSender() === userId &&
        (looksLikeProfileRoomOf(room, userId) || isPublicProfileRoomOf(room, userId)),
    )
}

/** Ban from a group: they are removed and the server refuses any rejoin, by link or invite. */
export async function banFromGroup(
  client: MatrixClient,
  roomId: string,
  userId: string,
  reason?: string,
): Promise<void> {
  await client.ban(roomId, userId, reason)
}

export async function unbanFromGroup(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<void> {
  await client.unban(roomId, userId)
}

export function bannedFromGroup(
  client: MatrixClient,
  roomId: string,
): { userId: string; displayName: string | null }[] {
  const room = client.getRoom(roomId)
  if (!room) return []
  return room
    .getMembersWithMembership(KnownMembership.Ban)
    .map((m) => ({ userId: m.userId, displayName: m.name || null }))
}

/**
 * What a report carries to the heard service: ids only. Content stays encrypted on
 * devices; an operator acts on the who and the where, never on decrypted text.
 */
export interface ReportInput {
  roomId: string
  eventId?: string
  reportedUserId: string
  reason: string
}
