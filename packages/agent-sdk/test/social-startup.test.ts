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

function ciphertext(n: number, ts = 1000 + n) {
  return {
    ...event(n),
    type: 'm.room.encrypted',
    origin_server_ts: ts,
    content: {
      algorithm: 'm.megolm.v1.aes-sha2',
      session_id: 'session-' + n,
      ciphertext: 'sealed',
    },
  }
}
function recover(agent: HeardAgent) {
  return (agent as unknown as { recoverActivity(): Promise<void> }).recoverActivity()
}

it('retries past 100 blocked events across a restart and never defers Direct Chat', async () => {
  const dir = directory()
  const a = setup(dir)
  a.agent.activity.rooms.observe(room, { kind: 'dm', members: 2, public: false })
  const decrypt = vi.fn().mockRejectedValue(Error('missing session'))
  Object.assign(a.client.crypto!, { decryptRoomEvent: decrypt })
  for (let i = 0; i < 101; i++) a.client.emit('room.failed_decryption', room, ciphertext(i))
  await recover(a.agent)
  expect(decrypt).toHaveBeenCalledTimes(100)
  expect(a.agent.connectionStatus()).toMatchObject({
    pendingDecryption: 101,
    deferredProfileHistory: 0,
  })
  await a.close()
  const b = setup(dir)
  const next = vi.fn().mockResolvedValue({ raw: event(100) })
  Object.assign(b.client.crypto!, { decryptRoomEvent: next })
  await recover(b.agent)
  expect(next).toHaveBeenCalledTimes(1)
  expect(next.mock.calls[0]![0].raw.event_id).toBe('$100')
  expect(b.agent.connectionStatus().pendingDecryption).toBe(100)
  await recover(b.agent)
  expect(next).toHaveBeenCalledTimes(101)
})

it('keeps older profile ciphertext recoverable without blocking new events and wakes for matching room keys', async () => {
  const x = setup(directory())
  x.agent.activity.rooms.observe(room, { kind: 'profile', members: 2, public: false })
  const decrypt = vi.fn().mockRejectedValue(Error('missing room key'))
  Object.assign(x.client.crypto!, { decryptRoomEvent: decrypt })
  for (let i = 0; i < 174; i++) x.client.emit('room.failed_decryption', room, ciphertext(i))
  // An existing v0.3.51 queue may contain tombstones with no encrypted content.
  const removed = {
    ...ciphertext(174),
    content: {},
    unsigned: { redacted_because: { type: 'm.room.redaction' } },
  }
  x.agent.activity.store.db
    .prepare('INSERT INTO encrypted_retry VALUES(?,?,?)')
    .run('removed', room, JSON.stringify(removed))
  await recover(x.agent)
  await recover(x.agent)
  expect(decrypt).toHaveBeenCalledTimes(174)
  expect(x.agent.connectionStatus()).toMatchObject({
    pendingDecryption: 0,
    deferredProfileHistory: 0,
    archivedProfileHistory: 174,
    undecryptableEvents: 174,
  })
  const key = { session_id: 'session-101', room_id: room }
  x.client.emit('to_device.decrypted', {
    type: 'm.room_key',
    content: { ...key, room_id: '!other:test' },
  })
  await recover(x.agent)
  expect(decrypt).toHaveBeenCalledTimes(174)
  x.client.emit('to_device.decrypted', { type: 'm.forwarded_room_key', content: key })
  decrypt.mockResolvedValueOnce({ raw: event(101) })
  await recover(x.agent)
  expect(decrypt).toHaveBeenCalledTimes(175)
  expect(decrypt.mock.calls.at(-1)![0].raw.event_id).toBe('$101')
  expect(x.agent.connectionStatus()).toMatchObject({
    pendingDecryption: 0,
    deferredProfileHistory: 0,
    archivedProfileHistory: 173,
  })
  x.client.emit('room.failed_decryption', room, ciphertext(176, Date.now()))
  await recover(x.agent)
  expect(x.agent.connectionStatus().pendingDecryption).toBe(1)
  x.agent.activity.store.db.exec('UPDATE encrypted_history_wait SET retry_at=0')
  decrypt.mockClear()
  await recover(x.agent)
  expect(decrypt).toHaveBeenCalledTimes(21)
  expect(decrypt.mock.calls[0]![0].raw.event_id).toBe('$176')
})

it('keeps a decrypted event queued until its journal write succeeds', async () => {
  const x = setup(directory())
  x.agent.activity.rooms.observe(room, { kind: 'profile', members: 2, public: false })
  Object.assign(x.client.crypto!, {
    decryptRoomEvent: vi.fn().mockResolvedValue({ raw: event(5) }),
  })
  x.client.emit('room.failed_decryption', room, ciphertext(5))
  vi.spyOn(x.agent.activity, 'ingest').mockImplementationOnce(() => {
    throw Error('storage unavailable')
  })
  await recover(x.agent)
  expect(x.agent.connectionStatus()).toMatchObject({
    pendingDecryption: 1,
    deferredProfileHistory: 0,
  })
  await recover(x.agent)
  expect(x.agent.connectionStatus().undecryptableEvents).toBe(0)
})
