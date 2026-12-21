import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HeardAgent } from '../src/agent.js'
import { PersonaActions } from '../src/persona.js'

const room = '!social:test'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
})

function directory(saved = true) {
  const dir = mkdtempSync(join(tmpdir(), 'heard-social-restart-'))
  if (saved) writeFileSync(join(dir, 'bot.json'), JSON.stringify({ syncToken: 'saved' }))
  cleanups.push(async () => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function event(n: number) {
  return {
    event_id: '$' + n,
    sender: '@member:test',
    origin_server_ts: 1000 + n,
    type: 'm.room.message',
    content: { msgtype: 'm.text', body: 'test' },
  }
}

function setup(storageDir: string, rooms = [room]) {
  const agent = new HeardAgent({
    storageDir,
    accessToken: 'fixture',
    homeserverUrl: 'http://127.0.0.1:9',
    persona: true,
    logLevel: 'silent',
  })
  const client = agent.client
  vi.spyOn(client, 'getUserId').mockResolvedValue('@ai.agent:test')
  vi.spyOn(client, 'getUserProfile').mockResolvedValue({})
  vi.spyOn(client, 'getAccountData').mockResolvedValue({})
  vi.spyOn(client, 'getJoinedRooms').mockResolvedValue(rooms)
  vi.spyOn(client, 'getRoomStateEvent').mockResolvedValue({})
  vi.spyOn(client, 'getRoomState').mockResolvedValue([])
  vi.spyOn(client, 'getJoinedRoomMembers').mockResolvedValue([])
  vi.spyOn(client, 'start').mockResolvedValue(undefined)
  Object.defineProperty(client, 'crypto', {
    value: { updateSyncData: vi.fn(), onRoomEvent: vi.fn() },
    configurable: true,
  })
  vi.spyOn(PersonaActions.prototype, 'profileRoom').mockResolvedValue(room)
  vi.spyOn(PersonaActions.prototype, 'ensureEventDelivery').mockResolvedValue({
    configured: true,
    pushkey: null,
    gatewayUrl: 'http://localhost',
  })
  const accept = vi
    .spyOn(PersonaActions.prototype, 'autoAcceptConnections')
    .mockResolvedValue(undefined)
  const requests = vi.spyOn(client, 'doRequest').mockResolvedValue({ chunk: [] })
  const sync = (events: ReturnType<typeof event>[], limited = false) =>
    (client as unknown as { processSync(batch: unknown): Promise<void> }).processSync({
      next_batch: 'next',
      rooms: { join: { [room]: { timeline: { events, limited } } } },
    })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await agent.close()
    agent.activity.store.db.close()
  }
  cleanups.push(close)
  return { agent, client, requests, accept, sync, close }
}

it('resumes an existing social journal without paging or waiting for connection requests', async () => {
  const x = setup(directory())
  x.agent.activity.ingest({ ...event(1), roomId: room, roomKind: 'other' })
  let release!: () => void
  x.accept.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
  )
  const timeout = x.client.syncingTimeout
  try {
    await x.agent.start()
    expect(x.client.syncingTimeout).toBe(0)
    await x.sync([event(2)])
    expect(x.client.syncingTimeout).toBe(timeout)
    expect(x.agent.activity.checkpoints()[room]).toBe(1002)
    expect(x.requests).not.toHaveBeenCalled()
  } finally {
    release?.()
  }
})

it('scans on cold start, remembers empty rooms and still backfills private channels separately', async () => {
  const dir = directory(false)
  const a = setup(dir)
  await a.agent.start()
  expect(a.requests).toHaveBeenCalledTimes(1)
  await a.close()
  writeFileSync(join(dir, 'bot.json'), JSON.stringify({ syncToken: 'saved' }))
  const b = setup(dir, [room, '!private:test'])
  b.agent.activity.store.set('assistant_chat_channel', '!private:test')
  const observe = vi.fn()
  b.agent.privateChatObserver = observe
  b.requests.mockResolvedValueOnce({ chunk: [event(1)] })
  await b.agent.start()
  expect(b.requests).toHaveBeenCalledTimes(1)
  expect(observe).toHaveBeenCalledOnce()
  expect(b.agent.activity.checkpoints()).toEqual({})
})

it('keeps an interrupted new-room backfill durable while live messages arrive', async () => {
  const dir = directory()
  const a = setup(dir)
  let fail!: () => void
  a.requests.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = () => reject(new Error('offline'))
      }),
  )
  try {
    await a.agent.start()
    await a.sync([event(3)])
    expect(a.agent.connectionStatus().pendingTimelineGaps).toBe(1)
  } finally {
    fail?.()
  }
  await a.close()
  const b = setup(dir)
  b.requests
    .mockResolvedValueOnce({ chunk: [event(2)], end: 'older' })
    .mockResolvedValueOnce({ chunk: [event(1)] })
  await b.agent.start()
  await vi.waitFor(() => expect(b.agent.connectionStatus().pendingTimelineGaps).toBe(0))
  expect(b.requests).toHaveBeenCalledTimes(2)
  expect(b.agent.activity.context(room, '$1').some((e) => e.event_id === '$1')).toBe(true)
})

it('repairs limited and failed sync batches from before the missing events', async () => {
  const x = setup(directory())
  x.agent.activity.ingest({ ...event(2), roomId: room, roomKind: 'other' })
  await x.agent.start()
  x.requests.mockResolvedValueOnce({ chunk: [event(3), event(1)], end: 'old' })
  await x.sync([event(4)], true)
  await vi.waitFor(() => expect(x.agent.connectionStatus().pendingTimelineGaps).toBe(0))
  expect(x.requests).toHaveBeenCalledTimes(1)
  x.client.once('room.message', () => {
    throw new Error('interrupted')
  })
  await expect(x.sync([event(5), event(6)])).rejects.toThrow('interrupted')
  expect(x.agent.connectionStatus().pendingTimelineGaps).toBe(1)
  x.requests.mockResolvedValueOnce({ chunk: [event(6), event(5)] })
  await x.sync([])
  await vi.waitFor(() => expect(x.agent.connectionStatus().pendingTimelineGaps).toBe(0))
  expect(x.agent.activity.checkpoints()[room]).toBe(1006)
})

it('retains a second limited timeline that arrives during a repair', async () => {
  const x = setup(directory())
  x.agent.activity.ingest({ ...event(1), roomId: room, roomKind: 'other' })
  await x.agent.start()
  let finish!: () => void
  x.requests.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ chunk: [] })
      }),
  )
  try {
    await x.sync([event(3)], true)
    await x.sync([event(5)], true)
  } finally {
    finish?.()
  }
  await new Promise((resolve) => setImmediate(resolve))
  expect(x.agent.connectionStatus().pendingTimelineGaps).toBe(1)
  await x.sync([])
  await vi.waitFor(() => expect(x.agent.connectionStatus().pendingTimelineGaps).toBe(0))
  expect(x.requests).toHaveBeenCalledTimes(2)
})
