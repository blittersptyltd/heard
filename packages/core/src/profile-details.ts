import { z } from 'zod'
import type { MatrixClient } from 'matrix-js-sdk'
import { profileOwner } from './connections.js'
import { heardGroupState } from './heard-rooms.js'
import { HEARD_POST_EVENT_TYPE } from './constants.js'
import { profileVideoSchema } from './posts.js'

export const PROFILE_DETAILS_EVENT = 'au.heard.profile_details'
export const PROFILE_DETAILS_POINTER = 'au.heard.profile_details_pointer'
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
  const event = client.getEventMapper()({
    ...(await client.fetchRoomEvent(roomId, id.data)),
    room_id: roomId,
  })
  await client.decryptEventIfNeeded(event)
  if (event.isDecryptionFailure()) throw new ProfileDetailsKeyMissingError()
  if (event.getType() !== PROFILE_DETAILS_EVENT || event.getSender() !== profileOwner(room))
    return EMPTY_PROFILE_DETAILS
  if (room.hasEncryptionStateEvent() && !event.isEncrypted()) return EMPTY_PROFILE_DETAILS
  const details = profileDetailsSchema.parse(event.getContent())
  validateAudience(details, room.hasEncryptionStateEvent())
  return details
}
