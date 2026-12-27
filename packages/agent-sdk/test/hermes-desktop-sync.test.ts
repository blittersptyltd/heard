import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { HermesDesktopSync } from '../src/hermes-desktop-sync.js'
import { LocalStore } from '../src/local-store.js'
import type { HermesLive, HermesTranscript } from '../src/hermes-transcript.js'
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
    live: vi.fn(async (): Promise<HermesLive> => ({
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
  const sync = new HermesDesktopSync(
    x.store,
    config,
    { ...x.hermes, displayImage },
    {
      ...x.room,
      mirrorImage,
    } as never,
    () => 10000,
  )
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
  const sync = x.make(30000)
  expect(sync.hasPublishedReply('bot', '$current', 'Text answer')).toBe(false)
  await sync.recentTick()
  expect(sync.hasPublishedReply('bot', '$current', 'Text answer')).toBe(true)
  expect(sync.hasPublishedReply('bot', '$other', 'Text answer')).toBe(false)
  expect(sync.hasPublishedReply('bot', '$current', 'another answer')).toBe(false)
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
  expect(x.room.mirror).toHaveBeenCalledTimes(2) // An unchanged snapshot survives an idle restart.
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
  await x.make(55000).recentTick()
  expect(x.room.mirror).toHaveBeenCalledTimes(3)
  rows.unshift(row('history', 'assistant', 5))
  await check(56000, false)
  rows.push(row('offline-replay', 'assistant', 60))
  await check(660000, false)
})

it('keeps idle snapshots fresh locally and alerts on a delayed new answer', async () => {
  const x = setup()
  const rows = [row('old', 'user', 1)]
  Object.assign(x.hermes, { recent: async () => ({ session: 'bot', rows }) })
  for (const now of [30000, 60000, 900000, 1000000]) await x.make(now).recentTick()
  expect(x.room.mirror).toHaveBeenCalledOnce()
  rows.push(row('delayed', 'assistant', 2))
  await x.make(1000100).recentTick()
  expect(x.room.mirror).toHaveBeenCalledTimes(2)
  expect(x.room.mirror.mock.lastCall?.[2]).toBe(true)
})

it('republishes once if a new history generation supersedes the recent snapshot', async () => {
  const x = setup()
  Object.assign(x.hermes, {
    recent: async () => ({ session: 'bot', rows: [row('old', 'user', 1)] }),
  })
  await x.make(30000).recentTick()
  await x.make(40000).tick()
  await x.make(50000).recentTick()
  await x.make(90000).recentTick()
  expect(x.room.mirror.mock.calls.filter(([content]) => content.recent)).toHaveLength(2)
})

it('skips expired rows and attachments in both mirrors while preserving cursors and reply sources', async () => {
  const x = setup()
  const now = 8 * 86400 * 1000
  const old = {
    ...row('old', 'user', 86399, 'job'),
    images: [{ id: 'old-image', reference: 'photo' }],
  }
  const reply = row('answer', 'assistant', 86400)
  const displayImage = vi.fn()
  const mirrorImage = vi.fn()
  x.store.set('hermes_submission:job', ['$source'])
  Object.assign(x.hermes, {
    displayImage,
    recent: async () => ({ session: 'bot', rows: [old, reply] }),
  })
  Object.assign(x.room, { mirrorImage })
  x.page([old], 'past')
  x.page([reply], 'current')
  const sync = x.make(now)
  await sync.recentTick()
  await sync.tick()
  expect(x.hermes.transcript.mock.calls.map(([, cursor]) => cursor)).toEqual([
    undefined,
    'past',
    'current',
  ])
  expect(displayImage).not.toHaveBeenCalled()
  expect(mirrorImage).not.toHaveBeenCalled()
  const sent = x.room.mirror.mock.calls.map(([content]) => content)
  const expected = { rowId: 'answer', sourceEventIds: ['$source'] }
  expect(sent).toHaveLength(3)
  expect(sent[0]).toMatchObject({ recent: true, total: 1, rows: [expected] })
  expect(sent[1]).toMatchObject({ ...expected, index: 1 })
  expect(sent[2]).toMatchObject({ commit: true, total: 2 })
})

it('removes native image paths and screenshot labels without editing ordinary prose', async () => {
  const x = setup()
  const marker =
    '[Image attached at: /home/test/.hermes/cache/documents/native-inputs/abc/sample.jpg]'
  x.page([
    {
      ...row('a', 'user', 1),
      text: 'My caption\n\n' + marker + '\n' + marker + '\n[screenshot]\n[screenshot]',
    },
    { ...row('b', 'user', 2), text: 'Can you explain [screenshot]?' },
    { ...row('c', 'assistant', 3), text: '[screenshot]' },
  ])
  await x.make().tick()
  expect(
    x.room.mirror.mock.calls.filter(([value]) => !value.commit).map(([value]) => value.text),
  ).toEqual(['My caption', 'Can you explain [screenshot]?', '[screenshot]'])
})

it('counts commas, escaped characters and multibyte text within the recent snapshot limit', async () => {
  const x = setup()
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...row(String(i), 'user', i + 1),
    text: '🎧"\n'.repeat(100),
  }))
  const sync = new HermesDesktopSync(
    x.store,
    config,
    { ...x.hermes, recent: async () => ({ session: 'bot', rows }) },
    x.room,
    () => 100000,
  )
  await sync.recentTick()
  await sync.recentTick()
  expect(x.room.mirror).toHaveBeenCalledTimes(1)
  const payload = x.room.mirror.mock.calls[0]![0]
  const kept = payload['rows'] as { rowId: string }[]
  expect(kept.length).toBeGreaterThan(1)
  expect(kept.length).toBeLessThan(100)
  expect(kept.at(-1)?.rowId).toBe('99')
  expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(36000)
  expect(
    Buffer.byteLength(JSON.stringify({ ...payload, rows: [kept[0], ...kept] })),
  ).toBeGreaterThan(36000)
})

