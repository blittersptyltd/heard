import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HermesDesktopSync } from '../src/hermes-desktop-sync.js'
import { LocalStore } from '../src/local-store.js'
import type { HermesTranscript } from '../src/hermes-transcript.js'

const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((fn) => fn()))
const config = {
  ownerUserId: '@owner:test',
  socialUserId: '@bot:test',
  roomId: '!private:test',
  sessionId: 'bot',
  profile: 'demo',
  gatewayUrl: 'file:///private/profile',
  activatedAt: 1000,
}
const row = (id: string, role: 'user' | 'assistant', timestamp: number, submissionId?: string) => ({
  id,
  role,
  timestamp,
  text: `Text ${id}`,
  submissionId,
})
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-desktop-sync-'))
  const store = new LocalStore(join(dir, 'state.db'))
  cleanup.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const hermes = {
    probe: vi.fn(),
    submit: vi.fn(),
    status: vi.fn(),
    botSession: vi.fn(async () => 'bot'),
    transcript: vi.fn<(session: string, cursor?: string) => Promise<HermesTranscript>>(),
  }
  const room = {
    authorised: vi.fn(async () => true),
    send: vi.fn<(text: string, id: string) => Promise<void>>().mockResolvedValue(undefined),
  }
  const page = (rows: HermesTranscript['rows'], cursor = 'next', reset = false) =>
    hermes.transcript.mockResolvedValue({ session: 'bot', rows, cursor, reset })
  return {
    store,
    hermes,
    room,
    page,
    make: (now = 10_000) => new HermesDesktopSync(store, config, hermes, room, () => now),
  }
}

it('skips old history and Heard echoes across pages, including after a restart', async () => {
  const x = setup()
  const sync = x.make()
  x.page([
    row('old', 'user', 1),
    row('heard', 'user', 11, 'heard-job'),
    row('reply', 'assistant', 12),
  ])
  await sync.tick()
  x.page([
    row('more-heard', 'assistant', 13),
    row('desktop', 'user', 14),
    row('answer', 'assistant', 15),
  ])
  await x.make(99_000).tick()
  expect(x.hermes.transcript).toHaveBeenLastCalledWith('bot', 'next')
  expect(x.room.send.mock.calls.map(([text]) => text.split('\n\n')[1])).toEqual([
    'Text desktop',
    'Text answer',
  ])
  expect(x.room.send.mock.calls[0]![0]).toContain('You · Hermes Desktop')
  expect(x.hermes.submit).not.toHaveBeenCalled()
})

it('advances empty filtered pages and preserves origin for the next assistant page', async () => {
  const x = setup()
  const sync = x.make()
  x.page([row('desktop', 'user', 11)], 'one')
  await sync.tick()
  x.page([], 'two')
  await sync.tick()
  x.page([row('answer', 'assistant', 12)], 'three')
  await sync.tick()
  expect(x.hermes.transcript).toHaveBeenLastCalledWith('bot', 'two')
  expect(x.room.send).toHaveBeenCalledTimes(2)
})

it('deduplicates a reset replay while retaining repeated text at different times', async () => {
  const x = setup()
  const sync = x.make()
  const first = row('desktop', 'user', 11)
  x.page([first])
  await sync.tick()
  x.page(
    [
      { ...first, id: 'copied' },
      { ...first, id: 'again', timestamp: 12 },
    ],
    'replayed',
    true,
  )
  await sync.tick()
  expect(x.room.send).toHaveBeenCalledTimes(2)
  expect(x.room.send.mock.calls[0]![1]).not.toBe(x.room.send.mock.calls[1]![1])
})

it('retries partial sends with stable action IDs without advancing the cursor', async () => {
  const x = setup()
  const sync = x.make()
  x.page([{ ...row('desktop', 'user', 11), text: 'x'.repeat(8000) }])
  x.room.send.mockResolvedValueOnce().mockRejectedValueOnce(new Error('uncertain delivery'))
  await expect(sync.tick()).rejects.toThrow('uncertain delivery')
  await x.make(99_000).tick()
  expect(x.hermes.transcript.mock.calls).toEqual([
    ['bot', undefined],
    ['bot', undefined],
  ])
  expect(x.room.send.mock.calls[0]).toEqual(x.room.send.mock.calls[2])
  expect(x.room.send.mock.calls[1]).toEqual(x.room.send.mock.calls[3])
})

it('stops disclosing immediately when membership changes, then safely resumes', async () => {
  const x = setup()
  const sync = x.make()
  x.page([row('desktop', 'user', 11), row('answer', 'assistant', 12)])
  x.room.authorised
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
  await sync.tick()
  expect(x.room.send).toHaveBeenCalledTimes(1)
  await sync.tick()
  expect(x.room.send).toHaveBeenCalledTimes(2)
  expect(x.hermes.transcript).toHaveBeenLastCalledWith('bot', undefined)
})

it('fails closed for a changed binding or a transcript from another session', async () => {
  const x = setup()
  const sync = x.make()
  x.hermes.botSession.mockResolvedValueOnce('other')
  await expect(sync.tick()).rejects.toThrow('Bot Chat changed')
  expect(x.hermes.transcript).not.toHaveBeenCalled()
  x.hermes.transcript.mockResolvedValue({
    session: 'other',
    rows: [row('u', 'user', 11)],
    cursor: 'x',
    reset: false,
  })
  await expect(sync.tick()).rejects.toThrow('Unexpected transcript session')
  expect(x.room.send).not.toHaveBeenCalled()
})

it('does not infer the origin of assistant-only rows after a reset', async () => {
  const x = setup()
  const sync = x.make()
  x.page([row('desktop', 'user', 11)])
  await sync.tick()
  x.page([row('unknown', 'assistant', 12)], 'reset', true)
  await sync.tick()
  expect(x.room.send).toHaveBeenCalledTimes(1)
})
