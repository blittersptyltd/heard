import {
  EventType,
  KnownMembership,
  Preset,
  Visibility,
  type MatrixClient,
  type Room,
} from 'matrix-js-sdk'
import { HEARD_GROUP_EVENT_TYPE, MEGOLM_ALGORITHM } from './constants.js'
import { heardGroupState, waitForRoom, type HeardGroupState } from './heard-rooms.js'

export const DIRECT_ACCOUNT_DATA = EventType.Direct
const acceptingConnectedInvites = new WeakSet<MatrixClient>()

function directMap(client: MatrixClient): Record<string, string[]> {
  return (client.getAccountData(DIRECT_ACCOUNT_DATA)?.getContent<Record<string, string[]>>() ??
    {}) as Record<string, string[]>
}

/** Existing DM room with this person, if any. Prefers m.direct, falls back to a scan. */
export function findDm(client: MatrixClient, userId: string): Room | null {
  for (const roomId of directMap(client)[userId] ?? []) {
    const room = client.getRoom(roomId)
    if (room && room.getMyMembership() === KnownMembership.Join) return room
  }
  return (
    client.getRooms().find((room) => {
      if (heardGroupState(room)?.kind !== 'dm') return false
      if (room.getMyMembership() !== KnownMembership.Join) return false
      const members = room
        .getMembers()
        .filter(
          (m) => m.membership === KnownMembership.Join || m.membership === KnownMembership.Invite,
        )
      return members.length === 2 && members.some((m) => m.userId === userId)
    }) ?? null
  )
}

/** All DM rooms we are in, most recent activity first. */
export function dms(client: MatrixClient): Room[] {
  return client
    .getRooms()
    .filter(
      (room) =>
        room.getMyMembership() === KnownMembership.Join && heardGroupState(room)?.kind === 'dm',
    )
    .sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp())
}

/** The other person in a DM room. */
export function dmPartner(client: MatrixClient, room: Room): string | null {
  const me = client.getUserId()
  return (
    room.getMembers().find((m) => m.userId !== me && m.membership !== KnownMembership.Leave)
      ?.userId ?? null
  )
}

/** Existing DM or a new encrypted one, flagged direct on both sides. */
export async function ensureDm(client: MatrixClient, userId: string): Promise<string> {
  const existing = findDm(client, userId)
  if (existing) return existing.roomId
  const state: HeardGroupState = { kind: 'dm', version: 1, allowAgents: true }
  const { room_id } = await client.createRoom({
    visibility: Visibility.Private,
    preset: Preset.TrustedPrivateChat,
    is_direct: true,
    invite: [userId],
    initial_state: [
      { type: EventType.RoomEncryption, state_key: '', content: { algorithm: MEGOLM_ALGORITHM } },
      { type: HEARD_GROUP_EVENT_TYPE, state_key: '', content: state },
    ],
  })
  const map = directMap(client)
  map[userId] = [...new Set([...(map[userId] ?? []), room_id])]
  await client.setAccountData(DIRECT_ACCOUNT_DATA, map)
  await waitForRoom(client, room_id)
  return room_id
}

/** Accept a DM invite and record it as direct for us too. */
export async function acceptDm(client: MatrixClient, roomId: string): Promise<void> {
  await client.joinRoom(roomId)
  const room = await waitForRoom(client, roomId)
  const partner = dmPartner(client, room)
  if (!partner) return
  const map = directMap(client)
  map[partner] = [...new Set([...(map[partner] ?? []), roomId])]
  await client.setAccountData(DIRECT_ACCOUNT_DATA, map)
}

/** Accept pending direct-message rooms only from people whose connection is already approved. */
export async function acceptConnectedDmInvites(
  client: MatrixClient,
  isConnected: (userId: string) => boolean,
): Promise<string[]> {
  if (acceptingConnectedInvites.has(client)) return []
  acceptingConnectedInvites.add(client)
  const joined: string[] = []
  try {
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== KnownMembership.Invite) continue
      const inviter = room.getDMInviter()
      if (!inviter || client.isUserIgnored(inviter) || !isConnected(inviter)) continue
      await acceptDm(client, room.roomId)
      joined.push(room.roomId)
    }
    return joined
  } finally {
    acceptingConnectedInvites.delete(client)
  }
}
