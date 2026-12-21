import { isPersonaUserId } from './agents.js'
import { heardGroupState } from './heard-rooms.js'
import { z } from 'zod'
import { EventStatus, EventType, type MatrixClient, type Room } from 'matrix-js-sdk'
import { uploadAttachment, type UploadInput, type Attachment } from './attachments.js'

export const MAX_MANAGEMENT_SOURCE_BYTES = 24 * 1024 * 1024
export class ManagementInputError extends Error {}
export const MAX_MANAGEMENT_IMAGES = 4
export const MAX_MANAGEMENT_IMAGE_BYTES = 5 * 1024 * 1024
const imageInfo = z.object({
  mimetype: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
  size: z.number().int().positive().max(MAX_MANAGEMENT_IMAGE_BYTES),
})
const encryptedImage = z.object({
  file: z.object({
    url: z.string().startsWith('mxc://'),
    v: z.literal('v2'),
    iv: z.string().min(1),
    hashes: z.object({ sha256: z.string().min(1) }),
    key: z.object({
      kty: z.literal('oct'),
      k: z.string().min(1),
      alg: z.literal('A256CTR'),
      ext: z.boolean(),
      key_ops: z.array(z.string()),
    }),
  }),
  info: imageInfo.extend({ w: z.number().optional(), h: z.number().optional() }),
})
const imagesSchema = z.array(encryptedImage).min(1).max(MAX_MANAGEMENT_IMAGES)
export function managementImages(content: Record<string, unknown>): Attachment[] | undefined {
  if (!Array.isArray(content.images)) return undefined
  const parsed = imagesSchema.safeParse(content.images)
  return parsed.success ? parsed.data : undefined
}
function privateManagementRoom(client: MatrixClient, roomId: string) {
  const room = client.getRoom(roomId)
  const metadata = room?.currentState.getStateEvents('au.heard.management', '')?.getContent()
  if (
    !room?.hasEncryptionStateEvent() ||
    metadata?.version !== 1 ||
    metadata.owner !== client.getUserId()
  )
    throw new Error('Images require your private management conversation.')
  return room
}
function socialRoom(client: MatrixClient, roomId: string, partner: string) {
  const room = client.getRoom(roomId)
  const members = room
    ?.getMembers()
    .filter((m) => m.membership === 'join' || m.membership === 'invite')
  if (
    !room?.hasEncryptionStateEvent() ||
    heardGroupState(room)?.kind !== 'dm' ||
    room.currentState.getStateEvents('au.heard.management', '') ||
    !isPersonaUserId(partner) ||
    partner === client.getUserId() ||
    members?.length !== 2 ||
    !members.some((m) => m.userId === partner) ||
    !members.some((m) => m.userId === client.getUserId() && m.membership === 'join')
  )
    throw new ManagementInputError('Photos require an encrypted Social Chat with this persona.')
  return room
}

export async function prepareSocialPhotos(
  client: MatrixClient,
  roomId: string,
  partner: string,
  body: string,
  inputs: UploadInput[],
) {
  const room = socialRoom(client, roomId, partner)
  if (!inputs.length || inputs.reduce((n, i) => n + i.blob.size, 0) > 16 * 1024 * 1024)
    throw new ManagementInputError('Choose photos totalling up to 16 MB.')
  return prepareMessage(client, room, body, inputs)
}

export async function prepareManagementMessage(
  client: MatrixClient,
  roomId: string,
  body: string,
  inputs: UploadInput[],
) {
  return prepareMessage(client, privateManagementRoom(client, roomId), body, inputs)
}

async function prepareMessage(
  client: MatrixClient,
  room: Room,
  body: string,
  inputs: UploadInput[],
) {
  const text = body.trim()
  if (text.length > 16_000)
    throw new ManagementInputError('Keep your message under 16,000 characters.')
  if (!text && !inputs.length) throw new ManagementInputError('Add a message or image.')
  if (inputs.length > MAX_MANAGEMENT_IMAGES)
    throw new ManagementInputError('Attach up to four images.')
  for (const [index, input] of inputs.entries()) {
    if (!imageInfo.safeParse({ mimetype: input.mimetype, size: input.blob.size }).success)
      throw new ManagementInputError(
        `Image ${index + 1} could not be prepared within the 5 MB image limit. Remove it and choose a smaller PNG, JPEG, GIF or WebP image.`,
      )
  }
  const images: Attachment[] = []
  for (const input of inputs) images.push(await uploadAttachment(client, room, input))
  return {
    msgtype: 'm.text' as const,
    // Older connectors require a nonempty body. Use a neutral attachment label, never
    // invent an instruction; Heard renders the explicit caption (including an empty one).
    body: text || (images.length === 1 ? 'Image' : 'Images'),
    ...(images.length ? { images, 'au.heard.caption': text } : {}),
  }
}
export async function sendManagementMessage(
  client: MatrixClient,
  roomId: string,
  content: Awaited<ReturnType<typeof prepareManagementMessage>>,
  transactionId: string,
) {
  return sendPrepared(client, roomId, privateManagementRoom(client, roomId), content, transactionId)
}

export async function sendSocialPhotos(
  client: MatrixClient,
  roomId: string,
  partner: string,
  content: Awaited<ReturnType<typeof prepareSocialPhotos>>,
  transactionId: string,
) {
  return sendPrepared(client, roomId, socialRoom(client, roomId, partner), content, transactionId)
}

async function sendPrepared(
  client: MatrixClient,
  roomId: string,
  room: Room,
  content: Awaited<ReturnType<typeof prepareMessage>>,
  transactionId: string,
) {
  const pending = room.getEventForTxnId(transactionId)
  if (pending) {
    if (pending.status === EventStatus.NOT_SENT) return client.resendEvent(pending, room)
    const id = pending.getId()
    if (id && !id.startsWith('~')) return { event_id: id }
    throw new Error('This message is still being sent.')
  }
  return client.sendEvent(roomId, EventType.RoomMessage, content as never, transactionId)
}
