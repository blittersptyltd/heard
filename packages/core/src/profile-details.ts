import { z } from 'zod'
import {
  RoomStateEvent,
  RoomEvent,
  MatrixEventEvent,
  type MatrixClient,
  type MatrixEvent,
} from 'matrix-js-sdk'
import { agentMarkOf } from './agents.js'
import { profileOwner } from './connections.js'
import { heardGroupState } from './heard-rooms.js'
import { HEARD_POST_EVENT_TYPE } from './constants.js'
import { profileVideoSchema } from './posts.js'

export const PROFILE_DETAILS_EVENT = 'au.heard.profile_details'
export const PROFILE_DETAILS_POINTER = 'au.heard.profile_details_pointer'
const recoveryRequests = new WeakMap<MatrixClient, Map<string, number>>()
// Device/session scoped; never persist decrypted introductions or share them across clients.
type DetailsRead = { id: string; expires: number; work: Promise<MatrixEvent> }
const detailsReads = new WeakMap<MatrixClient, Map<string, DetailsRead>>()
function readsFor(client: MatrixClient): Map<string, DetailsRead> {
  let reads = detailsReads.get(client)
  if (!reads) {
    reads = new Map()
    detailsReads.set(client, reads)
    const current = reads
    client.on(RoomEvent.Redaction, (event, room) => {
      current.delete(room?.roomId ?? event.getRoomId() ?? '')
    })
    client.on(RoomStateEvent.Events, (event) => {
      if (event.getType() === PROFILE_DETAILS_POINTER) current.delete(event.getRoomId() ?? '')
    })
  }
  return reads
}

async function introductionEvent(client: MatrixClient, roomId: string, id: string, fresh: boolean) {
  const reads = readsFor(client)
  const previous = reads.get(roomId)
  if (!fresh && previous?.id === id && previous.expires > Date.now()) return previous.work
  async function read() {
    const event = client.getEventMapper()({
      ...(await client.fetchRoomEvent(roomId, id)),
      room_id: roomId,
    })
    await client.decryptEventIfNeeded(event)
    return event
  }
  const entry = { id, expires: Date.now() + 60_000, work: read() }
  reads.set(roomId, entry)
  // Bound memory even when someone browses many profiles in one tab.
  if (reads.size > 100) reads.delete(reads.keys().next().value!)
  try {
    const event = await entry.work
    if (event.isDecryptionFailure() && reads.get(roomId) === entry) reads.delete(roomId)
    return event
  } catch (error) {
    if (reads.get(roomId) === entry) reads.delete(roomId)
    throw error
  }
}

export const profileDetailsSchema = z
  .object({
    version: z.literal(1),
    bio: z.string().trim().max(500),
    intro: profileVideoSchema.nullable().default(null),
  })
  .superRefine((value, ctx) => {
    if (value.intro && value.intro.info.duration > 60_000)
      ctx.addIssue({ code: 'custom', message: 'Introduction must be under one minute.' })
  })
export type ProfileDetails = z.infer<typeof profileDetailsSchema>
export const EMPTY_PROFILE_DETAILS: ProfileDetails = {
  version: 1,
  bio: '',
  intro: null,
}

function validateAudience(details: ProfileDetails, encrypted: boolean): void {
  for (const media of [details.intro]) {
    if (!media) continue
    for (const file of [media, media.thumbnail]) {
      if (file && (encrypted ? !file.file || !!file.url : !!file.file || !file.url))
        throw new Error('heard: profile media audience mismatch')
    }
  }
}

/** Only the opaque event id lives in state. Private descriptions and media keys are encrypted. */
export async function saveProfileDetails(
  client: MatrixClient,
  roomId: string,
  input: ProfileDetails,
  publishBioUpdate = true,
): Promise<void> {
  const room = client.getRoom(roomId)
  if (
    !room ||
    heardGroupState(room)?.kind !== 'profile' ||
    profileOwner(room) !== client.getUserId()
  )
    throw new Error('heard: only the profile owner can edit this introduction')
  const details = profileDetailsSchema.parse(input)
  validateAudience(details, room.hasEncryptionStateEvent())
  const previous = await loadProfileDetails(client, roomId)
  const previousId =
    room.currentState.getStateEvents(PROFILE_DETAILS_POINTER, '')?.getContent()?.event_id ?? ''
  const { event_id } = await client.sendEvent(
    roomId,
    PROFILE_DETAILS_EVENT as never,
    details as never,
  )
  if (publishBioUpdate && details.bio && details.bio !== previous.bio) {
    // A stable transaction id makes retries safe if posting succeeds but updating the pointer fails.
    const digest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([roomId, previousId, details.bio])),
    )
    const transactionId =
      'bio-' +
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const alreadyPosted = room
      .getLiveTimeline()
      .getEvents()
      .some(
        (event) =>
          event.getSender() === client.getUserId() &&
          event.getType() === HEARD_POST_EVENT_TYPE &&
          event.getContent()['au.heard.bio_update_id'] === transactionId,
      )
    if (!alreadyPosted)
      await client.sendEvent(
        roomId,
        HEARD_POST_EVENT_TYPE as never,
        {
          version: 1,
          'au.heard.bio_update_id': transactionId,
          body: `Updated my bio\n\n${details.bio}`,
        } as never,
        transactionId,
      )
  }
  await client.sendStateEvent(roomId, PROFILE_DETAILS_POINTER as never, { event_id } as never, '')
}

