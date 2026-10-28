import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HeardAgent } from '../src/agent.js'
import { PersonaActions, agentNotificationSchema } from '../src/persona.js'

const NOTIFICATION_ID = '7d0f6c2e-1b7a-4c55-9a51-2f7f5d2b9e10'
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
function setup(responses: unknown[]) {
  const directory = mkdtempSync(join(tmpdir(), 'heard-envelope-'))
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'test-only',
    storageDir: directory,
    logLevel: 'silent',
  })
  vi.spyOn(agent, 'refreshActivity').mockResolvedValue({
    roomId: '!r',
    nextCursor: null,
    scanned: 0,
    oldestTs: 0,
    undecryptable: 0,
  })
  const requests: { url: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, init?: RequestInit) => {
      requests.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null })
      return new Response(JSON.stringify(responses.shift()), {
        headers: { 'content-type': 'application/json' },
      })
    }),
  )
  cleanup.push(async () => {
    await agent.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return { persona: new PersonaActions(agent, 'https://heard.test'), requests }
}
const legacy = {
  id: '41',
  type: 'matrix_event',
  roomId: '!old',
  eventId: '$old',
  unread: 1,
  createdAt: '2026-10-26T07:00:00.000Z',
}
const envelope = {
  id: '42',
  notificationId: NOTIFICATION_ID,
  type: 'matrix_event',
  roomId: '!r',
  eventId: '$e',
  unread: 2,
  reason: 'thread',
  encrypted: true,
  createdAt: '2026-10-28T04:00:00.000Z',
}

it('reads the new envelope and still accepts servers without it', async () => {
  const { persona } = setup([
    { events: [legacy, envelope, { ...envelope, id: '43' }], cursor: '43', privacy: 'ids only' },
  ])
  const result = await persona.eventQueue('0', 0)
  // A retried wake-up with the same notification id is reported once.
  expect(result.events).toEqual([legacy, envelope])
  expect(result.cursor).toBe('43')
})

it('degrades an unknown future reason to activity instead of failing the queue', () => {
  expect(agentNotificationSchema.parse({ ...envelope, reason: 'brand-new' }).reason).toBe(
    'activity',
  )
})

it('acknowledges by numeric id, notification id, or both', async () => {
  const { persona, requests } = setup([{ acknowledged: ['42'] }, {}, {}])
  await persona.acknowledgeEvents(['42'])
  await persona.acknowledgeEvents([NOTIFICATION_ID])
  await persona.acknowledgeEvents(['42', NOTIFICATION_ID])
  expect(requests.map((request) => request.body)).toEqual([
    { ids: [42] },
    { notificationIds: [NOTIFICATION_ID] },
    { ids: [42], notificationIds: [NOTIFICATION_ID] },
  ])
  await expect(persona.acknowledgeEvents(['not-an-id'])).rejects.toThrow()
})