it('shares simultaneous preflight reads but rechecks before publishing and on the next poll', async () => {
  const x = setup()
  const recent = async () => ({ session: 'bot', rows: [row('new', 'user', 2)] })
  const sync = new HermesDesktopSync(x.store, config, { ...x.hermes, recent }, x.room, () => 10000)
  x.room.authorised.mockResolvedValueOnce(true).mockResolvedValue(false)
  await Promise.all([sync.streamTick(), sync.recentTick()])
  expect(x.hermes.botSession).toHaveBeenCalledTimes(1)
  expect(x.room.authorised).toHaveBeenCalledTimes(3)
  expect(x.room.live).not.toHaveBeenCalled()
  expect(x.room.mirror).not.toHaveBeenCalled()
  x.room.authorised.mockResolvedValue(true)
  await sync.streamTick()
  expect(x.hermes.botSession).toHaveBeenCalledTimes(2)
  expect(x.room.live).toHaveBeenCalledOnce()
})

function adaptiveSetup() {
  const x = setup()
  let now = 10000
  const botSessionState = vi
    .fn<() => Promise<{ id: string; revision?: string }>>()
    .mockResolvedValue({ id: 'bot', revision: 'tip-1' })
  const recent = vi.fn(async () => ({ session: 'bot', rows: [row('1', 'assistant', 1)] }))
  const sync = new HermesDesktopSync(
    x.store,
    { ...config },
    { ...x.hermes, botSessionState, recent },
    x.room,
    () => now,
  )
  return {
    ...x,
    sync,
    recent,
    botSessionState,
    advance: (ms: number) => {
      now += ms
    },
  }
}

it('checks access and identity every tick but reads an idle page only twice a minute', async () => {
  const x = adaptiveSetup()
  for (let i = 0; i < 12; i++) {
    await x.sync.recentTick()
    x.advance(5000)
  }
  expect(x.recent).toHaveBeenCalledTimes(2)
  expect(x.botSessionState).toHaveBeenCalledTimes(12)
  expect(x.room.authorised).toHaveBeenCalledTimes(13)
  expect(x.room.mirror).toHaveBeenCalledOnce()
  x.botSessionState.mockResolvedValue({ id: 'bot', revision: 'tip-2' })
  await x.sync.recentTick()
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(3)
  x.botSessionState.mockResolvedValue({ id: 'bot' })
  await x.sync.recentTick()
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(5)
})

