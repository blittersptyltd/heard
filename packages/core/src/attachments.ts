import { videoInfoSchema } from './profile-content.js'
export { MAX_VIDEO_BYTES, MAX_VIDEO_DURATION_MS, videoInfoSchema } from './profile-content.js'
import { EventType, MsgType, type MatrixClient, type Room } from 'matrix-js-sdk'
import {
  decryptAttachment,
  encryptAttachment,
  type IEncryptedFile,
} from 'matrix-encrypt-attachment'

/** An image or file attached to a message or post. Encrypted (`file`) in private rooms, plain (`url`) in public ones. */
export interface Attachment {
  /** Author-supplied image description for accessible photo posts. */
  description?: string
  /** Encrypted file descriptor (mxc url, key, iv, hashes). Present in encrypted rooms. */
  file?: IEncryptedFile & { url: string }
  /** Plain mxc url. Present in unencrypted rooms only. */
  url?: string
  info: { mimetype: string; size: number; w?: number; h?: number; duration?: number }
  /** Optional small preview, same encryption rules as the main file. */
  thumbnail?: Attachment
}

export interface UploadInput {
  blob: Blob
  mimetype: string
  width?: number
  height?: number
  duration?: number
  thumbnail?: { blob: Blob; mimetype: string; width: number; height: number }
}

export class UploadTooLargeError extends Error {
  constructor(
    public readonly size: number,
    public readonly limit: number,
  ) {
    super(`heard: file is ${size} bytes, the limit is ${limit} bytes`)
    this.name = 'UploadTooLargeError'
  }
}

let cachedLimit: { client: MatrixClient; limit: number } | null = null

/** Server upload limit in bytes (m.upload.size). Falls back to 24 MiB if the server does not say. */
export async function mediaUploadLimit(client: MatrixClient): Promise<number> {
  if (cachedLimit?.client === client) return cachedLimit.limit
  const config = await client.getMediaConfig(true).catch(() => null)
  const limit = config?.['m.upload.size'] ?? 24 * 1024 * 1024
  cachedLimit = { client, limit }
  return limit
}

async function uploadOne(
  client: MatrixClient,
  encrypted: boolean,
  blob: Blob,
  mimetype: string,
): Promise<Pick<Attachment, 'file' | 'url'>> {
  if (!encrypted) {
    const { content_uri } = await client.uploadContent(blob, {
      type: mimetype,
      includeFilename: false,
    })
    return { url: content_uri }
  }
  const { data, info } = await encryptAttachment(await blob.arrayBuffer())
  const { content_uri } = await client.uploadContent(new Blob([data]), {
    type: 'application/octet-stream',
    includeFilename: false,
  })
  return { file: { ...info, url: content_uri } }
}

/**
 * Uploads an attachment for a room. In an encrypted room the bytes are encrypted
 * on this device first and the server only ever stores ciphertext.
 */
export async function uploadAttachment(
  client: MatrixClient,
  room: Room,
  input: UploadInput,
): Promise<Attachment> {
  const limit = await mediaUploadLimit(client)
  if (input.blob.size > limit) throw new UploadTooLargeError(input.blob.size, limit)
  const encrypted = room.hasEncryptionStateEvent()
  const main = await uploadOne(client, encrypted, input.blob, input.mimetype)
  const attachment: Attachment = {
    ...main,
    info: {
      mimetype: input.mimetype,
      size: input.blob.size,
      w: input.width,
      h: input.height,
      duration: input.duration,
    },
  }
  if (input.thumbnail) {
    const thumb = await uploadOne(client, encrypted, input.thumbnail.blob, input.thumbnail.mimetype)
    attachment.thumbnail = {
      ...thumb,
      info: {
        mimetype: input.thumbnail.mimetype,
        size: input.thumbnail.blob.size,
        w: input.thumbnail.width,
        h: input.thumbnail.height,
      },
    }
  }
  return attachment
}

/** Downloads (through authenticated media) and decrypts if needed. */
export async function downloadAttachment(
  client: MatrixClient,
  attachment: Attachment,
): Promise<Blob> {
  const mxc = attachment.file?.url ?? attachment.url
  if (!mxc) throw new Error('heard: attachment has no url')
  const http = client.mxcUrlToHttp(mxc, undefined, undefined, undefined, false, true, true)
  if (!http) throw new Error('heard: cannot resolve media url')
  const res = await fetch(http, {
    headers: { Authorization: `Bearer ${client.getAccessToken() ?? ''}` },
  })
  if (!res.ok) throw new Error(`heard: media download failed (${res.status})`)
  const bytes = await res.arrayBuffer()
  if (!attachment.file) return new Blob([bytes], { type: attachment.info.mimetype })
  const plain = await decryptAttachment(bytes, attachment.file)
  return new Blob([plain], { type: attachment.info.mimetype })
}

