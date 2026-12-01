import { z } from 'zod'
import {
  EventType,
  RoomStateEvent,
  ClientEvent,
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
import { connections, localpart, profileOwner, serverName } from './connections.js'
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

/** People whose public posts we chose to stop following; auto-follow leaves them alone. */
export const UNFOLLOWED_PUBLIC_ACCOUNT_DATA = 'au.heard.unfollowed_public'

export function unfollowedPublic(client: MatrixClient): Set<string> {
  const users = client
    .getAccountData(UNFOLLOWED_PUBLIC_ACCOUNT_DATA as never)
    ?.getContent<{ users?: unknown }>().users
  return new Set(
    Array.isArray(users) ? users.filter((u): u is string => typeof u === 'string') : [],
  )
}

async function rememberUnfollowed(
  client: MatrixClient,
  userId: string,
  unfollowed: boolean,
): Promise<void> {
  const saved = (await client
    .getAccountDataFromServer(UNFOLLOWED_PUBLIC_ACCOUNT_DATA as never)
    .catch(() => null)) as { users?: unknown } | null
  const users = new Set(
    Array.isArray(saved?.users)
      ? saved.users.filter((u): u is string => typeof u === 'string')
      : [],
  )
  if (unfollowed === users.has(userId)) return
  if (unfollowed) users.add(userId)
  else users.delete(userId)
  await client.setAccountData(
    UNFOLLOWED_PUBLIC_ACCOUNT_DATA as never,
    { users: [...users] } as never,
  )
}

/**
 * Follow a public profile: join its room (required to comment). Returns the room id.
 * An explicit follow also clears an earlier unfollow, so auto-follow may resume.
 */
export async function followPublic(
  client: MatrixClient,
  userId: string,
  { history = true }: { history?: boolean } = {},
): Promise<string> {
  const { room_id } = await client.getRoomIdForAlias(publicAliasFor(userId))
  if (client.getRoom(room_id)?.getMyMembership() !== KnownMembership.Join)
    await client.joinRoom(room_id)
  if (history) {
    const room = await waitForRoom(client, room_id)
    await loadOlder(client, room, 50)
    await rememberUnfollowed(client, userId, false).catch(() => undefined)
  }
  socialReads.get(client)?.clear()
  await refreshPublicFollowing(client, userId, true)
  return room_id
}

/** Stop following. Recorded so auto-follow for connections does not follow them again. */
export async function unfollowPublic(client: MatrixClient, userId: string): Promise<void> {
  socialReads.get(client)?.clear()
  await rememberUnfollowed(client, userId, true)
  const room = findPublicProfileRoom(client, userId)
  if (!room) {
    await refreshPublicFollowing(client, userId, false)
    return
  }
  await client.leave(room.roomId)
  await client.forget(room.roomId).catch(() => undefined)
  await refreshPublicFollowing(client, userId, false)
}

/** Failed auto-follows (no public profile, private, unreachable) wait this long before a retry. */
export const AUTO_FOLLOW_RETRY_MS = 30 * 60_000
/** At most this many joins per run, so a large backfill spreads over several runs. */
export const AUTO_FOLLOW_PER_RUN = 3

const autoFollowAttempts = new WeakMap<MatrixClient, Map<string, number>>()
const autoFollowRunning = new WeakSet<MatrixClient>()

export interface AutoFollowDeps {
  /** Connected user ids. Defaults to connections(client). */
  connected?: () => string[]
  /** Joins their public room. Defaults to followPublic without loading history. */
  follow?: (userId: string) => Promise<unknown>
  now?: () => number
}

/**
 * Being connected implies following someone's public posts. Joins the public profile room
 * of each connection we do not follow yet. Best-effort and idempotent: never throws, skips
 * people we unfollowed on purpose, blocked people and rooms already joined, retries a
 * failure only after AUTO_FOLLOW_RETRY_MS, and joins at most AUTO_FOLLOW_PER_RUN per call.
 * Call on start and whenever rooms change; that also backfills existing connections.
 * Resolves with the user ids newly followed.
 */
export async function autoFollowConnections(
  client: MatrixClient,
  deps: AutoFollowDeps = {},
): Promise<string[]> {
  if (autoFollowRunning.has(client)) return []
  autoFollowRunning.add(client)
  const now = deps.now ?? Date.now
  const followed: string[] = []
  try {
    const me = client.getUserId()
    const optedOut = unfollowedPublic(client)
    const tried = autoFollowAttempts.get(client) ?? new Map<string, number>()
    autoFollowAttempts.set(client, tried)
    const connected = deps.connected?.() ?? connections(client).map((c) => c.userId)
    const follow =
      deps.follow ?? ((userId: string) => followPublic(client, userId, { history: false }))
    let budget = AUTO_FOLLOW_PER_RUN
    for (const userId of new Set(connected)) {
      if (budget <= 0) break
      if (!userId || userId === me || optedOut.has(userId) || client.isUserIgnored(userId)) continue
      if (findPublicProfileRoom(client, userId)?.getMyMembership() === KnownMembership.Join)
        continue
      const last = tried.get(userId)
      if (last !== undefined && now() - last < AUTO_FOLLOW_RETRY_MS) continue
      tried.set(userId, now())
      budget--
      try {
        await follow(userId)
        followed.push(userId)
      } catch {
        // No public profile, switched off, or they blocked us. The connection is unaffected.
      }
    }
  } catch {
    // Best-effort by contract.
  } finally {
    autoFollowRunning.delete(client)
  }
  return followed
}

/** Public social lists are opt-in; private connections are never included. */
export const PUBLIC_SOCIAL_EVENT = 'au.heard.public_social'
const socialContent = z.object({
  version: z.literal(1),
  visible: z.boolean(),
  following: z.array(z.string().regex(/^@[^\s:]+:[^\s]+$/)).max(10000),
})
export interface ProfilePerson {
  userId: string
  name: string
  avatarUrl: string | null
}
export function followedPeople(client: MatrixClient): ProfilePerson[] {
  const me = client.getUserId()
  const optedOut = unfollowedPublic(client)
  return Array.from(
    new Map(
      client.getRooms().flatMap((room) => {
        const owner = profileOwner(room)
        if (
          !owner ||
          owner === me ||
          room.getMyMembership() !== 'join' ||
          !isPublicProfileRoomOf(room, owner) ||
          optedOut.has(owner) ||
          client.isUserIgnored(owner)
        )
          return []
        const member = room.getMember(owner)
        return [
          [
            owner,
            {
              userId: owner,
              name: member?.name ?? localpart(owner),
              avatarUrl: member?.getMxcAvatarUrl() ?? null,
            },
          ] as const,
        ]
      }),
    ).values(),
  )
}

export async function setPublicSocialLists(client: MatrixClient, visible: boolean): Promise<void> {
  socialReads.get(client)?.clear()
  const roomId = visible
    ? await ensurePublicProfileRoom(client)
    : getPublicProfileRoom(client)?.roomId
  if (!roomId) return
  await client.sendStateEvent(
    roomId,
    PUBLIC_SOCIAL_EVENT as never,
    {
      version: 1,
      visible,
      following: visible ? followedPeople(client).map((person) => person.userId) : [],
    } as never,
    '',
  )
  socialReads.get(client)?.clear()
}

async function refreshPublicFollowing(
  client: MatrixClient,
  userId: string,
  following: boolean,
): Promise<void> {
  const room = getPublicProfileRoom(client)
  if (!room) return
  const current = await client.getStateEvent(room.roomId, PUBLIC_SOCIAL_EVENT, '').catch(() => null)
  const parsed = socialContent.safeParse(current)
  if (!parsed.success || !parsed.data.visible) return
  const ids = new Set(parsed.data.following.filter((id) => !client.isUserIgnored(id)))
  if (following) ids.add(userId)
  else ids.delete(userId)
  await client.sendStateEvent(
    room.roomId,
    PUBLIC_SOCIAL_EVENT as never,
    { version: 1, visible: true, following: [...ids] } as never,
    '',
  )
  socialReads.get(client)?.clear()
}

type SocialLists = { visible: boolean; following: ProfilePerson[]; followers: ProfilePerson[] }
type SocialRead = { expires: number; work: Promise<SocialLists> }
const socialReads = new WeakMap<MatrixClient, Map<string, SocialRead>>()
function socialReadsFor(client: MatrixClient) {
  let reads = socialReads.get(client)
  if (!reads) {
    reads = new Map<string, SocialRead>()
    socialReads.set(client, reads)
    const current = reads
    client.on(RoomStateEvent.Events, (event) => {
      if (
        [
          PUBLIC_SOCIAL_EVENT,
          HEARD_GROUP_EVENT_TYPE,
          EventType.RoomJoinRules,
          EventType.RoomMember,
        ].includes(event.getType())
      )
        current.clear()
    })
    client.on(ClientEvent.AccountData, () => current.clear())
  }
  return reads
}

/** Share concurrent/repeated reads; sync changes and local actions invalidate the short-lived copy. */
export async function profileSocialLists(
  client: MatrixClient,
  userId: string,
): Promise<SocialLists> {
  const reads = socialReadsFor(client)
  let entry = reads.get(userId)
  if (!entry || entry.expires <= Date.now()) {
    entry = { expires: Date.now() + 30_000, work: readProfileSocialLists(client, userId) }
    reads.set(userId, entry)
    if (reads.size > 100) reads.delete(reads.keys().next().value!)
  }
  try {
    const value = await entry.work
    if (!value.visible && userId !== client.getUserId() && reads.get(userId) === entry)
      reads.delete(userId)
    return {
      ...value,
      following:
        userId === client.getUserId()
          ? followedPeople(client)
          : value.following.filter((p) => !client.isUserIgnored(p.userId)),
      followers: value.followers.filter((p) => !client.isUserIgnored(p.userId)),
    }
  } catch (error) {
    if (reads.get(userId) === entry) reads.delete(userId)
    throw error
  }
}

/** Reads public membership only, and only exposes other people's lists when opted in. */
async function readProfileSocialLists(
  client: MatrixClient,
  userId: string,
): Promise<{
  visible: boolean
  following: ProfilePerson[]
  followers: ProfilePerson[]
}> {
  const self = userId === client.getUserId()
  let roomId: string
  try {
    roomId = (await client.getRoomIdForAlias(publicAliasFor(userId))).room_id
  } catch (error) {
    if ((error as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw error
    return { visible: false, following: self ? followedPeople(client) : [], followers: [] }
  }
  let state: Awaited<ReturnType<MatrixClient['roomState']>>
  try {
    state = await client.roomState(roomId)
  } catch (error) {
    if (!self && (error as { errcode?: string }).errcode === 'M_FORBIDDEN')
      return { visible: false, following: [], followers: [] }
    throw error
  }
  const group = state.find(
    (event) => event.type === HEARD_GROUP_EVENT_TYPE && event.state_key === '',
  )
  const rule = state.find(
    (event) => event.type === EventType.RoomJoinRules && event.state_key === '',
  )
  const social = state.find(
    (event) =>
      event.type === PUBLIC_SOCIAL_EVENT && event.state_key === '' && event.sender === userId,
  )
  const parsed = socialContent.safeParse(social?.content)
  const visible = parsed.success && parsed.data.visible
  if (
    group?.sender !== userId ||
    group?.content?.kind !== 'profile' ||
    group.content.audience !== 'everyone' ||
    (!self && (rule?.content?.join_rule !== 'public' || !visible))
  ) {
    return { visible: false, following: [], followers: [] }
  }
  const members = state.filter(
    (event) => event.type === EventType.RoomMember && event.content.membership === 'join',
  )
  const membersById = new Map(members.map((event) => [event.state_key, event]))
  const person = (id: string): ProfilePerson => {
    const member = membersById.get(id)
    return {
      userId: id,
      name:
        typeof member?.content.displayname === 'string'
          ? member.content.displayname
          : localpart(id),
      avatarUrl: typeof member?.content.avatar_url === 'string' ? member.content.avatar_url : null,
    }
  }
  const following = parsed.success ? parsed.data.following : []
  const ids = Array.isArray(following)
    ? following.filter((id): id is string => typeof id === 'string' && /^@[^\s:]+:[^\s]+$/.test(id))
    : []
  return {
    visible,
    following: self
      ? followedPeople(client)
      : [...new Set(ids)].filter((id) => id !== userId && !client.isUserIgnored(id)).map(person),
    followers: members
      .filter((event) => event.state_key !== userId && !client.isUserIgnored(event.state_key))
      .map((event) => person(event.state_key)),
  }
}
