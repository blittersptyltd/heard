import { expect, it } from 'vitest'
import type { MatrixEvent, Room } from 'matrix-js-sdk'
import type { HeardMessage } from '../src/client.js'
import { projectHermesMirror, hermesLive } from '../src/hermes-mirror.js'
const owner = '@owner:test',
  bot = '@bot:test'
const event = (content: object, sender = bot, encrypted = true, id = '$row') =>
  ({
    getType: () => 'au.heard.hermes.mirror',
    getContent: () => content,
    getSender: () => sender,
    isEncrypted: () => encrypted,
    isDecryptionFailure: () => false,
    isRedacted: () => false,
    getId: () => id,
    getTs: () => 11000,
  }) as unknown as MatrixEvent
const room = (extra = false) =>
  ({
    roomId: '!room:test',
    hasEncryptionStateEvent: () => true,
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.management' ? { getContent: () => ({ version: 1, owner }) } : null,
    },
    getMembers: () =>
      [owner, bot, ...(extra ? ['@other:test'] : [])].map((userId) => ({
        userId,
        membership: 'join',
      })),
  }) as unknown as Room
const row = (index: number, role: 'user' | 'assistant', text: string, patch = {}) => ({
  version: 1,
  session: 'bot',
  epoch: 1,
  index,
  startedAt: 10000,
  rowId: String(index),
  role,
  timestamp: 1000,
  text,
  part: 0,
  parts: 1,
  sourceEventIds: [],
  ...patch,
})
const commit = (epoch = 1) =>
  event(
    { version: 1, commit: true, session: 'bot', epoch, startedAt: 10000, total: 2 },
    bot,
    true,
    '$commit',
  )
const message = (eventId: string, ts: number, sender = owner): HeardMessage => ({
  eventId,
  ts,
  sender,
  roomId: '!room:test',
  body: eventId,
  wasEncrypted: true,
})
it('uses source order, original roles and timestamps, reconciles Heard echoes and keeps pending sends', () => {
  const events = [
    event(row(1, 'assistant', 'Reply'), bot, true, '$reply'),
    event(row(0, 'user', 'Hello', { sourceEventIds: ['$sent'] })),
    commit(),
  ]
  const ordinary = [message('$old', 10), message('$sent', 11000), message('$pending', 12000)]
  const result = projectHermesMirror(room(), events, ordinary)!
  expect(result.map((m) => [m.body, m.sender, m.ts])).toEqual([
    ['Hello', owner, 1000],
    ['Reply', bot, 1000],
    ['$pending', owner, 12000],
  ])
  expect(ordinary).toHaveLength(3) // Original history is retained, never mutated or redacted.
})
it('reconciles a saved reply part only with the matching source, session and complete answer', () => {
  const source = '$request'
  const fallback = { ...message('$fallback', 11000, bot), body: 'answer' }
  const receipt = {
    ...event(
      {
        msgtype: 'm.text',
        body: fallback.body,
        'au.heard.hermes.receipt': {
          digest: 'a'.repeat(64),
          version: 1,
          session: 'bot',
          sourceEventId: source,
          offset: 5,
          length: 11,
        },
      },
      bot,
      true,
      fallback.eventId,
    ),
    getType: () => 'm.room.message',
  } as unknown as MatrixEvent
  const view = (rows: MatrixEvent[]) =>
    projectHermesMirror(room(), [receipt, ...rows, commit()], [fallback])!
  expect(view([]).map((m) => m.body)).toEqual(['answer'])
  const reply = (sourceEventIds: string[], text: string) =>
    event(row(1, 'assistant', text, { sourceEventIds }))
  expect(view([reply([source], 'Full answer')]).map((m) => m.body)).toEqual(['Full answer'])
  expect(view([reply(['$other'], 'Full answer')])).toHaveLength(2)
  expect(view([reply([source], 'Other reply')])).toHaveLength(2)
  const rendered = row(1, 'assistant', 'Rendered photo', {
    sourceEventIds: [source],
    replyDigest: 'a'.repeat(64),
  })
  expect(view([snapshot(2, [rendered])]).map((m) => m.body)).toEqual(['Rendered photo'])
})
it('waits for complete chunks and a committed generation after rewrites', () => {
  const before = event(row(0, 'assistant', 'Old'))
  const first = event(row(0, 'assistant', 'New ', { epoch: 2, parts: 2 }))
  const second = event(row(0, 'assistant', 'reply', { epoch: 2, parts: 2, part: 1 }))
  expect(projectHermesMirror(room(), [before, commit(), first], [])?.[0]?.body).toBe('Old')
  expect(projectHermesMirror(room(), [before, commit(), first, commit(2)], [])).toEqual([])
  expect(
    projectHermesMirror(room(), [before, commit(), first, second, commit(2)], [])?.[0]?.body,
  ).toBe('New reply')
})
it('fails closed for unencrypted, owner-spoofed, foreign member and malformed projection events', () => {
  expect(
    projectHermesMirror(room(), [event(row(0, 'user', 'spoof'), owner), commit()], []),
  ).toEqual([])
  expect(
    projectHermesMirror(room(), [event(row(0, 'user', 'spoof'), bot, false), commit()], []),
  ).toEqual([])
  expect(projectHermesMirror(room(true), [event(row(0, 'user', 'spoof')), commit()], [])).toBeNull()
  expect(
    projectHermesMirror(
      room(),
      [event(row(0, 'user', 'spoof', { part: 3, parts: 1 })), commit()],
      [],
    ),
  ).toEqual([])
})
it('does not accept live data from an unbound control channel', () => {
  const channel = { ...room(), roomId: '!foreign:test' } as Room
  expect(hermesLive(room(), channel, 11000)).toBeNull()
})

