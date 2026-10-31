import { EventType, JoinRule, KnownMembership, type MatrixClient, type Room } from 'matrix-js-sdk'
import { z } from 'zod'
import { HEARD_GROUP_EVENT_TYPE } from './constants.js'
import { heardGroupState } from './heard-rooms.js'
import { isGroupChat } from './group-chats.js'
import { forgetHerdFollow } from './herd-feed.js'

/**
 * Deleting a herd (internally a shared group).
 *
 * Matrix has no way for an app to erase a room, so "Delete herd" archives it: the herd is marked
 * archived in its own state, joining is closed, its links stop working, every member is removed
 * with GROUP_DELETED_REASON and the person deleting it leaves. Posts stay in the room on the
 * server, unreachable from the app, until an operator purges it (Tuwunel `rooms delete --force`
 * plus media cleanup; see docs/operations/delete-herd.md). The web app also unlists the herd from
 * the directory, which drops it from Find herds and the herds feed.
 */
export const GROUP_DELETED_REASON = 'Herd deleted'
/** Only the creator, or someone at this power level (the creator's), may delete a herd. */
export const DELETE_GROUP_POWER_LEVEL = 100
/** Account data remembering herds that were deleted while we were in them (for Activity). */
export const DELETED_GROUPS_EVENT_TYPE = 'au.heard.deleted_groups'
export const MAX_DELETED_GROUP_NOTICES = 50

export interface DeletedGroupNotice {
  roomId: string
  name: string
  /** Who deleted it, and their display name in the herd at the time. */
  by: string
  byName?: string
  ts: number
}

export interface DeleteGroupResult {
  /** Members, invitations and join requests removed. */
  removed: string[]
  /** Members at the deleter's power level or above, which Matrix does not let us remove. */
  remaining: string[]
}

function levels(room: Room): { users: Record<string, number>; usersDefault: number } {
  const content = room.currentState
    .getStateEvents(EventType.RoomPowerLevels, '')
    ?.getContent<{ users?: Record<string, number>; users_default?: number }>()
  return { users: content?.users ?? {}, usersDefault: content?.users_default ?? 0 }
}

function levelOf(room: Room, userId: string): number {
  const { users, usersDefault } = levels(room)
  return users[userId] ?? usersDefault
}

/** The herd's creator (the sender of m.room.create), or null when unknown. */
export function groupCreator(room: Room): string | null {
  return room.currentState.getStateEvents(EventType.RoomCreate, '')?.getSender() ?? null
}

/** A herd marked deleted (archived) by Delete herd. */
export function isArchivedGroup(room: Room): boolean {
  const content = room.currentState.getStateEvents(HEARD_GROUP_EVENT_TYPE, '')?.getContent()
  return content?.archived === true
}

/** Whether `userId` may delete this herd: a joined creator or power level 100, and not yet. */
export function canDeleteGroup(room: Room, userId: string): boolean {
  if (heardGroupState(room)?.kind !== 'shared' || isGroupChat(room) || isArchivedGroup(room))
    return false
  if (room.getMember(userId)?.membership !== KnownMembership.Join) return false
  return groupCreator(room) === userId || levelOf(room, userId) >= DELETE_GROUP_POWER_LEVEL
}

/** The typed confirmation must be the herd's name exactly (surrounding spaces ignored). */
export function deleteNameMatches(name: string, typed: string): boolean {
  return name.trim().length > 0 && typed.trim() === name.trim()
}

/**
 * Deletes (archives) a herd for everyone. Throws before changing anything unless the caller may
 * delete it and `confirmName` matches its name. Removing people is best effort: anyone Matrix will
 * not let us remove is returned in `remaining`.
 */
