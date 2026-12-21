import { KnownMembership, type MatrixClient, type Room } from 'matrix-js-sdk'
import { downloadAttachment, type Attachment } from './attachments.js'
import { heardGroupState } from './heard-rooms.js'
import { roomMessages, loadOlder } from './timeline.js'
import { roomPosts, type PostVia } from './posts.js'
import { comments } from './comments.js'

export interface ExportedFile {
  /** Path inside the archive, e.g. media/<room>/<event>-0.jpg */
  path: string
  bytes: Uint8Array
  mimetype: string
}

export interface ExportedRoom {
  roomId: string
  name: string
  kind: string
  members: { userId: string; displayName: string | null }[]
  messages: {
    eventId: string
    sender: string
    body: string
    ts: number
    image?: string
    video?: string
  }[]
  posts: {
    eventId: string
    author: string
    body: string
    ts: number
    images: string[]
    videos?: string[]
    comments: { eventId: string; sender: string; body: string; ts: number }[]
    via?: PostVia
  }[]
}

export interface ExportResult {
  exportedAt: string
  userId: string
  rooms: ExportedRoom[]
  files: ExportedFile[]
}

export interface ExportProgress {
  room: string
  index: number
  total: number
}

function extensionFor(mimetype: string): string {
  return (
    {
      'video/mp4': 'mp4',
      'video/webm': 'webm',
      'video/quicktime': 'mov',
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/gif': 'gif',
      'image/webp': 'webp',
    }[mimetype] ?? 'bin'
  )
}

/** Loads the whole history of a room into the timeline, up to a cap. */
export async function loadAllHistory(client: MatrixClient, room: Room, cap = 5000): Promise<void> {
  let last = -1
  for (;;) {
    const count = room.getLiveTimeline().getEvents().length
    if (count === last || count >= cap) return
    last = count
    await loadOlder(client, room, 100)
    if (room.oldState.paginationToken === null) return
  }
}

/**
 * Everything this person can read, decrypted on this device: every joined room's
 * messages, posts, comments and media. Nothing leaves the device until they
 * choose to save the archive.
 */
export async function collectExport(
  client: MatrixClient,
  onProgress?: (p: ExportProgress) => void,
  options: { includeMedia?: boolean; cap?: number } = {},
): Promise<ExportResult> {
  const rooms = client.getRooms().filter((r) => r.getMyMembership() === KnownMembership.Join)
  const out: ExportResult = {
    exportedAt: new Date().toISOString(),
    userId: client.getUserId() ?? '',
    rooms: [],
    files: [],
  }
  const includeMedia = options.includeMedia !== false
  let index = 0
  for (const room of rooms) {
    onProgress?.({ room: room.name, index: index++, total: rooms.length })
    await loadAllHistory(client, room, options.cap)
    const mediaPath = async (
      attachment: Attachment,
      eventId: string,
      n: number,
    ): Promise<string> => {
      const path = `media/${safe(room.roomId)}/${safe(eventId)}-${n}.${extensionFor(attachment.info.mimetype)}`
      if (includeMedia) {
        try {
          const blob = await downloadAttachment(client, attachment)
          out.files.push({
            path,
            bytes: new Uint8Array(await blob.arrayBuffer()),
            mimetype: attachment.info.mimetype,
          })
        } catch {
          // Missing media is recorded by path but not fatal.
        }
      }
      return path
    }
    const messages = []
    // Include the original room archive as well as the authoritative Hermes projection.
    const exportedMessages = [
      ...roomMessages(room, { mirror: false, fullHistory: true }),
      ...roomMessages(room, { fullHistory: true }).filter((m) => m.hermesMirror),
    ]
    for (const m of exportedMessages) {
      messages.push({
        eventId: m.eventId,
        sender: m.sender,
        body: m.body,
        ts: m.ts,
        ...(m.video ? { video: await mediaPath(m.video, m.eventId, 0) } : {}),
        ...(m.image ? { image: await mediaPath(m.image, m.eventId, 0) } : {}),
      })
    }
    const posts = []
    for (const p of roomPosts(room)) {
      const images: string[] = []
      for (const [n, image] of p.images.entries()) images.push(await mediaPath(image, p.eventId, n))
      const videos: string[] = []
      for (const [n, video] of (p.videos ?? []).entries())
        videos.push(await mediaPath(video, p.eventId, p.images.length + n))
      posts.push({
        eventId: p.eventId,
        author: p.author,
        body: p.body,
        ts: p.ts,
        images,
        ...(videos.length ? { videos } : {}),
        comments: comments(room, p.eventId).map((c) => ({
          eventId: c.eventId,
          sender: c.sender,
          body: c.body,
          ts: c.ts,
        })),
        ...(p.via ? { via: p.via } : {}),
      })
    }
    out.rooms.push({
      roomId: room.roomId,
      name: room.name,
      kind: heardGroupState(room)?.kind ?? 'room',
      members: room
        .getJoinedMembers()
        .map((m) => ({ userId: m.userId, displayName: m.name || null })),
      messages,
      posts,
    })
  }
  return out
}

function safe(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_')
}

/**
 * Deactivates the account for good. Leaves every room first so the person
 * vanishes from member lists, then asks the server to erase what it can.
 */
export async function deleteAccount(client: MatrixClient, password: string): Promise<void> {
  const userId = client.getUserId() ?? ''
  for (const room of client.getRooms()) {
    if (
      room.getMyMembership() === KnownMembership.Join ||
      room.getMyMembership() === KnownMembership.Invite
    ) {
      await client.leave(room.roomId).catch(() => undefined)
    }
  }
  await client.deactivateAccount(
    { type: 'm.login.password', identifier: { type: 'm.id.user', user: userId }, password },
    true,
  )
}