/** This device has no key for the encrypted introduction (yet). Retrying alone will not help. */
export class ProfileDetailsKeyMissingError extends Error {
  constructor() {
    super('heard: introduction could not be decrypted')
    this.name = 'ProfileDetailsKeyMissingError'
  }
}

export async function loadProfileDetails(
  client: MatrixClient,
  roomId: string,
  options: { fresh?: boolean } = {},
): Promise<ProfileDetails> {
  const room = client.getRoom(roomId)
  if (!room || heardGroupState(room)?.kind !== 'profile') return EMPTY_PROFILE_DETAILS
  const freshPointer = options.fresh
    ? (await client.roomState(roomId)).find(
        (event) => event.type === PROFILE_DETAILS_POINTER && event.state_key === '',
      )
    : undefined
  const pointer = options.fresh
    ? freshPointer
      ? client.getEventMapper()({ ...freshPointer, room_id: roomId })
      : null
    : room.currentState.getStateEvents(PROFILE_DETAILS_POINTER, '')
  if (!pointer || pointer.getSender() !== profileOwner(room)) return EMPTY_PROFILE_DETAILS
  const id = z.string().startsWith('$').safeParse(pointer.getContent()?.event_id)
  if (!id.success) return EMPTY_PROFILE_DETAILS
  const event = await introductionEvent(client, roomId, id.data, !!options.fresh)
  if (event.isDecryptionFailure()) {
    // An agent can re-encrypt its current introduction for its manager's new devices.
    // The request contains no biography or keys and is never a model/chat message.
    const owner = profileOwner(room)
    const managed =
      owner &&
      client
        .getRooms()
        .some(
          (joined) =>
            joined.getMyMembership() === 'join' &&
            agentMarkOf(joined, owner)?.owner === client.getUserId(),
        )
    if (managed && room.getMyMembership() === 'join' && room.hasEncryptionStateEvent()) {
      let attempts = recoveryRequests.get(client)
      if (!attempts) {
        attempts = new Map()
        recoveryRequests.set(client, attempts)
      }
      const now = Date.now()
      if (now - (attempts.get(roomId) ?? 0) >= 60_000) {
        attempts.set(roomId, now)
        try {
          await client.sendEvent(
            roomId,
            'au.heard.profile_details_request' as never,
            {
              version: 1,
              event_id: id.data,
            } as never,
          )
        } catch {
          // Keep the missing-key state; reconnecting/reopening can retry later.
        }
      }
    }
    throw new ProfileDetailsKeyMissingError()
  }
  if (
    event.isRedacted() ||
    event.getType() !== PROFILE_DETAILS_EVENT ||
    event.getSender() !== profileOwner(room)
  )
    return EMPTY_PROFILE_DETAILS
  if (room.hasEncryptionStateEvent() && !event.isEncrypted()) return EMPTY_PROFILE_DETAILS
  const details = profileDetailsSchema.parse(event.getContent())
  validateAudience(details, room.hasEncryptionStateEvent())
  return details
}

/** Profile state updates can arrive after the encrypted timeline event. */
export function watchProfileDetailsPointer(
  client: MatrixClient,
  roomId: string,
  onChange: () => void,
): () => void {
  const onPointer = (event: MatrixEvent) => {
    if (event.getRoomId() === roomId && event.getType() === PROFILE_DETAILS_POINTER) onChange()
  }
  const onDetails = (event: MatrixEvent) => {
    if (event.getRoomId() !== roomId) return
    const id = client
      .getRoom(roomId)
      ?.currentState.getStateEvents(PROFILE_DETAILS_POINTER, '')
      ?.getContent()?.event_id
    if (event.getId() === id || event.getAssociatedId() === id) onChange()
  }
  client.on(RoomStateEvent.Events, onPointer)
  client.on(RoomEvent.Timeline, onDetails)
  client.on(MatrixEventEvent.Decrypted, onDetails)
  client.on(RoomEvent.Redaction, onDetails)
  return () => {
    client.off(RoomStateEvent.Events, onPointer)
    client.off(RoomEvent.Timeline, onDetails)
    client.off(MatrixEventEvent.Decrypted, onDetails)
    client.off(RoomEvent.Redaction, onDetails)
  }
}
