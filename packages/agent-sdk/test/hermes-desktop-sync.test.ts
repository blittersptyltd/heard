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
  const empty = { session: 'bot', rows: [], cursor: 'end', reset: false }
  const hermes = {
    probe: vi.fn(),
    submit: vi.fn(),
    status: vi.fn(),
    botSession: vi.fn(async () => 'bot'),
    transcript: vi
      .fn<(session: string, cursor?: string) => Promise<HermesTranscript>>()
      .mockResolvedValue(empty),
    live: vi.fn(async () => ({
      session: 'bot',
      text: 'Live reply',
      active: true,
      phase: 'replying' as const,
    })),
  }
  const room = {
    authorised: vi.fn(async () => true),
    send: vi.fn(),
    mirror: vi
      .fn<(content: Record<string, unknown>, id: string, notify?: boolean) => Promise<void>>()
      .mockResolvedValue(),
    live: vi.fn(),
  }
  const page = (rows: HermesTranscript['rows'], cursor = 'next', reset = false) =>
    hermes.transcript.mockResolvedValueOnce({ session: 'bot', rows, cursor, reset })
  return {
    store,
    hermes,
    room,
    page,
    make: (now = 10_000) => new HermesDesktopSync(store, { ...config }, hermes, room, () => now),
  }
}
it('mirrors old and new messages from both surfaces in canonical order, with original roles and times', async () => {
  const x = setup()
  x.store.set('hermes_submission:heard-job', ['$heard'])
  x.page([
    row('old', 'user', 1),
    row('heard', 'user', 11, 'heard-job'),
    row('reply', 'assistant', 11),
  ])
  await x.make().tick()
  const rows = x.room.mirror.mock.calls.map(([value]) => value).filter((value) => !value.commit)
  expect(rows.map(({ role, timestamp, index }) => [role, timestamp, index])).toEqual([
    ['user', 1000, 0],
    ['user', 11000, 1],
    ['assistant', 11000, 2],
  ])
  expect(rows[1]?.sourceEventIds).toEqual(['$heard'])
  expect(rows[2]?.sourceEventIds).toEqual(['$heard'])
  expect(x.room.send).not.toHaveBeenCalled()
  expect(x.hermes.submit).not.toHaveBeenCalled()
  await x.make().streamTick()
  expect(x.room.live).toHaveBeenCalledWith(expect.objectContaining({ text: 'Live reply' }))
  await x.make(99_000).tick()
  expect(x.hermes.transcript).toHaveBeenLastCalledWith('bot', 'end')
})
it('replays a compaction in a new generation and commits only when caught up', async () => {
  const x = setup()
  const sync = x.make()
  x.page([row('original', 'user', 11)])
  await sync.tick()
  x.page([row('copied', 'user', 11)], 'replay', true)
  await sync.tick()
  const commits = x.room.mirror.mock.calls.map(([v]) => v).filter((v) => v.commit)
  expect(commits[1]!.epoch).toBeGreaterThan(commits[0]!.epoch as number)
  expect(commits[1]!.total).toBe(1)
})
it('retries partial chunks with identical action IDs and no cursor advance', async () => {
  const x = setup()
  const long = { ...row('one', 'user', 1), text: '😀'.repeat(8000) }
  x.page([long])
  x.room.mirror.mockResolvedValueOnce().mockRejectedValueOnce(new Error('uncertain'))
  await expect(x.make().tick()).rejects.toThrow('uncertain')
  x.page([long])
  await x.make(99000).tick()
  expect(x.hermes.transcript.mock.calls[1]).toEqual(['bot', undefined])
  expect(x.room.mirror.mock.calls[0]).toEqual(x.room.mirror.mock.calls[2])
  expect(x.room.mirror.mock.calls[1]).toEqual(x.room.mirror.mock.calls[3])
  expect(Buffer.byteLength(JSON.stringify(x.room.mirror.mock.calls[0]![0]))).toBeLessThan(32000)
})
it('stops disclosure on membership changes and refuses a foreign session', async () => {
  const x = setup()
  x.page([row('one', 'user', 1), row('two', 'assistant', 2)])
  x.room.authorised
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
  await x.make().tick()
  expect(x.room.mirror).toHaveBeenCalledTimes(1)
  x.hermes.botSession.mockResolvedValueOnce('foreign')
  await expect(x.make().tick()).rejects.toThrow('Bot Chat changed')
  x.hermes.transcript.mockResolvedValueOnce({
    session: 'foreign',
    rows: [],
    reset: false,
    cursor: 'x',
  })
  await expect(x.make().tick()).rejects.toThrow('Unexpected transcript session')
})
it('does not mistake filtered pages for the end of history', async () => {
  const x = setup()
  x.hermes.transcript.mockResolvedValueOnce({
    session: 'bot',
    rows: [],
    reset: true,
    cursor: 'tools',
    caughtUp: false,
  })
  x.page([row('after-tools', 'assistant', 1)])
  await x.make().tick()
  expect(x.room.mirror.mock.calls.map(([r]) => r.text).filter(Boolean)).toEqual([
    'Text after-tools',
  ])
  expect(x.hermes.transcript.mock.calls[1]).toEqual(['bot', 'tools'])
})

