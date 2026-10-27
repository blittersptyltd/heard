/**
 * New device approval: a second device asks, the first approves with one call, the
 * second ends up cross-signed with the backup key and reads history. Requires the
 * local homeserver.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ClientEvent, MatrixEvent, createClient } from 'matrix-js-sdk'
import {
  HeardClient,
  approveDevice,
  createPost,
  listDevices,
  requestDeviceApproval,
  signOutDevice,
  watchDeviceRequests,
  feed,
  loadOlderFeed,
  type DeviceRequest,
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

describe.skipIf(!(await homeserverUp()))('device approval', () => {
  const first = new HeardClient({ ...opts, deviceDisplayName: 'first device' })
  const second = new HeardClient({ ...opts, deviceDisplayName: 'second device' })

  beforeAll(async () => {
    await first.login({ username: 'alice', password: PASSWORD })
  })

  afterAll(async () => {
    await Promise.all([first.logout(), second.logout().catch(() => undefined)])
  })

  it('approving from the first device makes the second trusted and able to read history', async () => {
    await first.setupRecovery(PASSWORD)
    const profile = await first.ensureProfileRoom('Alice')
    await createPost(first.matrix, profile, 'before the second device')
    // Let the backup upload the key.
    await waitFor(async () => {
      const crypto = first.matrix.getCrypto()!
      await crypto.checkKeyBackupAndEnable()
      return ((await crypto.getKeyBackupInfo())?.count ?? 0) > 0
    })

    const requests: DeviceRequest[] = []
    const stop = watchDeviceRequests(first.matrix, (r) => {
      requests.push(r)
      void approveDevice(first.matrix, r.deviceId)
    })

    await second.login({ username: 'alice', password: PASSWORD })
    expect((await second.recoveryStatus()).crossSigningReady).toBe(false)
    const result = await requestDeviceApproval(second.matrix, 'second device', 60_000)
    stop()
    expect(requests[0]).toMatchObject({ deviceId: second.deviceId, displayName: 'second device' })
    expect(result.imported).toBeGreaterThan(0)
    await waitFor(async () => (await second.recoveryStatus()).crossSigningReady)

    // The first device sees the second as verified; the second reads the old post.
    const devices = await listDevices(first.matrix)
    expect(devices.find((d) => d.deviceId === second.deviceId)?.verified).toBe(true)
    await loadOlderFeed(second.matrix, 20)
    await waitFor(async () =>
      feed(second.matrix).some((p) => p.body === 'before the second device'),
    )

    // And the first device can sign the second out.
    await signOutDevice(first.matrix, second.deviceId, PASSWORD)
    await waitFor(
      async () => !(await listDevices(first.matrix)).some((d) => d.deviceId === second.deviceId),
    )
  }, 90_000)
})

describe.skipIf(!(await homeserverUp()))('device id on password login', () => {
  const clients: HeardClient[] = []

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.logout().catch(() => undefined)))
  })

  it('reuses a device id when asked and mints a different one when not', async () => {
    const first = new HeardClient(opts)
    clients.push(first)
    const session = await first.login({ username: 'alice', password: PASSWORD })
    // Sign-out invalidates the token and leaves the device on the account.
    await first.logout()

    const reused = new HeardClient(opts)
    clients.push(reused)
    const again = await reused.login({
      username: 'alice',
      password: PASSWORD,
      deviceId: session.deviceId,
    })
    expect(again.deviceId).toBe(session.deviceId)
    await reused.logout()

    const fresh = new HeardClient(opts)
    clients.push(fresh)
    const minted = await fresh.login({ username: 'alice', password: PASSWORD })
    expect(minted.deviceId).not.toBe(session.deviceId)
  })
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

it('ignores malformed, old, future, own and foreign-account device requests', () => {
  const client = createClient({
    baseUrl: 'https://matrix.test',
    userId: '@alice:heard',
    deviceId: 'current',
  })
  const requests: DeviceRequest[] = []
  const stop = watchDeviceRequests(client, (request) => requests.push(request))
  const emit = (content: object, sender = '@alice:heard') =>
    client.emit(
      ClientEvent.ToDeviceEvent,
      new MatrixEvent({
        type: 'au.heard.device.request',
        sender,
        content,
      }),
    )
  const good = { deviceId: 'new', displayName: 'Laptop', ts: Date.now() }
  emit({ ...good, ts: Date.now() - 600_001 })
  emit({ ...good, ts: Date.now() + 120_000 })
  emit({ ...good, ts: 'now' })
  emit({ ...good, deviceId: 'current' })
  emit(good, '@other:heard')
  expect(requests).toEqual([])
  emit(good)
  expect(requests).toEqual([good])
  stop()
})
