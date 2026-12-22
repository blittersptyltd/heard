import {
  EventType,
  KnownMembership,
  type MatrixClient,
  type Room,
  type RoomMember,
} from 'matrix-js-sdk'
import { getProfileRoom, isProfileRoomOf, heardGroupState } from './heard-rooms.js'
import { acceptProfileHistory, shareHistoryWith, shareJoinedProfileHistory } from './history.js'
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

export type ProfileRelation = 'self' | 'connected' | 'connecting' | 'requested' | 'invited' | 'none'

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
    .filter(
      (member) =>
        !privateAgents.has(member.userId) &&
        !client
          .getAccountData(REQUESTS)
          ?.getContent<{ users?: string[]; accepted?: string[] }>()
          .accepted?.includes(member.userId),
    )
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
        kind:
          connection.inOurProfile && connection.theirProfileRoomId
            ? ('connected' as const)
            : ('connecting' as const),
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
  const connection = connections(client).find((c) => c.userId === userId)
  if (connection)
    return connection.inOurProfile && connection.theirProfileRoomId ? 'connected' : 'connecting'
  const intent = client
    .getAccountData(REQUESTS)
    ?.getContent<{ users?: string[]; accepted?: string[] }>()
  if (
    intent?.accepted?.includes(userId) ||
    getProfileRoom(client)?.getMember(userId)?.membership === KnownMembership.Invite
  )
    return 'connecting'
  // Following a public feed must not hide a knock/invite on the private feed.
  const theirs = client
    .getRooms()
    .find(
      (room) =>
        heardGroupState(room)?.audience !== 'everyone' && looksLikeProfileRoomOf(room, userId),
    )
  if (theirs?.getMyMembership() === KnownMembership.Knock) return 'requested'
  if (theirs?.getMyMembership() === KnownMembership.Invite) return 'invited'
  if (intent?.users?.includes(userId) && !theirs) return 'requested'
  return 'none'
}

const REQUESTS = 'au.heard.connection_requests' as const
const DISCONNECTED = 'au.heard.disconnected_users' as const
const syncingConnections = new WeakSet<MatrixClient>()
const connectionLocks = new WeakMap<MatrixClient, Promise<unknown>>()
function locked<T>(client: MatrixClient, action: () => Promise<T>): Promise<T> {
  const previous = connectionLocks.get(client) ?? Promise.resolve()
  const work = previous.catch(() => undefined).then(action)
  connectionLocks.set(client, work)
  void work
    .finally(() => {
      if (connectionLocks.get(client) === work) connectionLocks.delete(client)
    })
    .catch(() => undefined)
  return work
}
const syncFailures = new WeakMap<MatrixClient, Map<string, { attempts: number; retryAt: number }>>()
const syncListeners = new WeakMap<MatrixClient, Set<() => void>>()
export function watchConnectionSync(client: MatrixClient, onChange: () => void): () => void {
  let listeners = syncListeners.get(client)
  if (!listeners) syncListeners.set(client, (listeners = new Set()))
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}
function changed(client: MatrixClient) {
  syncListeners.get(client)?.forEach((listener) => listener())
}
function failures(client: MatrixClient) {
  let map = syncFailures.get(client)
  if (!map) syncFailures.set(client, (map = new Map()))
  return map
}

export interface ConnectionProgress extends ConnectionRequest {
  status: 'requested' | 'connecting'
  needsConfirmation: boolean
  failed: boolean
}
/** One pending list, distinct from connections whose feeds are shared both ways. */
export function connectionProgress(client: MatrixClient): ConnectionProgress[] {
  const people = new Map<string, ConnectionRequest>()
  const intent = client
    .getAccountData(REQUESTS)
    ?.getContent<{ users?: string[]; accepted?: string[] }>()
  const pending = new Set(intent?.users ?? [])
  const privateAgents = privateAgentIds(client)
  const disconnected = new Set(client.getAccountData(DISCONNECTED)?.getContent().users ?? [])
  for (const person of [...connections(client), ...pendingConnections(client)])
    people.set(person.userId, { ...person, reason: null })
  for (const userId of pending) {
    if (!people.has(userId)) {
      const room = client
        .getRooms()
        .find(
          (room) =>
            looksLikeProfileRoomOf(room, userId) && heardGroupState(room)?.audience !== 'everyone',
        )
      const member = room?.getMember(userId) ?? getProfileRoom(client)?.getMember(userId)
      people.set(userId, {
        userId,
        ...(member ? memberToPerson(member) : { displayName: null, avatarUrl: null }),
        reason: null,
      })
    }
  }
  return [...people.values()].flatMap((person) => {
    if (
      privateAgents.has(person.userId) ||
      disconnected.has(person.userId) ||
      client.isUserIgnored(person.userId)
    )
      return []
    const relation = relationTo(client, person.userId)
    if (relation === 'connected' || relation === 'none' || relation === 'self') return []
    return [
      {
        ...person,
        status: relation === 'requested' ? ('requested' as const) : ('connecting' as const),
        needsConfirmation: !pending.has(person.userId),
        failed: failures(client).has(person.userId),
      },
    ]
  })
}
/** Retry existing consent only; this cannot approve an unsolicited invitation. */
export async function retryConnectionSync(client: MatrixClient): Promise<string[]> {
  failures(client).clear()
  changed(client)
  return acceptPendingProfileInvites(client)
}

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
  const accepted =
    type === REQUESTS ? ((saved as { accepted?: string[] } | null)?.accepted ?? []) : []
  await client.setAccountData(type, {
    ...saved,
    users: [...users],
    ...(type === REQUESTS
      ? {
          accepted: accepted.filter((id) => users.has(id)),
          previousLeaves: Object.fromEntries(
            Object.entries(
              (saved as { previousLeaves?: Record<string, string> } | null)?.previousLeaves ?? {},
            ).filter(([id]) => users.has(id)),
          ),
        }
      : {}),
  })
  changed(client)
}