it('uploads explicit Desktop images once and reuses the encrypted attachment during replay', async () => {
  const x = setup()
  const image = { file: { url: 'mxc://test/image' }, info: { mimetype: 'image/png', size: 12 } }
  const displayImage = vi.fn(async () => ({ data: 'aW1hZ2U=', mimetype: 'image/png' }))
  const mirrorImage = vi.fn(async () => image)
  const imageRow = {
    ...row('image', 'assistant', 1),
    text: 'A photo\nMEDIA:/photo.png',
    images: [{ id: 'image-key', reference: 'MEDIA:/photo.png' }],
  }
  x.page([imageRow])
  const sync = new HermesDesktopSync(x.store, config, { ...x.hermes, displayImage }, {
    ...x.room,
    mirrorImage,
  } as never)
  await sync.tick()
  expect(x.room.mirror.mock.calls[0]![0]).toMatchObject({ text: 'A photo', images: [image] })
  x.page([imageRow], 'rewritten', true)
  await sync.tick()
  expect(displayImage).toHaveBeenCalledTimes(1)
  expect(mirrorImage).toHaveBeenCalledTimes(1)
})

it('delivers current Desktop and Heard turns before historical catch-up and deduplicates unchanged snapshots', async () => {
  const x = setup()
  x.store.set('hermes_submission:heard-current', ['$current'])
  const recent = vi.fn(async () => ({
    session: 'bot',
    rows: [
      row('desktop', 'user', 20),
      row('current', 'user', 21, 'heard-current'),
      row('answer', 'assistant', 22),
    ],
  }))
  Object.assign(x.hermes, { recent })
  await x.make(30000).recentTick()
  expect(x.hermes.transcript).not.toHaveBeenCalled()
  const sent = x.room.mirror.mock.calls.map(([content]) => content)
  expect((sent[0]!.rows as { text: string }[]).map((row) => row.text)).toEqual([
    'Text desktop',
    'Text current',
    'Text answer',
  ])
  expect(sent.at(-1)).toMatchObject({ recent: true, commit: true, total: 3 })
  expect((sent[0]!.rows as { sourceEventIds: string[] }[])[2]?.sourceEventIds).toEqual(['$current'])
  expect(sent).toHaveLength(1)
  const before = x.room.mirror.mock.calls.length
  await x.make(40000).recentTick()
  expect(x.room.mirror).toHaveBeenCalledTimes(before)
  expect(x.hermes.submit).not.toHaveBeenCalled()
  const observed = x.store.db
    .prepare("select value from local_state where key like 'hermes_mirror:%:recent-observed-at'")
    .get()
  expect(JSON.parse(String(observed?.value))).toBe(40000)
})

