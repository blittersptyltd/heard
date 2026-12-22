import {
  EventType,
  KnownMembership,
  RoomStateEvent,
  type MatrixClient,
  type MatrixEvent,
  type RoomMember,
} from 'matrix-js-sdk'
import { isProfileRoomOf } from './heard-rooms.js'

/**
 * Shares the room's past message keys with a person we just invited, so they can
 * read what was said before they arrived (MSC4268 room key bundles). Their client
 * imports the bundle when it joins from the invite. Best effort: this device must
 * be cross-signed for the other side to trust the bundle, and the API may be
 * missing on older SDKs.
 */
export async function shareHistoryWith(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<boolean> {
  const crypto = client.getCrypto() as
    { shareRoomHistoryWithUser?: (roomId: string, userId: string) => Promise<void> } | undefined
  if (!crypto?.shareRoomHistoryWithUser) return false
  try {
    await crypto.shareRoomHistoryWithUser(roomId, userId)
    return true
  } catch {
    return false
  }
}

// Sync and connection reconciliation can see the same join. Deduplicate by
// membership event so a later rejoin (or a failed share) can try again.
const sharedJoins = new WeakSet<MatrixEvent>()
export async function shareJoinedProfileHistory(
  client: MatrixClient,
  roomId: string,
  userId: string,
) {
  const room = client.getRoom(roomId)
  const me = client.getUserId()
  const member = room?.getMember(userId)
  const join = member?.events.member
  if (
    !room ||
    !me ||
    me === userId ||
    client.isUserIgnored(userId) ||
    !isProfileRoomOf(room, me) ||
    room.getMyMembership() !== KnownMembership.Join ||
    member?.membership !== KnownMembership.Join ||
    !join ||
    sharedJoins.has(join) ||
    !room.currentState.getStateEvents(EventType.RoomEncryption, '') ||
    room.currentState.getStateEvents(EventType.RoomHistoryVisibility, '')?.getContent()
      .history_visibility !== 'shared'
  )
    return
  sharedJoins.add(join)
  if (!(await shareHistoryWith(client, roomId, userId))) sharedJoins.delete(join)
}

/**
 * Belt and braces for late joiners: whenever someone joins a room we created or
 * administer, share the room's history keys with them once. The invite-time share
 * can race a fast join; a bundle that arrives shortly after joining is still accepted.
 */
export function shareHistoryOnJoin(client: MatrixClient): () => void {
  const done = new Set<string>()
  const me = client.getUserId()
  const onMembers = (event: MatrixEvent, _state: unknown, member: RoomMember): void => {
    if (!me || member.userId === me || member.membership !== KnownMembership.Join) return
    const roomId = member.roomId
    const room = client.getRoom(roomId)
    if (!room || room.getMyMembership() !== KnownMembership.Join) return
    if (isProfileRoomOf(room, me)) {
      void shareJoinedProfileHistory(client, roomId, member.userId)
      return
    }
    // The creator's implicit v12 power is absent from m.room.power_levels.users.
    const mine = room.getMember(me)?.powerLevel ?? 0
    if (mine < 50) return
    const key = `${roomId}|${member.userId}`
    if (done.has(key)) return
    done.add(key)
    void shareHistoryWith(client, roomId, member.userId)
  }
  client.on(RoomStateEvent.Members, onMembers)
  return () => client.off(RoomStateEvent.Members, onMembers)
}

/**
 * Open-group joins have no inviter, so the SDK does not automatically import a
 * history bundle. Accept only the creator's cross-signed bundle, after joining
 * an encrypted shared room. The SDK verifies and decrypts it locally.
 */
export async function acceptGroupHistory(client: MatrixClient, roomId: string): Promise<boolean> {
  const room = client.getRoom(roomId)
  if (!room || room.getMyMembership() !== KnownMembership.Join) return false
  const group = room.currentState.getStateEvents('au.heard.group', '')?.getContent()
  if (group?.kind !== 'shared' || !room.currentState.getStateEvents(EventType.RoomEncryption, ''))
    return false
  const creator = room.currentState.getStateEvents(EventType.RoomCreate, '')?.getSender()
  if (!creator || creator === client.getUserId()) return false
  const crypto = client.getCrypto() as
    { maybeAcceptKeyBundle?: (roomId: string, sender: string) => Promise<boolean> } | undefined
  if (!crypto?.maybeAcceptKeyBundle) return false
  try {
    return await crypto.maybeAcceptKeyBundle(roomId, creator)
  } catch {
    return false
  }
}

/**
 * A new device may resume an already-joined connection without seeing the original
 * invite. Retry its owner's history bundle explicitly, using the SDK's signature
 * checks. This never joins a room or grants access to another account.
 */
export async function acceptProfileHistory(client: MatrixClient, roomId: string): Promise<boolean> {
  const room = client.getRoom(roomId)
  const owner = room?.currentState.getStateEvents(EventType.RoomCreate, '')?.getSender()
  if (
    !room ||
    !owner ||
    owner === client.getUserId() ||
    client.isUserIgnored(owner) ||
    room.getMyMembership() !== KnownMembership.Join ||
    !isProfileRoomOf(room, owner) ||
    !room.currentState.getStateEvents(EventType.RoomEncryption, '')
  )
    return false
  const crypto = client.getCrypto() as
    { maybeAcceptKeyBundle?: (roomId: string, sender: string) => Promise<boolean> } | undefined
  if (!crypto?.maybeAcceptKeyBundle) return false
  return crypto.maybeAcceptKeyBundle(roomId, owner)
}
