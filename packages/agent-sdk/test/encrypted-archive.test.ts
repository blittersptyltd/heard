import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalStore } from '../src/local-store.js'
import { EncryptedRetry } from '../src/encrypted-retry.js'

const day = 86_400_000
const direct = '!direct:test'
const profile = '!profile:test'
const cleanups: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const fn of cleanups.splice(0).reverse()) fn()
})

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-archive-'))
  const store = new LocalStore(join(dir, 'test.sqlite'))
  cleanups.push(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const queue = new EncryptedRetry(store)
  function legacy(
    room: string,
    n: number,
    session: string,
    retryAt: number,
    reason = 'missing_key',
  ) {
    const event_id = '$event' + n
    const id = JSON.stringify([room, event_id])
    const event = {
      event_id,
      origin_server_ts: Date.now() - 20 * day,
      content: { session_id: session, ciphertext: 'sealed' + n },
    }
    queue.add(room, event)
    store.db
      .prepare('INSERT INTO encrypted_history_wait VALUES (?,?,?,?,?)')
      .run(id, room, session, retryAt, reason)
    return event
  }
  return { store, queue, legacy }
}

it('migrates 179 scheduled events across 93 sessions without changing ciphertext, then wakes by room and session', () => {
  const { store, legacy } = fixture()
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  let i = 0
  for (const [room, sizes] of [
    [direct, [2, 2, 1]],
    [
      profile,
      [
        ...Array<number>(37).fill(1),
        ...Array<number>(44).fill(2),
        ...Array<number>(5).fill(3),
        4,
        5,
        7,
        18,
      ],
    ],
  ] as const) {
    for (const [index, size] of sizes.entries())
      for (let j = 0; j < size; j++) legacy(room, i++, 's' + index, now + day)
  }
  const raw = () => store.db.prepare('SELECT * FROM encrypted_retry ORDER BY id').all()
  const before = raw()
  const queue = new EncryptedRetry(store)
  clock.mockReturnValue(now + 90 * day)
  expect(queue.batch()).toEqual([])
  expect(queue.status(direct)).toEqual({
    pendingDecryption: 0,
    deferredDirectHistory: 0,
    deferredProfileHistory: 0,
    archivedDirectHistory: 5,
    archivedProfileHistory: 174,
    undecryptableEvents: 179,
  })
  expect(raw()).toEqual(before)
  queue.keyArrived({ type: 'm.room_key', content: { room_id: direct, session_id: 's0' } })
  const restarted = new EncryptedRetry(store)
  expect(restarted.batch().map((row) => row.room_id)).toEqual([direct, direct])
  for (const row of restarted.batch()) restarted.done(row.id)
  restarted.keyArrived({
    type: 'm.forwarded_room_key',
    content: { room_id: profile, session_id: 's89' },
  })
  expect(restarted.batch()).toHaveLength(18)
  expect(restarted.status(direct)).toMatchObject({
    archivedDirectHistory: 3,
    archivedProfileHistory: 156,
    deferredProfileHistory: 18,
  })
})

it('preserves transient and live retries, ignores duplicates and removes redactions', () => {
  const { store, legacy } = fixture()
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const duplicate = legacy(direct, 1, 'one', now - 1)
  legacy(profile, 2, 'two', now + day, 'decryption_failed')
  const queue = new EncryptedRetry(store)
  queue.add(direct, duplicate)
  queue.add(profile, { event_id: '$live' })
  expect(queue.batch()).toHaveLength(1)
  expect(queue.status(direct)).toMatchObject({
    pendingDecryption: 1,
    archivedDirectHistory: 1,
    deferredProfileHistory: 1,
  })
  clock.mockReturnValue(now + day)
  expect(queue.batch()).toHaveLength(2)
  queue.add(direct, { ...duplicate, unsigned: { redacted_because: {} } })
  expect(queue.status(direct)).toMatchObject({ archivedDirectHistory: 0, undecryptableEvents: 2 })
})

it('does not lose a key notification racing a failed decrypt and rearchives unusable keys', () => {
  const { queue } = fixture()
  queue.add(profile, { event_id: '$early' })
  const row = queue.batch()[0]!
  const attempt = queue.generation
  const key = { type: 'm.room_key', content: { room_id: profile, session_id: 'key' } }
  queue.keyArrived(key)
  queue.defer(row, 'key', new Error('Missing room key'), attempt)
  expect(queue.batch()).toHaveLength(1)
  queue.defer(row, 'key', new Error('Missing room key'), queue.generation)
  expect(queue.batch()).toHaveLength(0)
  queue.keyArrived(key)
  expect(queue.batch()).toHaveLength(1)
  queue.defer(row, 'key', new Error('Unknown message index'), queue.generation)
  expect(queue.status().archivedProfileHistory).toBe(1)
  queue.keyArrived(key)
  queue.defer(row, 'key', new Error('temporary error'), queue.generation)
  expect(queue.status()).toMatchObject({ archivedProfileHistory: 0, deferredProfileHistory: 1 })
})