it('preserves encrypted mirror images but refuses plain public media', () => {
  const image = {
    file: {
      url: 'mxc://test/image',
      v: 'v2',
      iv: 'iv',
      hashes: { sha256: 'hash' },
      key: { kty: 'oct', k: 'key', alg: 'A256CTR', ext: true, key_ops: ['decrypt'] },
    },
    info: { mimetype: 'image/png', size: 12 },
  }
  const projected = projectHermesMirror(
    room(),
    [event(row(0, 'assistant', 'Photo', { images: [image] })), commit()],
    [],
  )!
  expect(projected[0]!.images).toEqual([image])
  expect(
    projectHermesMirror(
      room(),
      [
        event(
          row(0, 'assistant', 'Photo', {
            images: [{ url: 'https://example.com/image', info: image.info }],
          }),
        ),
        commit(),
      ],
      [],
    )![0]!.images,
  ).toBeUndefined()
})

it('renders a self-contained recent snapshot on a fresh client before history catches up', () => {
  const rows = [
    {
      rowId: 'recent-user',
      role: 'user',
      timestamp: 20000,
      text: 'Desktop question',
      sourceEventIds: ['$sent'],
    },
    {
      rowId: 'recent-answer',
      role: 'assistant',
      timestamp: 21000,
      text: 'Finished reply.',
      sourceEventIds: ['$sent'],
    },
  ]
  const snapshot = (epoch: number, body = rows) =>
    event(
      {
        version: 1,
        recent: true,
        commit: true,
        session: 'bot',
        epoch,
        startedAt: 10000,
        total: body.length,
        rows: body,
      },
      bot,
      true,
      '$snapshot',
    )
  const fresh = projectHermesMirror(room(), [snapshot(20)], [message('$sent', 20000)])!
  expect(fresh.map((m) => [m.sender, m.body])).toEqual([
    [owner, 'Desktop question'],
    [bot, 'Finished reply.'],
  ])
  expect(fresh.map((m) => m.eventId)).toEqual(['$snapshot', '$snapshot'])
  expect(new Set(fresh.map((m) => m.hermesMirrorId)).size).toBe(2)
  const historyUser = event(
    row(1, 'user', 'Desktop question', { rowId: 'recent-user', timestamp: 20000 }),
  )
  const merged = projectHermesMirror(
    room(),
    [
      event(row(0, 'user', 'Older history')),
      historyUser,
      commit(),
      snapshot(10, [{ ...rows[0]!, text: 'Outdated' }]),
      snapshot(20),
    ],
    [],
  )!
  expect(merged.map((m) => m.body)).toEqual([
    'Older history',
    'Desktop question',
    'Finished reply.',
  ])
})

