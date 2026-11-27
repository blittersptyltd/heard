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
