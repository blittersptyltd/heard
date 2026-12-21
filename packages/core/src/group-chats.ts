import type { HeardMessage } from './client.js'
import {
  EventType,
  KnownMembership,
  Preset,
  Visibility,
  type MatrixClient,
  type Room,
} from 'matrix-js-sdk'
import { z } from 'zod'
import { HEARD_GROUP_EVENT_TYPE, MEGOLM_ALGORITHM } from './constants.js'
import { heardGroupState, waitForRoom, type HeardGroupState } from './heard-rooms.js'
import { ADMIN_POWER_LEVEL } from './groups.js'
import { MAX_AGENTS_PER_GROUP, isAgentUserId } from './agents.js'
import { timelineWithPending } from './timeline.js'
import { markConversationRead, unreadConversationMessages } from './conversation-unread.js'

/**
 * Group chats live in Messages. They are ordinary encrypted shared rooms (kind `shared`), so agents,
 * the agent cap, room modes and history sharing all follow the existing group rules. What marks a
 * room as a chat rather than a Groups-area group is this key in its `m.room.create` content: it is
 * fixed at creation (no one can switch it later) and the create event is part of the stripped state
 * every invitee sees, so an invitation can be routed to Messages before joining.
 */
export const GROUP_CHAT_CREATE_KEY = 'au.heard.chat'

/** A group chat needs a name and at least this many people besides the creator. */
export const GROUP_CHAT_MIN_MEMBERS = 1
export const GROUP_CHAT_NAME_MAX = 64

export class GroupChatAgentLimitError extends Error {
  constructor() {
    super(`A group can have up to ${MAX_AGENTS_PER_GROUP} AI agents.`)
    this.name = 'GroupChatAgentLimitError'
  }
}

function createContent(room: Room): Record<string, unknown> {
  return room.currentState.getStateEvents(EventType.RoomCreate, '')?.getContent() ?? {}
}

/** True for a Messages group chat, joined or only invited (stripped state). */
export function isGroupChat(room: Room): boolean {
  if (createContent(room)[GROUP_CHAT_CREATE_KEY] !== true) return false
  // Invitations may not carry the custom heard state; once joined it must say `shared`.
  const state = heardGroupState(room)
  return state === null
    ? room.getMyMembership() === KnownMembership.Invite
    : state.kind === 'shared'
}

/** Group chats we are in, most recent activity first. */
export function groupChats(client: MatrixClient): Room[] {
  return client
    .getRooms()
    .filter((room) => room.getMyMembership() === KnownMembership.Join && isGroupChat(room))
    .sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp())
}

export const groupChatInput = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Give the group a name.')
      .max(GROUP_CHAT_NAME_MAX, `Keep the name to ${GROUP_CHAT_NAME_MAX} characters.`),
    members: z
      .array(z.string().regex(/^@[^:\s]+:.+$/))
      .transform((ids) => [...new Set(ids)])
      .refine((ids) => ids.length >= GROUP_CHAT_MIN_MEMBERS, 'Choose at least one person.'),
    avatarMxc: z
      .string()
      .regex(/^mxc:\/\/[^/]+\/.+$/)
      .nullable()
      .default(null),
  })
  .strict()
export type GroupChatInput = z.input<typeof groupChatInput>

/** How many of these accounts count toward the group agent cap. */
export function agentCount(userIds: readonly string[]): number {
  return userIds.filter(isAgentUserId).length
}

/**
 * Creates an encrypted group chat and invites everyone in one request. Same room shape as a
 * herd (encrypted like a private herd: megolm, shared history, members may chat and invite, admins manage) but
 * invite-only with no link alias, so the only way in is an invitation from a member.
 */
