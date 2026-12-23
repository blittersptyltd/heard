import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HeardAgent, type AgentMessage } from '../src/agent.js'

const owner = '@owner:test'
const room = '!private:test'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-control-restart-'))
  writeFileSync(join(dir, 'bot.json'), JSON.stringify({ syncToken: 'saved' }))
  cleanups.push(async () => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function event(n: number) {
  return {
    event_id: '$' + n,
    sender: owner,
    origin_server_ts: Date.now() - 100000 + n,
    type: 'm.room.message',
    content: { msgtype: 'm.text', body: 'test' },
  }
}

function setup(storageDir: string) {
  const received = new Set<string>()
  const agent = new HeardAgent({
    storageDir,
    ownerUserId: owner,
    accessToken: 'fixture',
    homeserverUrl: 'http://127.0.0.1:9',
    management: {
      roomId: room,
      onMessage: async (message: AgentMessage) => {
        received.add(message.eventId)
      },
    },
    logLevel: 'silent',
  })
  const client = agent.client
  vi.spyOn(client, 'getUserId').mockResolvedValue('@agent:test')
  vi.spyOn(client, 'getUserProfile').mockResolvedValue({})
  vi.spyOn(client, 'getAccountData').mockResolvedValue({})
  vi.spyOn(client, 'getJoinedRooms').mockResolvedValue([room, '!control:test'])
  vi.spyOn(client, 'getRoomStateEvent').mockResolvedValue({})
  vi.spyOn(client, 'sendStateEvent').mockResolvedValue('$marker')
  vi.spyOn(client, 'start').mockResolvedValue(undefined)
  Object.defineProperty(client, 'crypto', {
    value: { updateSyncData: vi.fn(), onRoomEvent: vi.fn() },
    configurable: true,
  })
  const requests = vi.spyOn(client, 'doRequest')
  const sync = (next: string, events: ReturnType<typeof event>[], prev?: string) =>
    (client as unknown as { processSync(batch: unknown): Promise<void> }).processSync({
      next_batch: next,
      rooms: { join: { [room]: { timeline: { events, limited: !!prev, prev_batch: prev } } } },
    })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await agent.close()
    agent.activity.store.db.close()
  }
  cleanups.push(close)
  return { agent, received, requests, sync, close }
}

it('resumes a 100,000-event Direct Chat with zero history pages, including an upgrade and one new message', async () => {
  const dir = directory()
  const history = Array.from({ length: 100000 }, (_, i) => event(i))
  for (const pass of [1, 2]) {
    const x = setup(dir)
    x.requests.mockImplementation(async (_method, _path, q) => {
      const { from, limit } = q as { from?: string; limit: number }
      const end = Number(from ?? history.length)
      return {
        chunk: history.slice(Math.max(end - limit, 0), end).reverse(),
        end: end > limit ? String(end - limit) : undefined,
      }
    })
    await x.agent.start()
    await x.sync('batch' + pass, pass === 1 ? [] : [event(history.length)])
    expect(x.received.size).toBe(pass - 1)
    expect(x.requests).not.toHaveBeenCalled()
    expect(x.agent.activity.checkpoints()).toEqual({})
    await x.close()
  }
})

it('journals a missed interval without blocking live delivery or losing a second gap', async () => {
  const x = setup(directory())
  let finish!: (page: unknown) => void
  x.requests
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValueOnce({ chunk: [event(1)], end: 'saved' })
    .mockResolvedValueOnce({ chunk: [event(5)] })
  await x.agent.start()
  await x.sync('a', [event(2)], 'before2')
  expect(x.requests.mock.calls[0]?.[2]).toMatchObject({
    from: 'before2',
    to: 'saved',
    filter: JSON.stringify({ senders: [owner] }),
  })
  await x.sync('b', [event(3)])
  await x.sync('c', [event(6)], 'before6')
  expect([...x.received]).toEqual(['$2', '$3', '$6'])
  expect(x.agent.connectionStatus().pendingTimelineGaps).toBe(1)
  finish({ chunk: [], end: 'next' }) // filtering can return an empty intermediate page
  await vi.waitFor(() => expect(x.agent.connectionStatus().pendingTimelineGaps).toBe(0))
  expect(x.requests.mock.calls[1]?.[2]).toMatchObject({ from: 'next', to: 'saved' })
  expect(x.requests.mock.calls[2]?.[2]).toMatchObject({ from: 'before6', to: 'b' })
  expect([...x.received]).toEqual(['$2', '$3', '$6', '$1', '$5'])
})

it('resumes an interrupted recovery at its last committed page after restart', async () => {
  const dir = directory()
  const a = setup(dir)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  a.requests
    .mockResolvedValueOnce({ chunk: [event(2)], end: 'cursor' })
    .mockRejectedValueOnce(new Error('offline'))
  await a.agent.start()
  await a.sync('a', [event(3)], 'before3')
  await vi.waitFor(() => expect(warn).toHaveBeenCalled())
  warn.mockRestore()
  await a.close()
  const b = setup(dir)
  b.requests
    .mockResolvedValueOnce({ chunk: [event(1)] })
    .mockResolvedValueOnce({ chunk: [event(4)] })
  await b.agent.start()
  await vi.waitFor(() => expect(b.agent.connectionStatus().pendingTimelineGaps).toBe(0))
  expect(b.requests.mock.calls[0]?.[2]).toMatchObject({ from: 'cursor', to: 'saved' })
  expect([...b.received]).toEqual(['$1'])
  await b.sync('b', [event(5)], 'before5')
  expect(b.requests.mock.calls[1]?.[2]).toMatchObject({ from: 'before5', to: 'a' })
})