it('refreshes after interrupted checks, identity changes and failed sends', async () => {
  const x = adaptiveSetup()
  await x.sync.recentTick()
  x.room.authorised.mockResolvedValueOnce(false)
  await x.sync.recentTick()
  await x.sync.recentTick()
  x.botSessionState.mockResolvedValueOnce({ id: 'foreign', revision: 'tip-1' })
  await x.sync.recentTick()
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(3)
  x.sync.invalidateRecent()
  x.recent.mockResolvedValue({ session: 'bot', rows: [row('2', 'assistant', 3)] })
  x.room.mirror.mockRejectedValueOnce(new Error('offline'))
  await expect(x.sync.recentTick()).rejects.toThrow('offline')
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(5)
  expect(x.room.mirror.mock.calls[1]?.[1]).toBe(x.room.mirror.mock.calls[2]?.[1])
})

it('keeps invalidations arriving during a page read and observes live and cursor changes', async () => {
  const x = adaptiveSetup()
  x.recent.mockImplementationOnce(async () => {
    x.sync.invalidateRecent()
    return { session: 'bot', rows: [] }
  })
  await x.sync.recentTick()
  await x.sync.recentTick()
  await x.sync.streamTick()
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(3)
  await x.sync.tick()
  await x.sync.recentTick()
  x.page([row('new', 'user', 2)])
  await x.sync.tick()
  await x.sync.recentTick()
  x.page([], 'replacement', true)
  await x.sync.tick()
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(6)
})

it('expires old rows at the seven day boundary and recovers equal-count edits', async () => {
  const x = adaptiveSetup()
  x.advance(7 * 86400000 - 9000)
  await x.sync.recentTick()
  x.advance(5000)
  await x.sync.recentTick()
  expect(x.room.mirror.mock.lastCall?.[0].rows).toEqual([])
  x.recent.mockResolvedValue({ session: 'bot', rows: [row('replacement', 'assistant', 120)] })
  x.advance(30000)
  await x.sync.recentTick()
  expect(x.room.mirror.mock.lastCall?.[0].rows).toMatchObject([{ rowId: 'replacement' }])
})

it('keeps Liven context out of both recent snapshots and historical chunks', async () => {
  const x = setup()
  const card =
    '\n\nLiven character reference (voice and background only):\nMEDIA:/private/avatar.jpg\n' +
    'private'.repeat(900)
  const demand = 'Liven character reference: {"voice":"private"}'
  const caption = 'Here is my question\n\nOwner message:\nAnother line'
  const rows = [
    {
      ...row('a', 'user', 1, 'heard-job'),
      text: card + '\n\nOwner message:\n' + caption,
      images: [{ id: 'card-image', reference: 'MEDIA:/private/avatar.jpg' }],
    },
    {
      ...row('b', 'user', 2),
      text:
        demand +
        '\r\n\r\nOwner message:\r\nPhoto\n\n[Image attached at: /private/photo.jpg]\n[screenshot]',
    },
    { ...row('c', 'user', 3), text: 'Ordinary note\n\nOwner message:\nHello' },
    {
      ...row('d', 'assistant', 4),
      text: 'Liven character reference: quoted\n\nOwner message:\nExample',
    },
  ]
  x.store.set('hermes_submission:heard-job', ['$source'])
  x.page(rows)
  const displayImage = vi.fn()
  Object.assign(x.hermes, { displayImage, recent: async () => ({ session: 'bot', rows }) })
  Object.assign(x.room, { mirrorImage: vi.fn() })
  const sync = x.make()
  await sync.recentTick()
  await sync.tick()
  expect(displayImage).not.toHaveBeenCalled()
  const sent = x.room.mirror.mock.calls.map(([v]) => v)
  const expected = [
    { text: caption, sourceEventIds: ['$source'] },
    { text: 'Photo' },
    { text: rows[2]!.text },
    { text: rows[3]!.text },
  ]
  expect(JSON.stringify(sent)).not.toContain('private')
  expect(sent.find((v) => v.recent)?.rows).toMatchObject(expected)
  expect(sent.filter((v) => !v.commit)).toMatchObject(expected)
})

