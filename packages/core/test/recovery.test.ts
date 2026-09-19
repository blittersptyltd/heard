/**
 * Recovery: a first device sets up secret storage, key backup and cross-signing and
 * gets a recovery key; a brand-new device with only that key restores the history.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HeardClient, type HeardMessage } from '../src/index.js'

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

describe.skipIf(!(await homeserverUp()))('recovery key', () => {
  const aliceFirst = new HeardClient(opts)
  const bob = new HeardClient(opts)
  const aliceNew = new HeardClient(opts)
  const rooms: string[] = []

  beforeAll(async () => {
    await Promise.all([
      aliceFirst.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    for (const roomId of rooms) {
      await Promise.all(
        [aliceFirst, bob, aliceNew]
          .filter((c) => c.isStarted)
          .map((c) =>
            c.matrix
              .leave(roomId)
              .then(() => c.matrix.forget(roomId))
              .catch(() => undefined),
          ),
      )
    }
    await Promise.all([aliceFirst.logout(), bob.logout(), aliceNew.logout()])
  })

  it('a new device with only the recovery key can read old encrypted history', async () => {
    const recoveryKey = await aliceFirst.setupRecovery(PASSWORD)
    expect(recoveryKey.replace(/\s/g, '')).toMatch(/^[A-Za-z0-9]{40,}$/)
    const status = await aliceFirst.recoveryStatus()
    expect(status).toMatchObject({ secretStorageOnServer: true, crossSigningReady: true })
    expect(status.activeBackupVersion).not.toBeNull()

    // History that only exists as a backed-up key: a message from bob to alice's first device.
    const invited = aliceFirst.waitForInvite()
    const roomId = await bob.createRoom({
      name: 'before the new device',
      invite: [aliceFirst.userId],
    })
    rooms.push(roomId)
    expect(await invited).toBe(roomId)
    const gotIt = new Promise<HeardMessage>((resolve) => {
      const stop = aliceFirst.onMessage((m) => {
        if (m.roomId === roomId) {
          stop()
          resolve(m)
        }
      })
    })
    await aliceFirst.join(roomId)
    await bob.waitForMember(roomId, aliceFirst.userId)
    const secret = `remember me ${Date.now()}`
    await bob.sendText(roomId, secret)
    expect((await gotIt).body).toBe(secret)

    // The first device uploads room keys to the backup in the background. getKeyBackupInfo()
    // is a cached snapshot, so re-check (which refetches) until the server reports a key.
    await waitFor(async () => {
      const crypto = aliceFirst.matrix.getCrypto()!
      await crypto.checkKeyBackupAndEnable()
      return ((await crypto.getKeyBackupInfo())?.count ?? 0) > 0
    })
    aliceFirst.stop()

    // A brand-new device: fresh login, nothing in its store, only the recovery key.
    await aliceNew.login({ username: 'alice', password: PASSWORD })
    const restored = await aliceNew.restoreFromRecoveryKey(recoveryKey)
    expect(restored.imported).toBeGreaterThan(0)
    expect((await aliceNew.recoveryStatus()).crossSigningReady).toBe(true)

    const room = aliceNew.matrix.getRoom(roomId)
    expect(room).not.toBeNull()
    const event = await waitFor(async () => {
      const ev = room!
        .getLiveTimeline()
        .getEvents()
        .find((e) => e.getContent()['body'] === secret)
      if (!ev) await aliceNew.matrix.scrollback(room!, 50)
      return ev ?? null
    })
    expect(event.getContent()['body']).toBe(secret)
    expect(event.isEncrypted()).toBe(true)
  }, 90_000)
})

async function waitFor<T>(probe: () => Promise<T | null | false>, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 250))
  }
}
