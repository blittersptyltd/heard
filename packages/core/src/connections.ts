import {
  EventType,
  KnownMembership,
  type MatrixClient,
  type Room,
  type RoomMember,
} from 'matrix-js-sdk'
import { getProfileRoom, isProfileRoomOf, heardGroupState } from './heard-rooms.js'
import { shareHistoryWith } from './history.js'

/** Local part of a Matrix user id: `@brad:heard.au` → `brad`. */
export function localpart(userId: string): string {
  return userId.replace(/^@/, '').split(':')[0] ?? userId
}

/** Server part of a Matrix user id: `@brad:heard.au` → `heard.au`. */
export function serverName(userId: string): string {
  const idx = userId.indexOf(':')
  return idx === -1 ? '' : userId.slice(idx + 1)
}

/** Every profile room carries this alias so a share link can resolve it without a directory. */
export function profileAliasFor(userId: string): string {
  return `#u.${localpart(userId)}:${serverName(userId)}`
}

/** Alias local part passed to createRoom as `room_alias_name`. */
export function profileAliasLocalpart(userId: string): string {
  return `u.${localpart(userId)}`
}

export interface Connection {
  userId: string
  displayName: string | null
  avatarUrl: string | null
  /** Room id of their profile room if we are in it. */
  theirProfileRoomId: string | null
  /** True when they are in our profile room. */
  inOurProfile: boolean
}

export interface ConnectionRequest {
  userId: string
  displayName: string | null
  avatarUrl: string | null
  reason: string | null
}

export type ProfileRelation = 'self' | 'connected' | 'requested' | 'invited' | 'none'

function memberToPerson(member: RoomMember): {
  displayName: string | null
  avatarUrl: string | null
} {
  return { displayName: member.name || null, avatarUrl: member.getMxcAvatarUrl() ?? null }
}

/** Profile rooms of other people that we have joined. */
export function joinedProfileRooms(client: MatrixClient): Room[] {
  const me = client.getUserId()
  return client
    .getRooms()
    .filter((room) => room.getMyMembership() === KnownMembership.Join)
    .filter((room) => heardGroupState(room)?.kind === 'profile' && !isProfileRoomOf(room, me ?? ''))
}

export function profileOwner(room: Room): string | null {
  return room.currentState.getStateEvents(EventType.RoomCreate, '')?.getSender() ?? null
}

/**
 * Whether `room` is `userId`'s profile room, also for rooms we have only knocked
 * on or been invited to. Those carry stripped state without our custom heard
 * event, but always the canonical alias, which is deterministic per user.
 */
export function looksLikeProfileRoomOf(room: Room, userId: string): boolean {
  if (heardGroupState(room)?.kind === 'profile' && profileOwner(room) === userId) return true
  const alias = room.currentState
    .getStateEvents(EventType.RoomCanonicalAlias, '')
    ?.getContent<{ alias?: string }>().alias
  return alias === profileAliasFor(userId)
}

/** People connected to us: in our profile room, or whose profile room we are in. */
export function connections(client: MatrixClient): Connection[] {
  const me = client.getUserId()
  if (!me) return []
  const byUser = new Map<string, Connection>()
  const own = getProfileRoom(client)
  for (const member of own?.getJoinedMembers() ?? []) {
    if (member.userId === me) continue
    byUser.set(member.userId, {
      userId: member.userId,
      ...memberToPerson(member),
      theirProfileRoomId: null,
      inOurProfile: true,
    })
  }
  for (const room of joinedProfileRooms(client)) {
    const owner = profileOwner(room)
    if (!owner || owner === me) continue
    const member = room.getMember(owner)
    const existing = byUser.get(owner)
    if (existing) existing.theirProfileRoomId = room.roomId
    else
      byUser.set(owner, {
        userId: owner,
        displayName: member?.name ?? null,
        avatarUrl: member?.getMxcAvatarUrl() ?? null,
        theirProfileRoomId: room.roomId,
        inOurProfile: false,
      })
  }
  return [...byUser.values()].sort((a, b) =>
    (a.displayName ?? a.userId).localeCompare(b.displayName ?? b.userId),
  )
}

/** People who knocked on our profile room and are waiting. */
export function connectionRequests(client: MatrixClient): ConnectionRequest[] {
  const own = getProfileRoom(client)
  if (!own) return []
  return own.getMembersWithMembership(KnownMembership.Knock).map((member) => ({
    userId: member.userId,
    ...memberToPerson(member),
    reason: (member.events.member?.getContent()['reason'] as string | undefined) ?? null,
  }))
}

/** Where we stand with someone, from our point of view. */
export function relationTo(client: MatrixClient, userId: string): ProfileRelation {
  const me = client.getUserId()
  if (userId === me) return 'self'
  if (connections(client).some((c) => c.userId === userId)) return 'connected'
  const theirs = client.getRooms().find((room) => looksLikeProfileRoomOf(room, userId))
  if (theirs?.getMyMembership() === KnownMembership.Knock) return 'requested'
  if (theirs?.getMyMembership() === KnownMembership.Invite) return 'invited'
  return 'none'
}

/**
 * Ask to connect: knock on their profile room via its alias. Resolves with the
 * room id. Idempotent: an existing knock, invite or membership is left as is.
 */
export async function requestConnection(
  client: MatrixClient,
  userId: string,
  reason?: string,
): Promise<string> {
  const alias = profileAliasFor(userId)
  const { room_id } = await client.getRoomIdForAlias(alias)
  const membership = client.getRoom(room_id)?.getMyMembership()
  if (membership === KnownMembership.Join || membership === KnownMembership.Knock) return room_id
  if (membership === KnownMembership.Invite) {
    await client.joinRoom(room_id)
    return room_id
  }
  await client.knockRoom(room_id, reason ? { reason } : undefined)
  return room_id
}

/** Accept someone's request: invite them into our profile room. */
export async function acceptConnection(client: MatrixClient, userId: string): Promise<void> {
  const own = getProfileRoom(client)
  if (!own) throw new Error('heard: no profile room')
  await client.invite(own.roomId, userId)
  // A connection can read the profile's earlier posts.
  await shareHistoryWith(client, own.roomId, userId)
}

/** Decline a request: their knock becomes a leave. They can knock again. */
export async function declineConnection(client: MatrixClient, userId: string): Promise<void> {
  const own = getProfileRoom(client)
  if (!own) throw new Error('heard: no profile room')
  await client.kick(own.roomId, userId, 'declined')
}

/** Join every profile room we were invited to after knocking. Call on start and on invites. */
export async function acceptPendingProfileInvites(client: MatrixClient): Promise<string[]> {
  const joined: string[] = []
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== KnownMembership.Invite) continue
    const me = client.getUserId() ?? ''
    // Only someone's profile room (recognised by its alias in stripped state) and only
    // when we asked to connect. A stranger's group invite waits for a human.
    const inviter = room.getMember(me)?.events.member?.getSender()
    if (!inviter || inviter === me || !looksLikeProfileRoomOf(room, inviter)) continue
    await client.joinRoom(room.roomId)
    joined.push(room.roomId)
  }
  return joined
}
