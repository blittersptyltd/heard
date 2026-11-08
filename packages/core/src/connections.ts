import {
  EventType,
  KnownMembership,
  type MatrixClient,
  type Room,
  type RoomMember,
} from 'matrix-js-sdk'
import { getProfileRoom, isProfileRoomOf, heardGroupState } from './heard-rooms.js'
import { shareHistoryWith } from './history.js'
import { DIRECT_ACCOUNT_DATA, findDm } from './dm.js'
import { privateAgentIds } from './private-agents.js'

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

export interface PendingConnection extends ConnectionRequest {
  /** The request was accepted locally; the other account still needs to join. */
  status: 'connecting'
  ts: number
}

export interface ConnectionActivity {
  kind: 'request' | 'connecting' | 'connected'
  userId: string
  displayName: string | null
  avatarUrl: string | null
  ts: number
}

export type ProfileRelation = 'self' | 'connected' | 'requested' | 'invited' | 'none'

/**
 * The name a member chose, without Matrix's room-level disambiguation. `member.name` turns two
 * members with the same display name into "Salem Silva (@salem:heardme.app)"; lists that need to
 * tell them apart show the handle separately instead.
 */
export function memberDisplayName(member: RoomMember): string | null {
  const raw = member.rawDisplayName?.trim()
  return raw && raw !== member.userId ? raw : null
}

function memberToPerson(member: RoomMember): {
  displayName: string | null
  avatarUrl: string | null
} {
  return { displayName: memberDisplayName(member), avatarUrl: member.getMxcAvatarUrl() ?? null }
}

