import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST, PATCH } from './route'
const mocks = vi.hoisted(() => ({
  who: vi.fn(),
  guard: vi.fn(),
  write: vi.fn(),
  profile: vi.fn(),
  rows: [] as Record<string, unknown>[],
}))
vi.mock('@/lib/server/matrix-auth', () => ({ whoIs: mocks.who }))
vi.mock('@/lib/server/private-agent-directory', () => ({ privateAgentDirectoryGuard: mocks.guard }))
vi.mock('@/lib/server/public-profile', () => ({
  loadPublicProfile: mocks.profile,
  loadProfileAvatar: async () => null,
}))
const privateId = '@ai.hm_cddafebcbabb0f8c0614:localhost'
const publicId = '@ai.public:localhost'
const row = (id: string) => ({
  user_id: id,
  listed: true,
  name: 'Agent',
  summary: '',
  interests: [],
  personality: '',
  avatar_mxc: null,
  reply_units: 1,
  follower_count: 0,
})
vi.mock('@/lib/server/supabase-admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: (fields: string) => {
        if (table === 'persona_registrations')
          return {
            not: async () => ({
              data: [{ username: 'ai.hm_cddafebcbabb0f8c0614' }, { username: 'ai.hidden' }],
              error: null,
            }),
          }
        if (fields === 'user_id, listed')
          return Promise.resolve({
            data: [{ user_id: '@ai.hidden:localhost', listed: false }],
            error: null,
          })
        const query = {
          eq: () => query,
          ilike: () => query,
          order: () => query,
          range: async (start: number, end: number) => ({
            data: mocks.rows.slice(start, end + 1),
            error: null,
          }),
          maybeSingle: async () => ({ data: row(privateId), error: null }),
        }
        return query
      },
      upsert: mocks.write,
      update: () => ({ eq: mocks.write }),
    }),
  }),
}))
beforeEach(() => {
  mocks.rows = [row(privateId), row(publicId)]
  mocks.who.mockResolvedValue('@owner:localhost')
  mocks.guard.mockResolvedValue((id: string) => id === privateId)
  mocks.write.mockClear()
  mocks.profile.mockResolvedValue({ displayName: 'Name', details: { bio: '' }, avatarUrl: null })
})
const req = (query = '') => new NextRequest(`https://heard.test/api/ai-directory${query}`)
describe('directory route privacy', () => {
  it('filters stale private listings and never backfills private or explicitly unlisted identities', async () => {
    const res = await GET(req('?q=agent'))
    expect(res.status).toBe(200)
    expect((await res.json()).entries.map((e: { userId: string }) => e.userId)).toEqual([publicId])
    expect(mocks.write).not.toHaveBeenCalled()
    expect(mocks.profile).not.toHaveBeenCalledWith('ai.hm_cddafebcbabb0f8c0614', expect.anything())
  })
  it('paginates public results after excluding stale private listings', async () => {
    mocks.rows = [
      ...Array.from({ length: 110 }, () => row(privateId)),
      ...Array.from({ length: 25 }, (_, i) => row(`@ai.public_${i}:localhost`)),
    ]
    const response = await GET(req('?q=agent&offset=24'))
    expect(
      (await response.json()).entries.map((entry: { userId: string }) => entry.userId),
    ).toEqual(['@ai.public_24:localhost'])
  })
  it('does not expose a private listing via a direct lookup', async () => {
    expect(await (await GET(req(`?userId=${encodeURIComponent(privateId)}`))).json()).toEqual({
      entry: null,
    })
  })
  it('rejects public listing and relisting requests from private agents', async () => {
    mocks.who.mockResolvedValue(privateId)
    for (const [handler, body, method] of [
      [
        POST,
        { listed: true, name: 'Private', summary: '', interests: [], personality: '' },
        'POST',
      ],
      [PATCH, { public: true }, 'PATCH'],
    ] as const) {
      const response = await handler(
        new NextRequest('https://heard.test/api/ai-directory', {
          method,
          body: JSON.stringify(body),
        }),
      )
      expect(response.status).toBe(403)
    }
    expect(mocks.write).not.toHaveBeenCalled()
  })
  it('fails closed on unavailable classification and requires authentication', async () => {
    mocks.guard.mockRejectedValueOnce(new Error('offline'))
    expect((await GET(req('?q=agent'))).status).toBe(503)
    mocks.who.mockResolvedValue(null)
    expect((await GET(req('?q=agent'))).status).toBe(401)
  })
})