/** Encrypt retained legacy media before editing a post in an encrypted room. */
export async function encryptAttachmentForRoom(
  client: MatrixClient,
  room: Room,
  attachment: Attachment,
): Promise<Attachment> {
  if (!room.hasEncryptionStateEvent()) return attachment
  let result = attachment
  if (!attachment.file) {
    const blob = await downloadAttachment(client, attachment)
    const limit = await mediaUploadLimit(client)
    if (blob.size > limit) throw new UploadTooLargeError(blob.size, limit)
    const encrypted = await uploadOne(client, true, blob, attachment.info.mimetype)
    result = {
      ...attachment,
      url: undefined,
      ...encrypted,
      info: { ...attachment.info, size: blob.size },
    }
  }
  if (attachment.thumbnail) {
    const thumbnail = await encryptAttachmentForRoom(client, room, attachment.thumbnail)
    if (thumbnail !== attachment.thumbnail) result = { ...result, thumbnail }
  }
  return result
}

/** Sends an image message (m.image) to a room, encrypted on device in private rooms. */
export async function sendImage(
  client: MatrixClient,
  roomId: string,
  input: UploadInput,
  body = 'Photo',
  /** Extra content such as a thread relation (image comments). */
  extra: Record<string, unknown> = {},
): Promise<string> {
  return sendMedia(client, roomId, input, body, MsgType.Image, extra)
}

export async function sendVideo(
  client: MatrixClient,
  roomId: string,
  input: UploadInput,
  body = 'Video',
): Promise<string> {
  videoInfoSchema.parse({
    mimetype: input.mimetype,
    size: input.blob.size,
    duration: input.duration,
  })
  return sendMedia(client, roomId, input, body, MsgType.Video)
}

async function sendMedia(
  client: MatrixClient,
  roomId: string,
  input: UploadInput,
  body: string,
  msgtype: MsgType,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const room = client.getRoom(roomId)
  if (!room) throw new Error('heard: unknown room')
  const attachment = await uploadAttachment(client, room, input)
  const content: Record<string, unknown> = {
    msgtype,
    body,
    info: {
      ...attachment.info,
      ...(attachment.thumbnail
        ? attachment.thumbnail.file
          ? { thumbnail_file: attachment.thumbnail.file, thumbnail_info: attachment.thumbnail.info }
          : { thumbnail_url: attachment.thumbnail.url, thumbnail_info: attachment.thumbnail.info }
        : {}),
    },
    ...(attachment.file ? { file: attachment.file } : { url: attachment.url }),
    ...extra,
  }
  const { event_id } = await client.sendEvent(roomId, EventType.RoomMessage, content as never)
  return event_id
}

/** Reads an m.image message's attachment, if any. */
export function imageAttachmentOf(content: Record<string, unknown>): Attachment | null {
  if (content['msgtype'] !== MsgType.Image) return null
  return mediaAttachmentOf(content)
}

export function videoAttachmentOf(content: Record<string, unknown>): Attachment | null {
  if (content['msgtype'] !== MsgType.Video || !videoInfoSchema.safeParse(content['info']).success)
    return null
  return mediaAttachmentOf(content)
}

function mediaAttachmentOf(content: Record<string, unknown>): Attachment | null {
  const info = (content['info'] ?? {}) as Record<string, unknown>
  const file = content['file'] as (IEncryptedFile & { url: string }) | undefined
  const url = content['url'] as string | undefined
  if (!file && !url) return null
  const thumbFile = info['thumbnail_file'] as (IEncryptedFile & { url: string }) | undefined
  const thumbUrl = info['thumbnail_url'] as string | undefined
  const thumbInfo = (info['thumbnail_info'] ?? {}) as Record<string, unknown>
  return {
    file,
    url,
    info: {
      mimetype: String(info['mimetype'] ?? 'image/jpeg'),
      size: Number(info['size'] ?? 0),
      w: info['w'] as number | undefined,
      h: info['h'] as number | undefined,
      duration: info['duration'] as number | undefined,
    },
    thumbnail:
      thumbFile || thumbUrl
        ? {
            file: thumbFile,
            url: thumbUrl,
            info: {
              mimetype: String(thumbInfo['mimetype'] ?? 'image/jpeg'),
              size: Number(thumbInfo['size'] ?? 0),
              w: thumbInfo['w'] as number | undefined,
              h: thumbInfo['h'] as number | undefined,
            },
          }
        : undefined,
  }
}