const snapshot = (epoch: number, rows: ReturnType<typeof row>[], session = 'bot') =>
  event(
    {
      version: 1,
      recent: true,
      commit: true,
      session,
      epoch,
      startedAt: 10000,
      total: rows.length,
      rows,
    },
    bot,
    true,
    '$snapshot-' + epoch,
  )

it('keeps earlier turns when a tool-heavy turn rolls the recent window forward', () => {
  const hello = row(1, 'user', 'Hello')
  const reply = row(2, 'assistant', 'First reply')
  const next = row(3, 'user', 'Another question')
  const first = snapshot(10, [hello, reply])
  const second = snapshot(20, [reply, next])
  const third = snapshot(30, [])
  expect(projectHermesMirror(room(), [third, second, first], [])?.map((m) => m.body)).toEqual([
    'Hello',
    'First reply',
    'Another question',
  ])
  expect(
    projectHermesMirror(room(), [first, snapshot(40, [next], 'new-session')], [])?.map(
      (m) => m.body,
    ),
  ).toEqual(['Another question'])
  expect(projectHermesMirror(room(), [first, commit(50)], [])).toEqual([])
})

it('keeps the Heard request visible if only the assistant row made the snapshot', () => {
  const request = message('$sent', 11000)
  const reply = row(2, 'assistant', 'Done', { timestamp: 12000, sourceEventIds: ['$sent'] })
  expect(
    projectHermesMirror(room(), [snapshot(10, [reply])], [request])?.map((m) => m.body),
  ).toEqual(['$sent', 'Done'])
})

it('omits historical tool activity and Hermes’ synthetic owner prompt from both history paths', () => {
  const text =
    "You've reached the maximum number of tool-calling iterations allowed. Please provide a final response summarizing what you've found and accomplished so far, without calling any more tools."
  const prompt = row(1, 'user', text)
  const activity = row(2, 'assistant', 'Used terminal', { kind: 'activity' })
  const reply = row(3, 'assistant', 'Used terminal')
  for (const events of [
    [event(prompt), event(activity), event(reply), commit()],
    [snapshot(20, [prompt, reply])],
  ])
    expect(projectHermesMirror(room(), events, [])?.map((m) => m.body)).toEqual(['Used terminal'])
  expect(
    projectHermesMirror(
      room(),
      [snapshot(20, [row(1, 'user', text, { sourceEventIds: ['$actual'] })])],
      [],
    )?.[0]?.body,
  ).toBe(text)
})

it('applies the cutoff to source times inside newly imported history and complete recent snapshots', () => {
  const events = [
    event(row(0, 'user', 'old history')),
    event(row(1, 'assistant', 'on boundary', { timestamp: 2000 })),
    commit(),
    event({
      version: 1,
      commit: true,
      recent: true,
      session: 'bot',
      epoch: 2,
      startedAt: 10000,
      total: 2,
      rows: [
        row(2, 'user', 'old snapshot'),
        row(3, 'assistant', 'new snapshot', { timestamp: 3000 }),
      ],
    }),
  ]
  expect(projectHermesMirror(room(), events, [], 2000)?.map((m) => m.body)).toEqual([
    'on boundary',
    'new snapshot',
  ])
  expect(projectHermesMirror(room(), events, [])).toHaveLength(4)
})

