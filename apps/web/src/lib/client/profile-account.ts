import {
  type HeardClient,
  profileOwner,
  heardGroupState,
  isAgentUserId,
  getProfileRoom,
  ensurePublicProfileRoom,
  setProfilePublic,
} from '@heard/core'
import { ACCOUNT_TYPE_EVENT, readAccountType, type DeclaredAccountType } from '../account-type'

type MatrixClient = HeardClient['matrix']
type Room = NonNullable<ReturnType<MatrixClient['getRoom']>>

// Apply an existing disclosure before making a newly created room public.
export async function setProfileVisibility(client: MatrixClient, enabled: boolean, name?: string) {
  if (enabled && !isAgentUserId(client.getUserId() ?? '')) {
    const privateRoom = getProfileRoom(client)
    if (privateRoom) {
      const room = await ensurePublicProfileRoom(client, name)
      await saveAccountType(client, room, profileAccountType(privateRoom))
    }
  }
  await setProfilePublic(client, enabled, name)
}

export function profileAccountType(room: Room | null) {
  const event = room?.currentState.getStateEvents(ACCOUNT_TYPE_EVENT, '')
  if (
    !room ||
    !event ||
    heardGroupState(room)?.kind !== 'profile' ||
    event.getSender() !== profileOwner(room)
  )
    return
  return readAccountType(event.getContent().kind)
}

export async function saveAccountType(
  client: MatrixClient,
  id: string,
  kind?: DeclaredAccountType,
) {
  const room = client.getRoom(id)
  const owner = client.getUserId()
  if (
    !owner ||
    isAgentUserId(owner) ||
    !room ||
    heardGroupState(room)?.kind !== 'profile' ||
    profileOwner(room) !== owner ||
    kind !== readAccountType(kind)
  )
    throw Error('Invalid account type or profile owner')
  if (profileAccountType(room) !== kind)
    await client.sendStateEvent(
      id,
      ACCOUNT_TYPE_EVENT as never,
      { kind: kind ?? 'person' } as never,
      '',
    )
}

export function localAccountTypes(client: MatrixClient) {
  const result = new Map<string, DeclaredAccountType | undefined>()
  for (const room of client.getRooms()) {
    if (heardGroupState(room)?.kind !== 'profile') continue
    const owner = profileOwner(room)
    if (owner) result.set(owner, profileAccountType(room) ?? result.get(owner))
  }
  return result
}

export function watchAccountTypes(client: MatrixClient, update: () => void) {
  const change = (event: { getType(): string }) => {
    if (event.getType() === ACCOUNT_TYPE_EVENT) update()
  }
  const matrix = client as unknown as {
    on(name: string, listener: (...args: never[]) => void): void
    off(name: string, listener: (...args: never[]) => void): void
  }
  matrix.on('RoomState.events', change)
  matrix.on('Room', update)
  matrix.on('deleteRoom', update)
  return () => {
    matrix.off('RoomState.events', change)
    matrix.off('Room', update)
    matrix.off('deleteRoom', update)
  }
}
