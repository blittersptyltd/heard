import { KnownMembership, type MatrixClient } from 'matrix-js-sdk'
import { getProfileRoom, isProfileRoomOf } from './heard-rooms.js'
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
  const dm = findDm(client, userId)
  if (dm) {
    await client.leave(dm.roomId).catch(() => undefined)
    await client.forget(dm.roomId).catch(() => undefined)
  }
  const own = getProfileRoom(client)
  const membership = own?.getMember(userId)?.membership
  if (
    own &&
    (membership === KnownMembership.Join ||
      membership === KnownMembership.Invite ||
      membership === KnownMembership.Knock)
  ) {
    await client.ban(own.roomId, userId, 'blocked').catch(() => undefined)
  }
  // Leave their profile room too: a blocked person should not keep us as a follower.
  for (const room of client.getRooms()) {
    if (room.getMyMembership() === KnownMembership.Join && isProfileRoomOf(room, userId)) {
      await client.leave(room.roomId).catch(() => undefined)
      await client.forget(room.roomId).catch(() => undefined)
    }
  }
}

export async function unblockUser(client: MatrixClient, userId: string): Promise<void> {
  await client.setIgnoredUsers(client.getIgnoredUsers().filter((id) => id !== userId))
  const own = getProfileRoom(client)
  if (own && own.getMember(userId)?.membership === KnownMembership.Ban)
    await client.unban(own.roomId, userId).catch(() => undefined)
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