it('batches visible native rows and reuses them across maintenance, edits and deletions', async () => {
  const x = setup()
  Object.assign(x.hermes, { windowedHistory: true })
  const a = row('a', 'user', 1),
    b = row('b', 'assistant', 2)
  const tool = { ...row('tool', 'assistant', 2), kind: 'activity' as const }
  const sync = x.make()
  x.page([a, tool], 'p', true)
  x.page([b])
  expect(await sync.tick()).toBe(true)
  const writes = () => x.room.mirror.mock.calls.map(([data]) => data)
  expect(writes()).toMatchObject([
    { batch: [{ rowId: 'a' }, { rowId: 'b' }] },
    { commit: true, ranges: [[0, 2]] },
  ])
  x.page([a, { ...tool, text: 'trimmed' }, b], 'p2', true)
  await x.make().tick()
  expect(writes()).toHaveLength(2)
  x.page([a, { ...b, text: 'edited' }], 'p3', true)
  await sync.tick()
  expect(writes().slice(2)).toMatchObject([
    { batch: [{ text: 'edited' }] },
    {
      ranges: [
        [0, 1],
        [2, 1],
      ],
    },
  ])
  x.page([a], 'p4', true)
  await sync.tick()
  expect(writes().slice(4)).toMatchObject([{ total: 1, ranges: [[0, 1]] }])
  x.page([row('c', 'assistant', 3)])
  await sync.tick()
  expect(writes().slice(5)).toMatchObject([
    { batch: [{ rowId: 'c' }] },
    {
      ranges: [
        [0, 1],
        [3, 1],
      ],
    },
  ])
})
it('keeps the committed cursor on a failed batch and retries with isolated slots', async () => {
  const x = setup()
  Object.assign(x.hermes, { windowedHistory: true })
  const sync = x.make()
  const page = () =>
    x.page([{ ...row('long', 'assistant', 2), text: '🎤'.repeat(17000) }], 'next', true)
  page()
  x.room.mirror.mockResolvedValueOnce().mockRejectedValueOnce(new Error('interrupted'))
  await expect(sync.tick()).rejects.toThrow('interrupted')
  page()
  await sync.tick()
  expect(x.hermes.transcript.mock.calls[1]?.[1]).toBeUndefined()
  for (const [content] of x.room.mirror.mock.calls)
    expect(Buffer.byteLength(JSON.stringify(content))).toBeLessThan(39000)
  expect(x.room.mirror.mock.calls.at(-1)?.[0]).toMatchObject({ commit: true, ranges: [[1, 1]] })
})
it('retains the source of a recent reply across the seven-day cutoff', async () => {
  const x = setup()
  Object.assign(x.hermes, { windowedHistory: true })
  x.store.set('hermes_submission:origin', ['$owner'])
  x.page([row('old', 'user', 1, 'origin'), row('new', 'assistant', 86400)], 'p', true)
  await x.make(7 * 86400000 + 5000).tick()
  expect(x.room.mirror.mock.calls[0]?.[0]).toMatchObject({
    batch: [{ rowId: 'new', sourceEventIds: ['$owner'] }],
  })
})

it('wakes the recent reader on completion, including while reading, but ignores repeated final previews', async () => {
  const x = adaptiveSetup()
  const saved: HermesLive = {
    session: 'bot',
    active: false,
    phase: 'saving',
    text: 'A photo\nMEDIA:/photo.png',
  }
  const live = x.hermes.live.mockResolvedValue(saved)
  // A completion partway through the read must not be lost even with unchanged revision.
  const waiting = x.sync.recentWake
  x.recent.mockImplementationOnce(async () => {
    await x.sync.streamTick()
    return { session: 'bot', rows: [] }
  })
  await x.sync.recentTick()
  expect(waiting.aborted).toBe(true)
  expect(x.sync.recentWake.aborted).toBe(true)
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(2)
  await x.sync.streamTick()
  expect(x.sync.recentWake.aborted).toBe(false)
  await x.sync.recentTick()
  expect(x.recent).toHaveBeenCalledTimes(2)
  live.mockResolvedValueOnce({ ...saved, active: true, phase: 'working', text: '' })
  await x.sync.streamTick()
  await x.sync.streamTick()
  expect(x.sync.recentWake.aborted).toBe(true)
})