it('repairs an unresolved pre-upgrade gap once without holding startup open', async () => {
  const dir = directory()
  const old = setup(dir)
  old.agent.activity.store.set('timeline_gaps', { [room]: 0 })
  await old.close()
  const first = setup(dir)
  let resolvePage!: (value: unknown) => void
  first.requests.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolvePage = resolve
      }),
  )
  await first.agent.start()
  expect(first.agent.connectionStatus().pendingTimelineGaps).toBe(1)
  resolvePage({ chunk: [event(1)] })
  await vi.waitFor(() => expect(first.agent.connectionStatus().pendingTimelineGaps).toBe(0))
  expect(first.received.has('$1')).toBe(true)
  await first.close()
  const second = setup(dir)
  await second.agent.start()
  expect(second.requests).not.toHaveBeenCalled()
})

it('marks a failed live batch for recovery before accepting a newer sync', async () => {
  const x = setup(directory())
  x.requests.mockResolvedValueOnce({ chunk: [event(1)] })
  await x.agent.start()
  x.agent.client.once('room.message', () => {
    throw new Error('interrupted')
  })
  await expect(x.sync('a', [event(1)])).rejects.toThrow('interrupted')
  await x.sync('b', [event(2)])
  expect(x.requests.mock.calls[0]?.[2]).toMatchObject({ from: 'a', to: 'saved' })
  expect(x.received).toEqual(new Set(['$1', '$2']))
})

const day = 86_400_000

function failed(agent: HeardAgent, n: number, ts: number) {
  agent.client.emit('room.failed_decryption', room, {
    ...event(n),
    origin_server_ts: ts,
    type: 'm.room.encrypted',
    content: { algorithm: 'm.megolm.v1.aes-sha2', session_id: 'key-' + n, ciphertext: 'sealed' },
  })
}

function recover(agent: HeardAgent) {
  return (agent as unknown as { recoverActivity(): Promise<void> }).recoverActivity()
}

it('archives old Direct Chat missing keys across restart and retires them on key arrival without replay', async () => {
  const dir = directory()
  const a = setup(dir)
  const old = Date.now() - 8 * day
  const decrypt = vi.fn().mockRejectedValue(Error('Unknown message index'))
  Object.assign(a.agent.client.crypto!, { decryptRoomEvent: decrypt })
  failed(a.agent, 1, old)
  await recover(a.agent)
  await recover(a.agent)
  expect(decrypt).toHaveBeenCalledTimes(1)
  expect(a.agent.connectionStatus()).toMatchObject({
    pendingDecryption: 0,
    deferredDirectHistory: 0,
    archivedDirectHistory: 1,
    deferredProfileHistory: 0,
    undecryptableEvents: 1,
  })
  await a.close()
  const b = setup(dir)
  Object.assign(b.agent.client.crypto!, { decryptRoomEvent: decrypt })
  b.agent.client.emit('to_device.decrypted', {
    type: 'm.room_key',
    content: { room_id: room, session_id: 'unrelated' },
  })
  await recover(b.agent)
  expect(decrypt).toHaveBeenCalledTimes(1)
  b.agent.client.emit('to_device.decrypted', {
    type: 'm.room_key',
    content: { room_id: room, session_id: 'key-1' },
  })
  decrypt.mockResolvedValueOnce({ raw: { ...event(1), origin_server_ts: old } })
  await recover(b.agent)
  expect(decrypt).toHaveBeenCalledTimes(2)
  expect(b.received.size).toBe(0)
  expect(b.agent.connectionStatus().undecryptableEvents).toBe(0)
})

it('keeps live retries at the seven-day boundary and skips archived rows on the daily sweep', async () => {
  const x = setup(directory())
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const decrypt = vi.fn().mockRejectedValue(Error('Missing room key'))
    Object.assign(x.agent.client.crypto!, { decryptRoomEvent: decrypt })
    failed(x.agent, 1, now - 7 * day)
    failed(x.agent, 2, now - 7 * day - 1)
    await recover(x.agent)
    expect(x.agent.connectionStatus()).toMatchObject({
      pendingDecryption: 1,
      deferredDirectHistory: 0,
      archivedDirectHistory: 1,
    })
    decrypt.mockResolvedValueOnce({ raw: { ...event(1), origin_server_ts: now - 7 * day } })
    await recover(x.agent)
    expect([...x.received]).toEqual(['$1'])
    clock.mockReturnValue(now + day - 1)
    await recover(x.agent)
    expect(decrypt).toHaveBeenCalledTimes(3)
    clock.mockReturnValue(now + day)
    await recover(x.agent)
    await recover(x.agent)
    expect(decrypt).toHaveBeenCalledTimes(3)
    expect(x.agent.connectionStatus()).toMatchObject({
      pendingDecryption: 0,
      deferredDirectHistory: 0,
      archivedDirectHistory: 1,
    })
  } finally {
    clock.mockRestore()
  }
})

it('skips stale owner messages on sync, backfill and initial successful retry', async () => {
  const x = setup(directory())
  const old = Date.now() - 8 * day
  const stale = { ...event(1), origin_server_ts: old }
  await x.agent.start()
  await x.sync('new', [stale, event(2)])
  x.requests.mockResolvedValueOnce({ chunk: [{ ...stale, event_id: '$3' }] })
  await x.agent.refreshActivity(room)
  Object.assign(x.agent.client.crypto!, {
    decryptRoomEvent: vi.fn().mockResolvedValue({ raw: { ...stale, event_id: '$4' } }),
  })
  failed(x.agent, 4, old)
  await recover(x.agent)
  expect([...x.received]).toEqual(['$2'])
  expect(x.agent.connectionStatus().undecryptableEvents).toBe(0)
})
