/**
 * Golden test, seed: alice and bob exchange an encrypted message through the
 * local homeserver, and the homeserver never sees the plaintext.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HeardClient, type HeardMessage } from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    const res = await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)
    return res.ok
  } catch {
    return false
  }
}

describe.skipIf(!(await homeserverUp()))('encrypted round trip', () => {
  const alice = new HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  const bob = new HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
  }, 60_000)

  const roomsToForget: string[] = []

  afterAll(async () => {
    // Leave and forget so later runs (new devices, memory store) do not see undecryptable history.
    for (const roomId of roomsToForget) {
      await Promise.all(
        [alice, bob].map((c) =>
          c.matrix
            .leave(roomId)
            .then(() => c.matrix.forget(roomId))
            .catch(() => undefined),
        ),
      )
    }
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('bob decrypts what alice sent, and the server only stored ciphertext', async () => {
    const secret = `the cake is real ${Date.now()}`

    const invited = bob.waitForInvite()
    const roomId = await alice.createRoom({ name: 'round trip', invite: [bob.userId] })
    roomsToForget.push(roomId)
    expect(await invited).toBe(roomId)

    const received = new Promise<HeardMessage>((resolve) => {
      const stop = bob.onMessage((message) => {
        if (message.roomId === roomId && message.sender === alice.userId) {
          stop()
          resolve(message)
        }
      })
    })
    await bob.join(roomId)
    await alice.waitForMember(roomId, bob.userId)
    await alice.sendText(roomId, secret)

    const message = await received
    expect(message.body).toBe(secret)
    expect(message.wasEncrypted).toBe(true)

    // What the homeserver actually holds for this room: raw events over the plain REST API.
    const raw = await fetch(
      `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50`,
      { headers: { Authorization: `Bearer ${bob.matrix.getAccessToken()}` } },
    ).then((res) => res.text())
    expect(raw).not.toContain(secret)
    expect(raw).toContain('m.room.encrypted')
    expect(raw).not.toContain('"type":"m.room.message"')
  }, 60_000)
})