async function rememberRequest(client: MatrixClient, userId: string, pending: boolean) {
  await rememberUser(client, REQUESTS, userId, pending)
}

/**
 * Ask to connect: knock on their profile room via its alias. Resolves with the
 * room id. Idempotent: an existing knock, invite or membership is left as is.
 */
async function requestConnectionUnlocked(
  client: MatrixClient,
  userId: string,
  reason?: string,
): Promise<string> {
  if (client.isUserIgnored(userId)) throw new Error('heard: unblock this person before connecting')
  await rememberUser(client, DISCONNECTED, userId, false)
  await rememberRequest(client, userId, true)
  // A fresh user request can supersede an earlier disconnect, but a later leave
  // during this handshake must still stop automatic sharing.
  const ownMember = getProfileRoom(client)?.getMember(userId)
  if (ownMember?.membership === 'leave') {
    const eventId = ownMember.events.member?.getId()
    if (eventId) {
      const saved = await client.getAccountDataFromServer(REQUESTS)
      await client.setAccountData(REQUESTS, {
        ...saved,
        previousLeaves: { ...saved?.previousLeaves, [userId]: eventId },
      })
    }
  }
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

export function requestConnection(
  client: MatrixClient,
  userId: string,
  reason?: string,
): Promise<string> {
  return locked(client, () => requestConnectionUnlocked(client, userId, reason))
}

/** Accept someone's request: invite them into our profile room. */
export function acceptConnection(client: MatrixClient, userId: string): Promise<void> {
  return locked(client, async () => {
    const own = getProfileRoom(client)
    if (!own) throw new Error('heard: no profile room')
    if (client.isUserIgnored(userId) || privateAgentIds(client).has(userId))
      throw new Error('heard: this account cannot be connected here')
    // Persist the one acceptance BEFORE any invitation or network work can fail.
    await rememberUser(client, DISCONNECTED, userId, false)
    const saved = await client.getAccountDataFromServer(REQUESTS)
    await client.setAccountData(REQUESTS, {
      ...saved,
      users: [...new Set([...(saved?.users ?? []), userId])],
      accepted: [...new Set([...(saved?.accepted ?? []), userId])],
    })
    changed(client)
  }).then(async () => {
    await acceptPendingProfileInvites(client)
  })
}

/** Decline a request: their knock becomes a leave. They can knock again. */
export function declineConnection(client: MatrixClient, userId: string): Promise<void> {
  return locked(client, async () => {
    const own = getProfileRoom(client)
    if (!own) throw new Error('heard: no profile room')
    await rememberRequest(client, userId, false)
    await client.kick(own.roomId, userId, 'declined')
  })
}

function disconnectProfileSharing(client: MatrixClient, userId: string): Promise<void> {
  return locked(client, () => disconnectProfileSharingUnlocked(client, userId))
}

/** A block revokes pending consent too, even if the user later unblocks. */
export function revokeConnectionIntent(client: MatrixClient, userId: string): Promise<void> {
  return locked(client, async () => {
    await rememberUser(client, DISCONNECTED, userId, true)
    await rememberRequest(client, userId, false)
    failures(client).delete(userId)
  })
}
async function disconnectProfileSharingUnlocked(
  client: MatrixClient,
  userId: string,
): Promise<void> {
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

/** Finish both halves of explicit requests; retry at startup, on sync, and periodically. */
export async function acceptPendingProfileInvites(client: MatrixClient): Promise<string[]> {
  if (syncingConnections.has(client)) return []
  syncingConnections.add(client)
  try {
    return await locked(client, async () => {
      const joined: string[] = []
      const own = getProfileRoom(client)
      const privateAgents = privateAgentIds(client)
      const intent = await client.getAccountDataFromServer(REQUESTS)
      const pending = intent?.users ?? []
      const accepted = new Set(intent?.accepted ?? [])
      const disconnected = new Set(
        (await client.getAccountDataFromServer(DISCONNECTED))?.users ?? [],
      )
      // Honour a disconnect even if an old invitation arrives afterwards.
      for (const room of client.getRooms()) {
        const owner =
          profileOwner(room) ?? room.getMember(client.getUserId() ?? '')?.events.member?.getSender()
        if (
          !owner ||
          !disconnected.has(owner) ||
          privateAgents.has(owner) ||
          heardGroupState(room)?.audience === 'everyone' ||
          !looksLikeProfileRoomOf(room, owner)
        )
          continue
        if (['join', 'invite', 'knock'].includes(room.getMyMembership())) {
          await client.leave(room.roomId)
          await client.forget(room.roomId)
        }
      }
      for (const userId of pending) {
        if (disconnected.has(userId) || privateAgents.has(userId) || client.isUserIgnored(userId)) {
          // Unblocking later must not restore an approval that has been revoked.
          await rememberRequest(client, userId, false)
          failures(client).delete(userId)
          continue
        }
        const failure = failures(client).get(userId)
        if (failure && failure.retryAt > Date.now()) continue
        try {
          let room = client
            .getRooms()
            .find(
              (candidate) =>
                heardGroupState(candidate)?.audience !== 'everyone' &&
                looksLikeProfileRoomOf(candidate, userId),
            )
          const membership = room?.getMyMembership()
          const theirMember = own?.getMember(userId)
          const theirsInOurs = theirMember?.membership
          const previousLeave =
            theirsInOurs === 'leave' &&
            !!intent?.previousLeaves?.[userId] &&
            theirMember?.events.member?.getId() === intent.previousLeaves[userId]
          let invited = false
          // Never undo a leave/ban. A fresh explicit request may sync a new knock later.
          if (
            membership === 'leave' ||
            membership === 'ban' ||
            (theirsInOurs === 'leave' && !previousLeave) ||
            theirsInOurs === 'ban'
          )
            continue
          if (
            own &&
            (accepted.has(userId) || theirsInOurs === 'knock') &&
            theirsInOurs !== 'join' &&
            theirsInOurs !== 'invite'
          ) {
            await client.invite(own.roomId, userId)
            invited = true
            await shareHistoryWith(client, own.roomId, userId)
          }
          if (!room) {
            const { room_id } = await client.getRoomIdForAlias(profileAliasFor(userId))
            room = client.getRoom(room_id) ?? undefined
            if (!room) await client.knockRoom(room_id)
          }
          if (
            room &&
            (heardGroupState(room)?.audience === 'everyone' ||
              !looksLikeProfileRoomOf(room, userId))
          )
            continue
          if (room && room.getMyMembership() === 'invite') {
            const inviter = room.getMember(client.getUserId() ?? '')?.events.member?.getSender()
            if (inviter !== userId || !looksLikeProfileRoomOf(room, userId)) continue
            await client.joinRoom(room.roomId)
            joined.push(room.roomId)
          }
          if (room && (room.getMyMembership() === 'join' || joined.includes(room.roomId)) && own) {
            const latest = own.getMember(userId)?.membership
            if (!invited && (!latest || latest === 'knock' || previousLeave)) {
              await client.invite(own.roomId, userId)
              await shareHistoryWith(client, own.roomId, userId)
            }
            // Keep intent until BOTH sides have joined, including across restarts.
            if (room.getMyMembership() === 'join' && own.getMember(userId)?.membership === 'join') {
              // A resumed client can miss the join listener. Keep bundle transfer
              // outside the connection lock and leave trust checks to Matrix.
              void shareJoinedProfileHistory(client, own.roomId, userId)
              if (isProfileRoomOf(room, userId))
                void acceptProfileHistory(client, room.roomId).catch(() => false)
              await rememberRequest(client, userId, false)
            }
          }
          if (failures(client).delete(userId)) changed(client)
        } catch {
          const attempts = (failure?.attempts ?? 0) + 1
          failures(client).set(userId, {
            attempts,
            retryAt: Date.now() + Math.min(60_000, 5000 * 2 ** Math.min(attempts - 1, 4)),
          })
          changed(client)
          // One offline profile must not prevent other connections completing.
        }
      }
      return joined
    })
  } finally {
    syncingConnections.delete(client)
  }
}
