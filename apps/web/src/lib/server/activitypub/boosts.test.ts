import { expect, it, vi } from 'vitest'
import { publicBoosts } from './boosts'
import { publicPhoto, visibleRoom } from './source'
const rows = Array.from({ length: 7 }, (_, i) => ({
  id: String(i),
  publisher: 'alice',
  target_actor: 'bob',
  created_at: new Date(1000 * i).toISOString(),
  event_id: '$' + i,
  withdrawn: false,
}))
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        in: () => q,
        eq: () => q,
        order: () => q,
        limit: () => q,
        throwOnError: async () => ({ data: table === 'activitypub_boosts' ? rows : [] }),
      }
      return q
    },
  }),
}))
vi.mock('./store', () => ({
  federationEnabled: () => true,
  pilot: async (username: string) => ({
    username,
    kind: 'Person',
    enabled: true,
    room_id: '!' + username,
  }),
}))
vi.mock('../public-profile', () => ({ publicAuthorIdentity: async () => ({ displayName: 'Bob' }) }))
vi.mock('./source', () => ({
  visibleRoom: vi.fn(async () => true),
  publicPhoto: vi.fn(),
  publicLinkPreview: () => undefined,
}))
it('bounds in-flight checks, keeps descending order and omits inaccessible originals', async () => {
  let live = 0,
    peak = 0
  vi.mocked(publicPhoto).mockImplementation(async (room, id, since, scope, mode) => {
    expect(mode).toBe('discussion')
    expect(scope?.room_id).toBe(room)
    peak = Math.max(peak, ++live)
    await Promise.resolve()
    live--
    return id === '$2'
      ? null
      : { author: '@bob:test', body: id, images: [], ts: 1, eventId: id, mentions: [] }
  })
  const posts = await publicBoosts(['alice'])
  expect(peak).toBe(4)
  expect(posts.map((p) => p.id)).toEqual(['6', '5', '4', '3', '1', '0'])
  vi.mocked(visibleRoom).mockResolvedValue(false)
  expect(await publicBoosts(['alice'])).toEqual([])
  expect(publicPhoto).toHaveBeenCalledTimes(7)
})

vi.mock('@/lib/server/automation', () => ({
  visiblePosts: async (posts: unknown[]) => posts,
  visibleRemote: async (posts: unknown[]) => posts,
}))