export async function deleteGroup(
  client: MatrixClient,
  roomId: string,
  confirmName: string,
): Promise<DeleteGroupResult> {
  const me = client.getUserId()
  const room = client.getRoom(
    z
      .string()
      .regex(/^![^:]+:.+$/)
      .parse(roomId),
  )
  if (!me || !room || !canDeleteGroup(room, me))
    throw new Error('Only the herd creator can delete this herd.')
  if (!deleteNameMatches(room.name, confirmName))
    throw new Error('Type the herd name exactly to delete it.')

  // 1. Mark it archived first: every client and the server feed treat it as gone from now on.
  const current = room.currentState.getStateEvents(HEARD_GROUP_EVENT_TYPE, '')?.getContent() ?? {}
  await client.sendStateEvent(
    roomId,
    HEARD_GROUP_EVENT_TYPE as never,
    { ...current, archived: true, archivedAt: Date.now(), archivedBy: me } as never,
    '',
  )
  // 2. Close joining (no knocks either) and keep any later events members-only.
  await client.sendStateEvent(roomId, EventType.RoomJoinRules, { join_rule: JoinRule.Invite }, '')
  await client
    .sendStateEvent(
      roomId,
      EventType.RoomHistoryVisibility,
      { history_visibility: 'joined' } as never,
      '',
    )
    .catch(() => undefined)
  // 3. Revoke every link: delete the aliases and clear the canonical alias.
  const canonical = room.currentState
    .getStateEvents(EventType.RoomCanonicalAlias, '')
    ?.getContent<{ alias?: string; alt_aliases?: string[] }>()
  const local = await client
    .getLocalAliases(roomId)
    .then((r) => r.aliases)
    .catch(() => [] as string[])
  const aliases = new Set([
    ...(canonical?.alias ? [canonical.alias] : []),
    ...(canonical?.alt_aliases ?? []),
    ...local,
  ])
  for (const alias of aliases) await client.deleteAlias(alias).catch(() => undefined)
  if (canonical?.alias || canonical?.alt_aliases?.length)
    await client.sendStateEvent(roomId, EventType.RoomCanonicalAlias, {} as never, '')
  // 4. Remove everyone else: members, invitations and join requests.
  const mine = levelOf(room, me)
  const result: DeleteGroupResult = { removed: [], remaining: [] }
  const others = room
    .getMembers()
    .filter(
      (m) =>
        m.userId !== me &&
        (m.membership === KnownMembership.Join ||
          m.membership === KnownMembership.Invite ||
          m.membership === KnownMembership.Knock),
    )
  for (const member of others) {
    if (levelOf(room, member.userId) >= mine) {
      result.remaining.push(member.userId)
      continue
    }
    try {
      await client.kick(roomId, member.userId, GROUP_DELETED_REASON)
      result.removed.push(member.userId)
    } catch {
      result.remaining.push(member.userId)
    }
  }
  // 5. Leave, and clean up our own favourites and follows for it.
  await client.deleteRoomTag(roomId, 'm.favourite').catch(() => undefined)
  // Not forgotten: a forgotten room's leave never reaches this device's stored sync state, so a
  // reload would show the herd as still joined. The left room is hidden everywhere anyway.
  await client.leave(roomId)
  await forgetHerdFollow(client, roomId).catch(() => undefined)
  return result
}

/** The notice for a herd we were removed from because it was deleted, or null. */
export function deletedGroupNotice(room: Room, me: string): DeletedGroupNotice | null {
  if (room.getMyMembership() !== KnownMembership.Leave) return null
  const event = room.currentState.getStateEvents(EventType.RoomMember, me)
  const by = event?.getSender()
  if (!event || !by || by === me) return null
  if (event.getContent<{ reason?: string }>().reason !== GROUP_DELETED_REASON) return null
  if (heardGroupState(room)?.kind !== 'shared') return null
  const byName = room.getMember(by)?.rawDisplayName
  return {
    roomId: room.roomId,
    name: room.name || 'A herd',
    by,
    ...(byName && byName !== by ? { byName: byName.slice(0, 255) } : {}),
    ts: event.getTs(),
  }
}

const noticeSchema = z.object({
  roomId: z.string().regex(/^![^:]+:.+$/),
  name: z.string().max(255),
  by: z.string().max(255),
  byName: z.string().max(255).optional(),
  ts: z.number(),
})
const noticesSchema = z.object({ groups: z.array(z.unknown()).catch([]) }).catch({ groups: [] })

function storedNotices(client: MatrixClient): DeletedGroupNotice[] {
  const content = client.getAccountData(DELETED_GROUPS_EVENT_TYPE as never)?.getContent()
  return noticesSchema.parse(content ?? {}).groups.flatMap((raw) => {
    const parsed = noticeSchema.safeParse(raw)
    return parsed.success ? [parsed.data] : []
  })
}

/** Herds deleted while we were in them, newest first: remembered ones plus any just seen. */
export function deletedGroupNotices(client: MatrixClient): DeletedGroupNotice[] {
  const me = client.getUserId()
  const byRoom = new Map(storedNotices(client).map((n) => [n.roomId, n]))
  if (me)
    for (const room of client.getRooms()) {
      const notice = deletedGroupNotice(room, me)
      if (notice && !byRoom.has(notice.roomId)) byRoom.set(notice.roomId, notice)
    }
  return [...byRoom.values()].sort((a, b) => b.ts - a.ts)
}

/**
 * Remembers newly seen herd deletions in account data, so the Activity notice survives a reload
 * (left rooms are not part of a fresh sync), and drops our follow of the deleted herd.
 */
export async function recordDeletedGroups(client: MatrixClient): Promise<void> {
  const me = client.getUserId()
  if (!me) return
  const stored = storedNotices(client)
  const known = new Set(stored.map((n) => n.roomId))
  const fresh = client
    .getRooms()
    .map((room) => deletedGroupNotice(room, me))
    .filter((n): n is DeletedGroupNotice => n !== null && !known.has(n.roomId))
  if (fresh.length === 0) return
  const groups = [...fresh, ...stored]
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_DELETED_GROUP_NOTICES)
  await client.setAccountData(DELETED_GROUPS_EVENT_TYPE as never, { groups } as never)
  for (const notice of fresh) await forgetHerdFollow(client, notice.roomId).catch(() => undefined)
}
