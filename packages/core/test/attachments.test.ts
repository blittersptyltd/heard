/**
 * Media: an image sent in an encrypted DM is stored as ciphertext and decrypts for
 * the other member; a post can carry images. Requires the local homeserver.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EventType } from 'matrix-js-sdk'
import {
  HeardClient,
  UploadTooLargeError,
  createPost,
  downloadAttachment,
  isProfileRoomOf,
  mediaUploadLimit,
  profileAliasFor,
  roomMessages,
  roomPosts,
  sendImage,
  sendVideo,
  editPost,
  uploadAttachment,
} from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}
// A tiny valid PNG (1x1) so the bytes have a recognisable signature.
const PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

describe.skipIf(!(await homeserverUp()))('attachments', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  const rooms: string[] = []

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    const all = new Set(rooms)
    for (const room of alice.matrix.getRooms())
      if (isProfileRoomOf(room, alice.userId)) all.add(room.roomId)
    for (const roomId of all) {
      for (const c of [bob, alice]) {
        await c.matrix
          .leave(roomId)
          .then(() => c.matrix.forget(roomId))
          .catch(() => undefined)
      }
    }
    await alice.matrix.deleteAlias(profileAliasFor(alice.userId)).catch(() => undefined)
    await alice.matrix.setAccountData('au.heard.profile_room', {}).catch(() => undefined)
    for (const c of [alice, bob])
      await c.matrix.setAccountData(EventType.Direct, {}).catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('an image in an encrypted DM is ciphertext on the server and decrypts for the other side', async () => {
    const invited = bob.waitForInvite()
    const roomId = await alice.ensureDm(bob.userId)
    rooms.push(roomId)
    expect(await invited).toBe(roomId)
    await bob.acceptDm(roomId)
    await alice.waitForMember(roomId, bob.userId)

    const eventId = await sendImage(alice.matrix, roomId, {
      blob: new Blob([PNG], { type: 'image/png' }),
      mimetype: 'image/png',
      width: 1,
      height: 1,
    })
    const message = await waitFor(
      async () =>
        roomMessages(bob.matrix.getRoom(roomId)!).find((m) => m.eventId === eventId) ?? null,
    )
    expect(message.image?.file?.url).toMatch(/^mxc:\/\//)
    expect(message.image?.url).toBeUndefined()

    // The server's copy is not the PNG.
    const raw = await fetch(
      alice.matrix.mxcUrlToHttp(
        message.image!.file!.url,
        undefined,
        undefined,
        undefined,
        false,
        true,
        true,
      )!,
      {
        headers: { Authorization: `Bearer ${bob.matrix.getAccessToken()}` },
      },
    ).then((r) => r.arrayBuffer())
    expect(new Uint8Array(raw).slice(0, 8)).not.toEqual(PNG.slice(0, 8))

    // bob decrypts it back to the original bytes.
    const blob = await downloadAttachment(bob.matrix, message.image!)
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG)
    expect(blob.type).toBe('image/png')

    const videoInput = {
      blob: new Blob([PNG], { type: 'video/mp4' }),
      mimetype: 'video/mp4',
      duration: 2000,
      thumbnail: {
        blob: new Blob([PNG], { type: 'image/png' }),
        mimetype: 'image/png',
        width: 1,
        height: 1,
      },
    }
    const videoId = await sendVideo(alice.matrix, roomId, videoInput)
    const videoMessage = await waitFor(async () =>
      roomMessages(bob.matrix.getRoom(roomId)!).find((m) => m.eventId === videoId),
    )
    expect(videoMessage.video?.file?.url).toMatch(/^mxc:\/\//)
    expect(videoMessage.video?.thumbnail?.file?.url).toMatch(/^mxc:\/\//)
    expect(videoMessage.wasEncrypted).toBe(true)
    expect(
      new Uint8Array(
        await (await downloadAttachment(bob.matrix, videoMessage.video!)).arrayBuffer(),
      ),
    ).toEqual(PNG)
    expect(
      new Uint8Array(
        await (await downloadAttachment(bob.matrix, videoMessage.video!.thumbnail!)).arrayBuffer(),
      ),
    ).toEqual(PNG)
    await expect(
      sendVideo(alice.matrix, roomId, { ...videoInput, duration: 180001 }),
    ).rejects.toThrow()
  }, 60_000)

  it('a post carries images and the limit is enforced before upload', async () => {
    const roomId = await alice.ensureProfileRoom('Alice')
    const room = alice.matrix.getRoom(roomId)!
    const image = await uploadAttachment(alice.matrix, room, {
      blob: new Blob([PNG], { type: 'image/png' }),
      mimetype: 'image/png',
      width: 1,
      height: 1,
    })
    expect(image.file?.url).toMatch(/^mxc:\/\//)
    await createPost(alice.matrix, roomId, 'look', [image])
    const post = await waitFor(async () => roomPosts(room).find((p) => p.body === 'look') ?? null)
    expect(post.images).toHaveLength(1)
    const video = await uploadAttachment(alice.matrix, room, {
      blob: new Blob([PNG], { type: 'video/webm' }),
      mimetype: 'video/webm',
      duration: 2000,
      thumbnail: { blob: new Blob([PNG]), mimetype: 'image/png', width: 1, height: 1 },
    })
    const videoPostId = await createPost(alice.matrix, roomId, 'video', [], undefined, [video])
    const videoPost = await waitFor(
      async () =>
        room.findEventById(videoPostId) && roomPosts(room).find((p) => p.eventId === videoPostId),
    )
    expect(videoPost.videos?.[0]?.thumbnail?.file).toBeDefined()
    await editPost(alice.matrix, videoPost, 'edited video', [], undefined, [video])
    const edited = await waitFor(async () => roomPosts(room).find((p) => p.body === 'edited video'))
    expect(edited.videos?.[0]?.info.duration).toBe(2000)
    expect(edited.videos?.[0]?.thumbnail?.file).toBeDefined()
    await expect(
      createPost(alice.matrix, roomId, '', [], undefined, [
        { ...video, file: undefined, url: 'mxc://unsafe/video' },
      ]),
    ).rejects.toThrow('encrypted')

    expect(
      new Uint8Array(await (await downloadAttachment(alice.matrix, post.images[0]!)).arrayBuffer()),
    ).toEqual(PNG)

    const limit = await mediaUploadLimit(alice.matrix)
    expect(limit).toBeGreaterThan(0)
    const huge = new Blob([new Uint8Array(limit + 1)], { type: 'application/octet-stream' })
    await expect(
      uploadAttachment(alice.matrix, room, { blob: huge, mimetype: 'application/octet-stream' }),
    ).rejects.toBeInstanceOf(UploadTooLargeError)
  }, 60_000)
})

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 200))
  }
}
