import { expect, it, vi } from 'vitest'
import { loadVisitorProfile } from './visitor-profile'
import { publicBoosts } from '@/lib/server/activitypub/boosts'
import { historicallyPublic } from '@/lib/server/activitypub/source'
import { readProfileActor } from '@/lib/server/activitypub/actors'

vi.mock('@/lib/server/activitypub/actors', () => ({
  isProfileName: () => true,
  resolveProfileRoom: async () => ({ room_id: '!room', username: 'alice', kind: 'Person' }),
  readProfileActor: vi.fn(async () => ({ profile: { roomId: '!room', displayName: 'Alice' } })),
}))
vi.mock('@/lib/server/activitypub/boosts', () => ({ publicBoosts: vi.fn() }))
vi.mock('@/lib/server/activitypub/store', () => ({ federationEnabled: () => true }))
vi.mock('@/lib/server/activitypub/source', () => ({
  historicallyPublic: vi.fn(async (_base: string, id: string) => id !== '$1' && id !== '$4'),
}))
vi.mock('@/lib/server/public-profile', () => ({
  profileMessages: async () => Response.json({ chunk: [] }),
  resolvePublicPosts: () => Array.from({ length: 6 }, (_, i) => ({ eventId: '$' + i })),
  publicDisplayName: async () => 'Alice',
}))

it('returns checked originals before starting reposts or older visibility checks', async () => {
  const profile = await loadVisitorProfile('alice')
  expect(profile?.posts.map((p) => p.eventId)).toEqual(['$0', '$2', '$3'])
  expect(historicallyPublic).toHaveBeenCalledTimes(4)
  expect(publicBoosts).not.toHaveBeenCalled()
  const older = await profile?.more?.()
  expect(older?.map((p) => p.eventId)).toEqual(['$5'])
})

it('resolves permalinks beyond the first four without exposing hidden originals', async () => {
  const profile = await loadVisitorProfile('alice', '$5')
  expect(profile?.posts.map((p) => p.eventId)).toEqual(['$5', '$0', '$2', '$3'])
  expect(profile?.more).toBeUndefined()
})

it('discards the timeline if the current profile is private', async () => {
  vi.mocked(readProfileActor).mockResolvedValueOnce(null)
  expect(await loadVisitorProfile('alice')).toBeNull()
})

vi.mock('@/lib/server/automation', () => ({
  visiblePosts: async (posts: unknown[]) => posts,
  visibleRemote: async (posts: unknown[]) => posts,
}))
