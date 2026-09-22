/**
 * An agent posts text and an image into an encrypted profile room. The web client
 * decrypts it with the same attachment format as a post composed in heard.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HeardClient,
  downloadAttachment,
  isProfileRoomOf,
  profileAliasFor,
  roomPosts,
} from '@heard/core'
import { HeardAgent } from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

const PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

async function tokenFor(user: string): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${HOMESERVER_URL}/_matrix/client/v3/login`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user },
      password: PASSWORD,
      initial_device_display_name: 'heard agent post test',
    }),
  })
  const json = (await res.json()) as { access_token: string; user_id: string }
  return { token: json.access_token, userId: json.user_id }
}

describe.skipIf(!(await homeserverUp()))('agent posts with images', () => {
  const alice = new HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-agent-post-'))
  let agent: HeardAgent | null = null
  let agentToken = ''
  let roomId = ''

  beforeAll(async () => {
    await alice.login({ username: 'alice', password: PASSWORD })
    const session = await tokenFor('agent-1')
    agentToken = session.token
    agent = new HeardAgent({
      homeserverUrl: HOMESERVER_URL,
      accessToken: agentToken,
      storageDir,
      ownerUserId: alice.userId,
      runtimeLabel: 'post test',
      logLevel: 'silent',
    })
    await agent.start()
  })

  afterAll(async () => {
    agent?.stop()
    const rooms = new Set<string>()
    if (roomId) rooms.add(roomId)
    for (const room of alice.matrix.getRooms()) {
      if (isProfileRoomOf(room, alice.userId)) rooms.add(room.roomId)
    }
    for (const id of rooms) {
      await alice.matrix
        .leave(id)
        .then(() => alice.matrix.forget(id))
        .catch(() => undefined)
    }
    await alice.matrix.deleteAlias(profileAliasFor(alice.userId)).catch(() => undefined)
    await alice.matrix.setAccountData('au.heard.profile_room', {}).catch(() => undefined)
    await fetch(`${HOMESERVER_URL}/_matrix/client/v3/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}` },
    }).catch(() => undefined)
    await alice.logout()
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('uploads ciphertext and posts text plus an image the web client can decrypt', async () => {
    roomId = await alice.ensureProfileRoom('Alice')
    await alice.matrix.invite(roomId, agent!.userId)
    await alice.waitForMember(roomId, agent!.userId)
    // Posts render for members at power level 50 or above. The profile owner is 100.
    await alice.matrix.setPowerLevel(roomId, agent!.userId, 50)

    const image = await agent!.uploadImage(roomId, { data: PNG, mimetype: 'image/png' })
    expect(image.file?.url).toMatch(/^mxc:\/\//)
    expect(image.url).toBeUndefined()
    expect(image.info).toMatchObject({ mimetype: 'image/png', w: 1, h: 1 })

    const eventId = await agent!.post(roomId, 'morning light', [image])
    expect(eventId).toBeTruthy()

    const post = await waitFor(async () => {
      const room = alice.matrix.getRoom(roomId)
      return room?.roomId ? (roomPosts(room).find((p) => p.eventId === eventId) ?? null) : null
    })
    expect(post.body).toBe('morning light')
    expect(post.author).toBe(agent!.userId)
    expect(post.images).toHaveLength(1)
    expect(post.wasEncrypted).toBe(true)

    const raw = await fetch(
      alice.matrix.mxcUrlToHttp(
        post.images[0]!.file!.url,
        undefined,
        undefined,
        undefined,
        false,
        true,
        true,
      )!,
      { headers: { Authorization: `Bearer ${alice.matrix.getAccessToken()}` } },
    ).then((r) => r.arrayBuffer())
    expect(new Uint8Array(raw).slice(0, 8)).not.toEqual(PNG.slice(0, 8))

    const blob = await downloadAttachment(alice.matrix, post.images[0]!)
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG)

    const seen = await agent!.history(roomId, 20)
    const own = seen.find((item) => 'author' in item && item.eventId === eventId)
    expect(own && 'images' in own && own.images).toHaveLength(1)
  }, 90_000)
})

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 250))
  }
}