function photoSetup() {
  const x = setup()
  const photos = Array.from({ length: 12 }, (_, i) => ({
    ...row('photo' + i, 'assistant', i + 1),
    text: 'Photo\nMEDIA:/' + i + '.png',
    images: [{ id: 'image-' + i, reference: 'MEDIA:/' + i + '.png' }],
  }))
  const displayImage = vi.fn(async () => ({ data: 'YQ==', mimetype: 'image/png' }))
  const mirrorImage = vi.fn(async () => ({
    file: { url: 'mxc://test/image' },
    info: { mimetype: 'image/png', size: 12 },
  }))
  const recent = vi.fn(async () => ({ session: 'bot', rows: photos }))
  Object.assign(x.hermes, { displayImage, recent })
  Object.assign(x.room, { mirrorImage })
  return { ...x, sync: x.make(30000), photos, displayImage, mirrorImage, recent }
}

it('skips per-photo checks on encrypted cache hits and rechecks before publishing the snapshot', async () => {
  const x = photoSetup()
  x.recent.mockResolvedValueOnce({ session: 'bot', rows: x.photos.slice(0, 11) })
  await x.sync.recentTick()
  x.room.authorised.mockClear()
  await x.sync.recentTick()
  expect(x.room.authorised).toHaveBeenCalledTimes(3) // preflight, one new file, publication
  expect(x.displayImage).toHaveBeenCalledTimes(12)
  expect(x.mirrorImage).toHaveBeenCalledTimes(12)
  expect(x.room.mirror.mock.lastCall?.[0].total).toBe(12)
  x.room.authorised.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  x.recent.mockResolvedValueOnce({ session: 'bot', rows: x.photos.slice(1) })
  await x.sync.recentTick()
  expect(x.room.mirror).toHaveBeenCalledTimes(2)
})

it('shares an in-flight encrypted upload with history and allows retry after failure', async () => {
  const x = photoSetup()
  const rows = x.photos.slice(-1)
  x.recent.mockResolvedValue({ session: 'bot', rows })
  x.mirrorImage.mockRejectedValueOnce(new Error('offline'))
  await expect(x.sync.recentTick()).rejects.toThrow('offline')
  x.page(rows)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  x.displayImage.mockImplementationOnce(async () => {
    await gate
    return { data: 'YQ==', mimetype: 'image/png' }
  })
  const history = x.sync.tick()
  await vi.waitFor(() => expect(x.displayImage).toHaveBeenCalledTimes(2))
  const current = x.sync.recentTick()
  await vi.waitFor(() => expect(x.recent).toHaveBeenCalledTimes(2))
  release()
  await Promise.all([history, current])
  expect(x.displayImage).toHaveBeenCalledTimes(2)
  expect(x.mirrorImage).toHaveBeenCalledTimes(2)
  expect(x.room.mirror.mock.calls.some(([content]) => content.recent)).toBe(true)
  expect(x.room.mirror.mock.calls.some(([content]) => content.images)).toBe(true)
})