/** Profile rooms of other people that we have joined. */
export function joinedProfileRooms(client: MatrixClient): Room[] {
  const me = client.getUserId()
  return client
    .getRooms()
    .filter((room) => room.getMyMembership() === KnownMembership.Join)
    .filter((room) => {
      const state = heardGroupState(room)
      return (
        state?.kind === 'profile' &&
        state.audience !== 'everyone' &&
        !isProfileRoomOf(room, me ?? '')
      )
    })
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
  const privateAgents = privateAgentIds(client)
  const own = getProfileRoom(client)
  for (const member of own?.getJoinedMembers() ?? []) {
    if (member.userId === me || privateAgents.has(member.userId)) continue
    byUser.set(member.userId, {
      userId: member.userId,
      ...memberToPerson(member),
      theirProfileRoomId: null,
      inOurProfile: true,
    })
  }
  for (const room of joinedProfileRooms(client)) {
    const owner = profileOwner(room)
    if (!owner || owner === me || privateAgents.has(owner)) continue
    const member = room.getMember(owner)
    const existing = byUser.get(owner)
    if (existing) existing.theirProfileRoomId = room.roomId
    else
      byUser.set(owner, {
        userId: owner,
        displayName: member ? memberDisplayName(member) : null,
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
  const privateAgents = privateAgentIds(client)
  return own
    .getMembersWithMembership(KnownMembership.Knock)
    .filter((member) => !privateAgents.has(member.userId))
    .map((member) => ({
      userId: member.userId,
      ...memberToPerson(member),
      reason: (member.events.member?.getContent()['reason'] as string | undefined) ?? null,
    }))
}

/** Accepted requests waiting for the other account to join our profile room. */
export function pendingConnections(client: MatrixClient): PendingConnection[] {
  const own = getProfileRoom(client)
  if (!own) return []
  const privateAgents = privateAgentIds(client)
  return own
    .getMembersWithMembership(KnownMembership.Invite)
    .filter((member) => member.userId !== client.getUserId() && !privateAgents.has(member.userId))
    .map((member) => ({
      userId: member.userId,
      ...memberToPerson(member),
      reason: null,
      status: 'connecting' as const,
      ts: member.events.member?.getTs() ?? 0,
    }))
    .sort((a, b) => b.ts - a.ts)
}

/** Current connection events that can be shown in the Activity view. */
export function connectionActivity(client: MatrixClient): ConnectionActivity[] {
  const own = getProfileRoom(client)
  const requests: ConnectionActivity[] = connectionRequests(client).map((request) => {
    const member = own?.getMember(request.userId)
    return {
      kind: 'request',
      userId: request.userId,
      displayName: request.displayName,
      avatarUrl: request.avatarUrl,
      ts: member?.events.member?.getTs() ?? 0,
    }
  })
  const connecting: ConnectionActivity[] = pendingConnections(client).map((pending) => ({
    kind: 'connecting',
    userId: pending.userId,
    displayName: pending.displayName,
    avatarUrl: pending.avatarUrl,
    ts: pending.ts,
  }))
  const unsettled = new Set([...requests, ...connecting].map((entry) => entry.userId))
  const connected: ConnectionActivity[] = connections(client)
    .filter((connection) => !unsettled.has(connection.userId))
    .map((connection) => {
      const ownMembership = own?.getMember(connection.userId)?.events.member?.getTs() ?? 0
      const theirMembership = connection.theirProfileRoomId
        ? (client
            .getRoom(connection.theirProfileRoomId)
            ?.getMember(client.getUserId() ?? '')
            ?.events.member?.getTs() ?? 0)
        : 0
      return {
        kind: 'connected',
        userId: connection.userId,
        displayName: connection.displayName,
        avatarUrl: connection.avatarUrl,
        ts: Math.max(ownMembership, theirMembership),
      }
    })
  return [...requests, ...connecting, ...connected].sort((a, b) => b.ts - a.ts)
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

const REQUESTS = 'au.heard.connection_requests' as const
const DISCONNECTED = 'au.heard.disconnected_users' as const
const syncingConnections = new WeakSet<MatrixClient>()

async function rememberUser(
  client: MatrixClient,
  type: typeof REQUESTS | typeof DISCONNECTED,
  userId: string,
  present: boolean,
) {
  const saved = await client.getAccountDataFromServer(type)
  const users = new Set(saved?.users ?? [])
  if (present) users.add(userId)
  else users.delete(userId)
  await client.setAccountData(type, { users: [...users] })
}

async function rememberRequest(client: MatrixClient, userId: string, pending: boolean) {
  await rememberUser(client, REQUESTS, userId, pending)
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
  if (client.isUserIgnored(userId)) throw new Error('heard: unblock this person before connecting')
  await rememberUser(client, DISCONNECTED, userId, false)
  await rememberRequest(client, userId, true)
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
  // Request their feed too; their explicit connection request authorises the return invite.
  try {
    await requestConnection(client, userId)
  } catch {
    // The original acceptance succeeded. Legacy clients may not have a profile yet;
    // the People page can retry the return request without undoing that acceptance.
  }
}

/** Decline a request: their knock becomes a leave. They can knock again. */
export async function declineConnection(client: MatrixClient, userId: string): Promise<void> {
  const own = getProfileRoom(client)
  if (!own) throw new Error('heard: no profile room')
  await client.kick(own.roomId, userId, 'declined')
}

async function disconnectProfileSharing(client: MatrixClient, userId: string): Promise<void> {
  // Record intent before changing rooms so the invite watcher cannot race this cleanup.
  await rememberUser(client, DISCONNECTED, userId, true)
  await rememberRequest(client, userId, false)

  const own = getProfileRoom(client)
  const theirMembership = own?.getMember(userId)?.membership
  if (
    own &&
    (theirMembership === KnownMembership.Join ||
      theirMembership === KnownMembership.Invite ||
      theirMembership === KnownMembership.Knock)
  ) {
    await client.kick(own.roomId, userId, 'disconnected')
  }

  const theirProfiles = client
    .getRooms()
    .filter(
      (room) =>
        looksLikeProfileRoomOf(room, userId) && heardGroupState(room)?.audience !== 'everyone',
    )
    .filter(
      (room) =>
        room.getMyMembership() === KnownMembership.Join ||
        room.getMyMembership() === KnownMembership.Invite ||
        room.getMyMembership() === KnownMembership.Knock,
    )
  for (const room of theirProfiles) {
    await client.leave(room.roomId)
    await client.forget(room.roomId)
  }
}

/** Remove legacy social sharing without disconnecting the private Hermes conversation. */
export async function stopPrivateAgentFeedSharing(
  client: MatrixClient,
  userId: string,
): Promise<void> {
  if (!privateAgentIds(client).has(userId))
    throw new Error('This is not your private agent connection.')
  await disconnectProfileSharing(client, userId)
}

/** End a connection and remove its private rooms without blocking either account. */
export async function disconnectConnection(client: MatrixClient, userId: string): Promise<void> {
  await disconnectProfileSharing(client, userId)
  const dm = findDm(client, userId)
  if (dm) {
    await client.leave(dm.roomId)
    await client.forget(dm.roomId)
  }

  const direct =
    client.getAccountData(DIRECT_ACCOUNT_DATA)?.getContent<Record<string, string[]>>() ?? {}
  if (userId in direct) {
    delete direct[userId]
    await client.setAccountData(DIRECT_ACCOUNT_DATA, direct)
  }
}

/** Join every profile room we were invited to after knocking. Call on start and on invites. */
export async function acceptPendingProfileInvites(client: MatrixClient): Promise<string[]> {
  if (syncingConnections.has(client)) return []
  syncingConnections.add(client)
  const joined: string[] = []
  try {
    const own = getProfileRoom(client)
    const privateAgents = privateAgentIds(client)
    const pending = (await client.getAccountDataFromServer(REQUESTS))?.users ?? []
    const disconnected = new Set((await client.getAccountDataFromServer(DISCONNECTED))?.users ?? [])
    for (const room of client.getRooms()) {
      const me = client.getUserId() ?? ''
      const inviter = room.getMember(me)?.events.member?.getSender()
      const owner = profileOwner(room) ?? inviter
      // Private control identities never receive social feed access through reconciliation.
      if (owner && privateAgents.has(owner)) continue

      if (owner && disconnected.has(owner) && looksLikeProfileRoomOf(room, owner)) {
        const membership = room.getMyMembership()
        if (
          membership === KnownMembership.Join ||
          membership === KnownMembership.Invite ||
          membership === KnownMembership.Knock
        ) {
          await client.leave(room.roomId)
          await client.forget(room.roomId)
        }
        continue
      }

      if (room.getMyMembership() === KnownMembership.Invite) {
        if (
          !inviter ||
          inviter === me ||
          client.isUserIgnored(inviter) ||
          !pending.includes(inviter) ||
          !looksLikeProfileRoomOf(room, inviter)
        )
          continue
        await client.joinRoom(room.roomId)
        joined.push(room.roomId)
      }
      // Only reciprocate an explicitly requested connection, never an unsolicited invite.
      if (
        !own ||
        !owner ||
        client.isUserIgnored(owner) ||
        !pending.includes(owner) ||
        !looksLikeProfileRoomOf(room, owner)
      )
        continue
      if (
        room.getMyMembership() === KnownMembership.Leave ||
        room.getMyMembership() === KnownMembership.Ban
      ) {
        await rememberRequest(client, owner, false)
        continue
      }
      if (room.getMyMembership() !== KnownMembership.Join && !joined.includes(room.roomId)) continue
      const membership = own.getMember(owner)?.membership
      if (membership !== KnownMembership.Join && membership !== KnownMembership.Invite) {
        await client.invite(own.roomId, owner)
        await shareHistoryWith(client, own.roomId, owner)
      }
      await rememberRequest(client, owner, false)
    }
    return joined
  } finally {
    syncingConnections.delete(client)
  }
}