it('bounds a self-contained recent snapshot by encoded bytes and retries uncertain sends with the same ID', async () => {
  const x = setup()
  Object.assign(x.hermes, {
    recent: vi.fn(async () => ({
      session: 'bot',
      rows: [
        row('older', 'user', 1),
        { ...row('long', 'assistant', 2), text: '😀\n"'.repeat(20000) },
      ],
    })),
  })
  x.room.mirror.mockRejectedValueOnce(new Error('uncertain'))
  await expect(x.make(30000).recentTick()).rejects.toThrow('uncertain')
  await x.make(40000).recentTick()
  expect(x.room.mirror.mock.calls[0]).toEqual(x.room.mirror.mock.calls[1])
  const content = x.room.mirror.mock.calls[1]![0]
  expect(Buffer.byteLength(JSON.stringify(content))).toBeLessThanOrEqual(36000)
  expect(content).toMatchObject({ total: 1, rows: [{ rowId: 'long' }] })
  expect((content.rows as { text: string }[])[0]!.text).toContain('[Long reply:')
  await x.make(60000).recentTick()
  expect(x.room.mirror).toHaveBeenCalledTimes(3) // Refresh for newly opened clients during backfill.
})

it('alerts once for a new assistant reply across refreshes and connector restarts', async () => {
  const x = setup()
  const rows = [row('old', 'assistant', 10)]
  Object.assign(x.hermes, { recent: async () => ({ session: 'bot', rows }) })
  const check = async (now: number, notify: boolean) => {
    await x.make(now).recentTick()
    expect(x.room.mirror.mock.lastCall?.[2]).toBe(notify)
  }
  await check(30000, false)
  rows.push(row('question', 'user', 31))
  await check(32000, false)
  rows.push(row('reply', 'assistant', 20)) // Timestamp can precede the latest heartbeat.
  await check(34000, true)
  await check(55000, false)
  rows.unshift(row('history', 'assistant', 5))
  await check(56000, false)
  rows.push(row('offline-replay', 'assistant', 60))
  await check(660000, false)
})

it('shares a pending mirror session lookup then rechecks the binding on the next poll', async () => {
  const x = setup(),
    sync = x.make()
  let release!: (session: string) => void
  x.hermes.botSession.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve
    }),
  )
  const first = Promise.all([sync.tick(), sync.streamTick()])
  await vi.waitFor(() => expect(x.hermes.botSession).toHaveBeenCalledTimes(1))
  release('bot')
  await first
  x.hermes.botSession.mockResolvedValueOnce('different')
  await sync.streamTick()
  expect(x.hermes.botSession).toHaveBeenCalledTimes(2)
  expect(x.hermes.live).toHaveBeenCalledTimes(1)
})

it('yields after a committed history page while a recent reply is being fetched', async () => {
  const x = setup()
  let finishRecent!: (page: HermesTranscript) => void
  const recent = vi.fn(
    () =>
      new Promise<HermesTranscript>((resolve) => {
        finishRecent = resolve
      }),
  )
  Object.assign(x.hermes, { recent })
  const sync = x.make()
  let foreground!: Promise<void>
  x.hermes.transcript.mockImplementationOnce(async () => {
    foreground = sync.recentTick()
    return {
      session: 'bot',
      rows: [row('one', 'user', 1)],
      cursor: 'page-two',
      reset: false,
      caughtUp: false,
    }
  })
  await sync.tick()
  expect(x.hermes.transcript).toHaveBeenCalledTimes(1)
  await vi.waitFor(() => expect(recent).toHaveBeenCalledOnce())
  finishRecent({ session: 'bot', rows: [], cursor: 'end', reset: false })
  await foreground
  await sync.tick()
  expect(x.hermes.transcript).toHaveBeenLastCalledWith('bot', 'page-two')
})