it('shows one private photo before the caption and reuses its encrypted upload on completion', async () => {
  const x = setup()
  const owner = row('41', 'user', 11, 'heard-job')
  const reference = 'MEDIA:/test/private.png'
  const rows: HermesTranscript['rows'] = [owner]
  // A follow-up tool becomes the latest terminal result before the caption arrives.
  const preview = vi.fn().mockResolvedValueOnce({
    reference,
    timestamp: 12000,
    png: async () => Buffer.from('test'),
  })
  const image = { file: { url: 'mxc://host/one' }, info: { mimetype: 'image/png', size: 4 } }
  const mirrorImage = vi.fn(async () => image)
  const displayImage = vi.fn()
  Object.assign(x.hermes, { recent: async () => ({ session: 'bot', rows }), displayImage })
  Object.assign(x.room, { mirrorImage })
  const sync = new HermesDesktopSync(x.store, config, x.hermes, x.room, () => 15000, true, preview)
  await sync.recentTick()
  expect(preview).not.toHaveBeenCalled()
  x.store.set('hermes_submission:heard-job', ['$request'])
  await sync.recentTick()
  await sync.recentTick()
  expect(x.room.mirror).toHaveBeenCalledTimes(2)
  const early = x.room.mirror.mock.calls.at(-1)![0]
  expect(early.rows).toMatchObject([
    { rowId: '41' },
    { role: 'assistant', text: '', images: [image], sourceEventIds: ['$request'] },
  ])
  expect(JSON.stringify(early)).not.toContain(reference)
  expect(sync.hasPublishedReply('bot', '$request', '')).toBe(false)
  rows.push({
    ...row('44', 'assistant', 14),
    text: 'Harbour\n' + reference,
    images: [{ id: 'final', reference }],
  })
  await sync.recentTick()
  expect(x.room.mirror.mock.calls.at(-1)![0].rows).toMatchObject([
    { rowId: '41' },
    { rowId: '44', text: 'Harbour', images: [image] },
  ])
  expect(x.room.mirror.mock.calls.at(-1)![0].total).toBe(2)
  expect(mirrorImage).toHaveBeenCalledTimes(1)
  expect(displayImage).not.toHaveBeenCalled()
  expect(sync.hasPublishedReply('bot', '$request', 'Harbour\n' + reference)).toBe(true)
  rows.pop()
  await sync.recentTick()
  expect(x.room.mirror.mock.calls.at(-1)![0].total).toBe(1)
})

it('skips a failed photo preview and checks membership again after reading the photo', async () => {
  const x = setup()
  x.store.set('hermes_submission:heard-job', ['$request'])
  Object.assign(x.hermes, {
    recent: async () => ({ session: 'bot', rows: [row('41', 'user', 11, 'heard-job')] }),
  })
  const mirrorImage = vi.fn()
  Object.assign(x.room, { mirrorImage })
  const preview = vi.fn(async () => ({
    reference: 'MEDIA:/test.png',
    timestamp: 12000,
    png: async () => {
      x.room.authorised.mockResolvedValue(false)
      return Buffer.from('test')
    },
  }))
  const sync = new HermesDesktopSync(x.store, config, x.hermes, x.room, () => 15000, true, preview)
  preview.mockRejectedValueOnce(new Error('local preview unavailable'))
  await sync.recentTick()
  expect(x.room.mirror.mock.calls[0]![0].total).toBe(1)
  await sync.recentTick()
  expect(preview).toHaveBeenCalledTimes(2)
  expect(mirrorImage).not.toHaveBeenCalled()
})

it('never carries an early photo into a different submission or owner event', async () => {
  const x = setup()
  const owner = row('41', 'user', 11, 'heard-job')
  const rows = [owner]
  x.store.set('hermes_submission:heard-job', ['$request'])
  Object.assign(x.hermes, { recent: async () => ({ session: 'bot', rows }) })
  Object.assign(x.room, { mirrorImage: async () => ({ file: { url: 'mxc://host/one' } }) })
  const preview = vi.fn().mockResolvedValueOnce({
    reference: 'MEDIA:/test.png',
    timestamp: 12000,
    png: async () => Buffer.from('test'),
  })
  const sync = new HermesDesktopSync(x.store, config, x.hermes, x.room, () => 15000, true, preview)
  await sync.recentTick()
  expect(x.room.mirror.mock.calls.at(-1)![0].total).toBe(2)
  x.store.set('hermes_submission:heard-job', ['$other'])
  await sync.recentTick()
  expect(x.room.mirror.mock.calls.at(-1)![0].total).toBe(1)
  rows[0] = row('42', 'user', 12, 'heard-next')
  x.store.set('hermes_submission:heard-next', ['$request'])
  await sync.recentTick()
  expect(x.room.mirror.mock.calls.at(-1)![0].total).toBe(1)
})