export async function createGroupChat(
  client: MatrixClient,
  input: GroupChatInput,
): Promise<string> {
  const userId = client.getUserId()
  if (!userId) throw new Error('heard: no user id')
  const { name, members, avatarMxc } = groupChatInput.parse(input)
  const invite = members.filter((id) => id !== userId)
  if (invite.length < GROUP_CHAT_MIN_MEMBERS) throw new Error('Choose at least one person.')
  if (agentCount(invite) > MAX_AGENTS_PER_GROUP) throw new GroupChatAgentLimitError()
  const state: HeardGroupState = { kind: 'shared', version: 1, allowAgents: true }
  const { room_id } = await client.createRoom({
    name,
    visibility: Visibility.Private,
    preset: Preset.PrivateChat,
    invite,
    creation_content: { [GROUP_CHAT_CREATE_KEY]: true },
    initial_state: [
      { type: EventType.RoomEncryption, state_key: '', content: { algorithm: MEGOLM_ALGORITHM } },
      { type: HEARD_GROUP_EVENT_TYPE, state_key: '', content: state },
      {
        type: EventType.RoomHistoryVisibility,
        state_key: '',
        content: { history_visibility: 'shared' },
      },
      { type: EventType.RoomJoinRules, state_key: '', content: { join_rule: 'invite' } },
      ...(avatarMxc
        ? [{ type: EventType.RoomAvatar, state_key: '', content: { url: avatarMxc } }]
        : []),
    ],
    power_level_content_override: {
      // Let Matrix assign creator power. Room v12 forbids creators in the users map.
      users_default: 0,
      events_default: 0,
      state_default: ADMIN_POWER_LEVEL,
      invite: 0,
      kick: ADMIN_POWER_LEVEL,
      ban: ADMIN_POWER_LEVEL,
      redact: ADMIN_POWER_LEVEL,
      events: {
        [EventType.RoomName]: ADMIN_POWER_LEVEL,
        [EventType.RoomAvatar]: ADMIN_POWER_LEVEL,
        [EventType.RoomMessage]: 0,
        [EventType.Reaction]: 0,
      },
    },
  })
  await waitForRoom(client, room_id)
  return room_id
}

/** Who invited us to a room, from our member event. */
export function inviterOf(room: Room, userId: string): string | null {
  return room.getMember(userId)?.events.member?.getSender() ?? null
}

/** Joins a group chat invitation. The room must still be a heard group chat once joined. */
export async function acceptGroupChat(client: MatrixClient, roomId: string): Promise<void> {
  await client.joinRoom(roomId)
  const room = await waitForRoom(client, roomId)
  if (!isGroupChat(room)) {
    await client.leave(roomId).catch(() => undefined)
    throw new Error('heard: not a group chat')
  }
}

const accepting = new WeakSet<MatrixClient>()

/** Joins pending group chat invitations from people whose connection is already approved. */
export async function acceptConnectedGroupChatInvites(
  client: MatrixClient,
  isConnected: (userId: string) => boolean,
): Promise<string[]> {
  if (accepting.has(client)) return []
  accepting.add(client)
  const me = client.getUserId() ?? ''
  const joined: string[] = []
  try {
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== KnownMembership.Invite || !isGroupChat(room)) continue
      const inviter = inviterOf(room, me)
      if (!inviter || client.isUserIgnored(inviter) || !isConnected(inviter)) continue
      try {
        await acceptGroupChat(client, room.roomId)
        joined.push(room.roomId)
      } catch {
        /* Left for Message requests; a later run retries. */
      }
    }
    return joined
  } finally {
    accepting.delete(client)
  }
}

/** Incoming messages after our read receipt, as for DMs. */
export function unreadGroupChatCount(
  client: MatrixClient,
  room: Room,
  messages?: readonly HeardMessage[],
): number {
  const userId = client.getUserId()
  if (!userId || room.getMyMembership() !== KnownMembership.Join || !isGroupChat(room)) return 0
  return unreadConversationMessages(client, room, messages)
}

/** Sends a read receipt for the latest decrypted incoming message in a group chat. */
export async function markGroupChatRead(
  client: MatrixClient,
  roomId: string,
  eventId: string,
): Promise<void> {
  const room = client.getRoom(roomId)
  if (!room || !isGroupChat(room)) throw new Error('heard: not a group chat')
  const event = timelineWithPending(room).find((event) => event.getId() === eventId)
  if (!event || event.getSender() === client.getUserId()) return
  await markConversationRead(client, room, event)
}

/** Unread incoming messages across every joined group chat. */
export function unreadGroupChatTotal(client: MatrixClient): number {
  return groupChats(client).reduce((count, room) => count + unreadGroupChatCount(client, room), 0)
}