it.each(['', 'Great night!', 'Images'])(
  'keeps the original photo caption %j in recent and historical rows',
  (body) => {
    const original = {
      ...message('$photo', 12000),
      body,
      images: [{ info: { size: 8, mimetype: 'image/jpeg' } }],
    }
    const mirrored = row(
      0,
      'user',
      'Images\n\n[Image attached at: /private/file.jpg]\n[screenshot]',
      { sourceEventIds: ['$photo'] },
    )
    for (const events of [
      [event(mirrored), commit()],
      [
        event({
          version: 1,
          commit: true,
          recent: true,
          session: 'bot',
          epoch: 2,
          startedAt: 10000,
          total: 1,
          rows: [mirrored],
        }),
      ],
    ]) {
      expect(projectHermesMirror(room(), events, [])![0]?.body).toBe('Images')
      const view = projectHermesMirror(room(), events, [original])!
      expect(view).toHaveLength(1)
      expect(view[0]).toMatchObject({ body, images: original.images })
    }
  },
)

it.each([
  '\n\nLiven character reference (voice and background only):\n## biography\nPrivate card…',
  'Liven character reference: {"voice":"private"}',
])('removes the Liven prompt from older owner echoes, including split history (%s)', (card) => {
  const body = 'My question\n\nOwner message:\nThis part is mine too.'
  const text = card + '\n\nOwner message:\n' + body
  const mirrored = row(0, 'user', text, { sourceEventIds: ['$sent'] })
  const cut = card.length + 6
  const split = [text.slice(0, cut), text.slice(cut)].map((chunk, part) =>
    event({ ...mirrored, text: chunk, part, parts: 2 }, bot, true, '$part' + part),
  )
  for (const events of [
    [...split, commit()],
    [
      event({
        version: 1,
        commit: true,
        recent: true,
        session: 'bot',
        epoch: 2,
        startedAt: 10000,
        total: 1,
        rows: [mirrored],
      }),
    ],
  ]) {
    expect(projectHermesMirror(room(), events, [])?.map((m) => m.body)).toEqual([body])
    const source = { ...message('$sent', 11000), body }
    expect(projectHermesMirror(room(), events, [source])?.map((m) => m.body)).toEqual([body])
  }
})

it('leaves genuine prose, standalone headers and assistant text intact', () => {
  const example = 'Liven character reference: {"voice":"sample"}\n\nOwner message:\nExample'
  const texts = [
    'Explain this:\n' + example,
    'Owner message:\nHello',
    'Liven character reference: example',
    example,
  ]
  const events = texts.map((text, i) =>
    event(row(i, i === 3 ? 'assistant' : 'user', text), bot, true, '$event' + i),
  )
  expect(projectHermesMirror(room(), [...events, commit()], [])?.map((m) => m.body)).toEqual(texts)
})

it('applies only committed batch slots from the encrypted partner, in manifest order', () => {
  const header = { version: 2, session: 'bot', startedAt: 10000 }
  const batch = event({
    ...header,
    batch: [
      row(0, 'user', 'question'),
      row(1, 'assistant', 'old'),
      row(2, 'assistant', 'edit'),
      row(3, 'assistant', 'staged'),
    ],
  })
  const manifest = (revision: number, ranges: number[][]) =>
    event({ ...header, commit: true, epoch: 2, total: 2, revision, ranges })
  const current = manifest(2, [
    [0, 1],
    [2, 1],
  ])
  const history = [current, manifest(1, [[0, 2]]), batch, commit(), event(row(0, 'user', 'legacy'))]
  expect(projectHermesMirror(room(), history, [])?.map((m) => m.body)).toEqual(['question', 'edit'])
  expect(
    projectHermesMirror(
      room(),
      [current, event(batch.getContent(), owner), event(batch.getContent(), bot, false)],
      [],
    ),
  ).toEqual([])
  expect(projectHermesMirror(room(), [batch], [])).toBeNull()
  expect(projectHermesMirror(room(), history, [], 2000)).toEqual([])
})
