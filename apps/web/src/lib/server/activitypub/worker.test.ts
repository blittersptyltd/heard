import { beforeEach, expect, it, vi } from 'vitest'
import { deliverPublishedPost, deliverToFollowers, runWorker } from './worker'
import type { Follow } from './store'
import { actor, owner, username } from './protocol'
import { exchange } from './transport'
import { changes, publicPhoto } from './source'

const storage = vi.hoisted(() => ({
  profileRead: vi.fn(),
  followsRead: vi.fn(),
  follow: {} as Follow,
  receipt: null as null | { revision: string | null },
}))
vi.mock('./store', () => ({
  pilot: async () => {
    await storage.profileRead()
    return {
      username,
      kind: 'Service',
      room_id: '!public',
      enabled: true,
      enabled_at: '2026-01-01T00:00:00Z',
    }
  },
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
      const follows = table === 'activitypub_follows'
      let matches = true
      let single = false
      const query = {
        select: () => query,
        eq: (field: keyof Follow, value: string) => {
          if (follows && storage.follow[field] !== value) matches = false
          return query
        },
        neq: () => query,
        lte: (field: string, value: string) => {
          if (follows && field === 'due_at' && storage.follow.due_at > value) matches = false
          return query
        },
        order: () => query,
        limit: () => query,
        single: async () => ({ data: storage.follow }),
        maybeSingle: () => {
          single = true
          return follows ? query : Promise.resolve({ data: storage.receipt })
        },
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
          if (follows && !single) await storage.followsRead()
          if (matches) mutate()
          if (follows) {
            const rows = matches ? [{ ...storage.follow }] : []
            return { data: single ? (rows[0] ?? null) : rows }
          }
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
    local_actor: username,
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
const publish = () => deliverPublishedPost(username, '!public', event.event_id)
it('overlaps independent profile and follower lookups and waits for both before dispatch', async () => {
  vi.useFakeTimers()
  try {
    storage.follow.state = 'accepted'
    loseFirstResponse = false
    storage.profileRead.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 40)),
    )
    storage.followsRead.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 60)),
    )
    const start = Date.now()
    const stamps: Record<string, number> = {}
    const delivery = deliverPublishedPost(username, '!public', event.event_id, (stage) => {
      stamps[stage] = Date.now() - start
    })
    await vi.advanceTimersByTimeAsync(59)
    expect(storage.follow.due_at).toBe('')
    expect(exchange).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(41)
    await delivery
    expect(stamps.followers).toBe(60)
    expect(exchange).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
it('delivers on publish, then advances the scheduled cursor without a second send', async () => {
  storage.follow.state = 'accepted'
  loseFirstResponse = false
  await publish()
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(changes).not.toHaveBeenCalled()
  expect(storage.follow.cursor_token).toBe('start')
  expect(Date.parse(storage.follow.due_at)).toBeLessThanOrEqual(Date.now())
  await runWorker()
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(storage.follow.cursor_token).toBe('next')
})
it('leaves a lost response retryable by cron with the same activity ID', async () => {
  storage.follow.state = 'accepted'
  await publish()
  expect(storage.receipt?.revision).toBeNull()
  expect(Date.parse(storage.follow.due_at)).toBeLessThanOrEqual(Date.now())
  await runWorker()
  expect(exchange).toHaveBeenCalledTimes(2)
  expect(vi.mocked(exchange).mock.calls[0][2]).toEqual(vi.mocked(exchange).mock.calls[1][2])
  expect(timeline.size).toBe(1)
})
it('only delivers eligible posts to accepted followers of the same profile', async () => {
  await publish()
  storage.follow.state = 'revoked'
  await publish()
  storage.follow.state = 'accepted'
  await deliverPublishedPost(username, '!other', event.event_id)
  storage.follow.local_actor = 'someoneelse'
  await publish()
  expect(publicPhoto).not.toHaveBeenCalled()
  storage.follow.local_actor = username
  vi.mocked(publicPhoto).mockResolvedValue(null)
  await publish()
  expect(publicPhoto).toHaveBeenCalledOnce()
  expect(exchange).not.toHaveBeenCalled()
})
it('does not take a cron lease and retries when cron releases it', async () => {
  vi.useFakeTimers()
  try {
    storage.follow.state = 'accepted'
    storage.follow.due_at = new Date(Date.now() + 180000).toISOString()
    loseFirstResponse = false
    const task = publish()
    await vi.advanceTimersByTimeAsync(1000)
    expect(exchange).not.toHaveBeenCalled()
    storage.follow.due_at = new Date().toISOString()
    await vi.runAllTimersAsync()
    await task
    expect(exchange).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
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

it('refills follower slots without waiting for a slow inbox and only retries busy claims', async () => {
  vi.useFakeTimers()
  try {
    const ids = ['slow', 'a', 'busy', 'failed', 'b', 'c', 'd', 'e']
    const starts: string[] = []
    let active = 0,
      peak = 0
    const task = deliverToFollowers(
      ids,
      async (id) => {
        starts.push(id)
        peak = Math.max(peak, ++active)
        await new Promise((resolve) => setTimeout(resolve, id === 'slow' ? 1000 : 50))
        active--
        if (id === 'failed') throw Error('defer to cron')
        return id !== 'busy'
      },
      Date.now() + 5000,
    )
    await vi.advanceTimersByTimeAsync(200)
    expect(starts).toEqual(ids)
    expect(peak).toBe(4)
    expect(active).toBe(1)
    await vi.runAllTimersAsync()
    expect(await task).toEqual(['busy'])
    const late = vi.fn()
    expect(await deliverToFollowers(ids, late, Date.now())).toEqual([])
    expect(late).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

vi.mock('../automation', () => ({
  visiblePosts: async (p: unknown[]) => p,
  checkPublication: async () => undefined,
}))
