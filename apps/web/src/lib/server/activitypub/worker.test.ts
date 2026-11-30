import { beforeEach, expect, it, vi } from 'vitest'
import { runWorker } from './worker'
import type { Follow } from './store'
import { actor, owner } from './protocol'
import { exchange } from './transport'
import { changes, publicPhoto } from './source'

const storage = vi.hoisted(() => ({
  follow: {} as Follow,
  receipt: null as null | { revision: string | null },
}))
vi.mock('./store', () => ({
  pilot: async () => ({ room_id: '!public', enabled: true, enabled_at: '2026-01-01T00:00:00Z' }),
  signingKey: async () => 'test key',
}))
vi.mock('./source', async (original) => ({
  ...(await original<typeof import('./source')>()),
  visibleRoom: async () => true,
  changes: vi.fn(),
  publicPhoto: vi.fn(),
}))
vi.mock('./transport', () => ({ exchange: vi.fn() }))
// Stand in for the two service-only tables. The SQL test exercises locks, claims, Undo
// tombstones and grants on Postgres; here a receiver can accept before our HTTP call fails.
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: storage.follow.state === 'revoked' ? [] : [{ ...storage.follow }] }),
    from: (table: string) => {
      let mutate = () => {}
      const query = {
        select: () => query,
        eq: () => query,
        neq: () => query,
        lte: () => query,
        order: () => query,
        limit: () => query,
        single: async () => ({ data: storage.follow }),
        maybeSingle: async () => ({ data: storage.receipt }),
        insert: () => {
          mutate = () => {
            storage.receipt = { revision: null }
          }
          return query
        },
        delete: () => {
          mutate = () => {
            storage.receipt = null
          }
          return query
        },
        update: (patch: Partial<Follow> & { revision?: string }) => {
          mutate = () => {
            if (table === 'activitypub_receipts') storage.receipt = { revision: patch.revision! }
            else Object.assign(storage.follow, patch)
          }
          return query
        },
        throwOnError: async () => {
          mutate()
          return { data: [] }
        },
      }
      return query
    },
  }),
}))

const event = {
  event_id: '$photo',
  sender: owner,
  origin_server_ts: 10,
  type: 'au.heard.post',
  content: {},
}
const photo = {
  author: owner,
  eventId: event.event_id,
  ts: Date.now(),
  body: 'Summer at the beach',
  images: [
    { url: 'mxc://heardme.app/beach', mimetype: 'image/jpeg', description: 'Waves at Bondi' },
  ],
  mentions: [],
}
let timeline: Map<string, object>
let loseFirstResponse: boolean
beforeEach(() => {
  vi.resetAllMocks()
  storage.follow = {
    actor: 'https://social.example/users/reader',
    follow_id: 'https://social.example/follows/1',
    inbox: 'https://social.example/inbox',
    state: 'pending',
    cursor_token: 'start',
    followed_at: '2026-01-02T00:00:00Z',
    due_at: '',
  }
  storage.receipt = null
  timeline = new Map()
  loseFirstResponse = true
  vi.mocked(changes).mockImplementation(async (_room, from) => ({
    start: from!,
    end: 'next',
    chunk: [event],
  }))
  vi.mocked(publicPhoto).mockResolvedValue(photo)
  vi.mocked(exchange).mockImplementation(async (_inbox, _key, payload) => {
    const activity = payload as { type: string; id: string; object: { id: string } }
    if (activity.type === 'Create') {
      timeline.set(activity.object.id, activity.object)
      if (loseFirstResponse) {
        loseFirstResponse = false
        throw new Error('Remote accepted; response lost')
      }
    } else if (activity.type === 'Delete') timeline.delete(activity.object.id)
    return Buffer.alloc(0)
  })
})
it('retries an accepted photo with the same IDs and advances the durable cursor only after success', async () => {
  await expect(runWorker()).rejects.toThrow()
  expect(storage.follow.cursor_token).toBe('start')
  await runWorker()
  const creates = vi
    .mocked(exchange)
    .mock.calls.map((c) => c[2] as { type: string; id: string; actor: string })
    .filter((a) => a.type === 'Create')
  expect(creates).toHaveLength(2)
  expect(creates[0]).toEqual(creates[1])
  expect(creates[0].actor).toBe(actor)
  expect(storage.follow.cursor_token).toBe('next')
  expect(timeline.size).toBe(1)
  storage.follow.state = 'revoked'
  vi.mocked(exchange).mockClear()
  await runWorker()
  expect(exchange).not.toHaveBeenCalled()
})
it('withdraws a photo if it became private between the lost response and retry', async () => {
  await expect(runWorker()).rejects.toThrow()
  vi.mocked(publicPhoto).mockResolvedValue(null)
  await runWorker()
  expect(timeline.size).toBe(0)
  expect(storage.receipt).toBeNull()
})
it('keeps an ineligible source event out of the timeline', async () => {
  vi.mocked(publicPhoto).mockResolvedValue(null)
  await runWorker()
  expect(timeline.size).toBe(0)
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(vi.mocked(exchange).mock.calls[0][2]).toMatchObject({ type: 'Accept' })
})
