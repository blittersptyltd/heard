import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HeardClient, disablePush, enablePush, pushKeys } from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

describe.skipIf(!(await homeserverUp()))('push registration', () => {
  const alice = new HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  beforeAll(async () => alice.login({ username: 'alice', password: PASSWORD }))
  afterAll(async () => alice.logout())

  it('registers an event-id-only pusher with the homeserver and removes it', async () => {
    const pushkey = `test-${Date.now().toString(36)}`
    await enablePush(alice.matrix, {
      pushkey,
      gatewayUrl: 'http://172.17.0.1:3711/api/push/_matrix/push/v1/notify',
      deviceName: 'test',
    })
    const { pushers } = await alice.matrix.getPushers()
    const mine = pushers.find((p) => p.pushkey === pushkey)
    expect(mine).toMatchObject({
      app_id: 'au.heard.web',
      kind: 'http',
      data: { format: 'event_id_only' },
    })
    expect(await pushKeys(alice.matrix)).toContain(pushkey)
    await disablePush(alice.matrix, pushkey)
    expect(await pushKeys(alice.matrix)).not.toContain(pushkey)
  })
})
