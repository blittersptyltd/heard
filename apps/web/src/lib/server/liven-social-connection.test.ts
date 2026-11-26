import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/liven/profile-link/social-connection/route'
import { profileConnectorBinding } from './liven-connector'
const mocks = vi.hoisted(() => ({ who: vi.fn(), from: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.who }))
vi.mock('./supabase-admin', () => ({ createAdminClient: () => ({ from: mocks.from }) }))
let rows: Record<string, unknown>
let writes: Record<string, unknown>
const cutoffs: string[] = []
beforeEach(() => {
  vi.clearAllMocks()
  cutoffs.length = 0
  mocks.who.mockResolvedValue('@ai.summer:test')
  rows = { persona_registrations: { username: 'ai.summer' }, agents: null }
  writes = {}
  mocks.from.mockImplementation((table: string) => {
    type Query = {
      select: () => Query
      eq: () => Query
      gt: (field: string, cutoff: string) => Query
      maybeSingle: () => Promise<{ data: unknown; error: null }>
      upsert: (value: unknown) => Promise<{ error: null }>
    }
    const q: Query = {
      select: () => q,
      eq: () => q,
      gt: (_: string, cutoff: string) => {
        cutoffs.push(cutoff)
        return q
      },
      maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      upsert: async (v: unknown) => {
        writes[table] = v
        return { error: null }
      },
    }
    return q
  })
})
const request = (body: unknown = { ownerUserId: '@owner:test' }) =>
  new NextRequest('https://heard.test/api/liven/profile-link/social-connection', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
it('accepts only the authenticated registered persona and writes a short-lived social binding', async () => {
  expect((await POST(request())).status).toBe(200)
  expect(writes).toEqual({
    liven_social_bindings: {
      target_user_id: '@ai.summer:test',
      owner_user_id: '@owner:test',
      verified_until: expect.any(String),
    },
  })
  expect(
    Date.parse((writes.liven_social_bindings as { verified_until: string }).verified_until) -
      Date.now(),
  ).toBeLessThanOrEqual(120000)
})
it.each([null, '@owner:test', '@ai.hm_cddafebcbabb0f8c0614:test'])(
  'rejects non-social identity %s',
  async (id) => {
    mocks.who.mockResolvedValue(id)
    expect((await POST(request())).status).toBe(403)
    expect(writes).toEqual({})
  },
)
it.each([
  { ownerUserId: '@owner:test', targetUserId: '@ai.other:test' },
  { ownerUserId: '@ai.summer:test' },
  { ownerUserId: '@ai.other:test' },
])('rejects target injection and invalid managers', async (body) => {
  expect((await POST(request(body))).status).toBe(403)
  expect(writes).toEqual({})
})
it('rejects unregistered personas and revoked or foreign managed registrations', async () => {
  rows.persona_registrations = null
  expect((await POST(request())).status).toBe(403)
  rows.persona_registrations = { username: 'ai.summer' }
  rows.agents = { owner_user_id: '@other:test', revoked_at: null }
  expect((await POST(request())).status).toBe(403)
  rows.agents = { owner_user_id: '@owner:test', revoked_at: '2026-01-01' }
  expect((await POST(request())).status).toBe(403)
  expect(writes).toEqual({})
})
it('looks up a live social binding without admitting it as a private management room', async () => {
  rows.liven_social_bindings = { target_user_id: '@ai.summer:test', owner_user_id: '@owner:test' }
  expect(await profileConnectorBinding('@ai.summer:test')).toEqual(rows.liven_social_bindings)
  expect(cutoffs).toHaveLength(2)
  expect(cutoffs.every((c) => Math.abs(Date.parse(c) - Date.now()) < 1000)).toBe(true)
  rows.liven_social_bindings = null
  expect(await profileConnectorBinding('@ai.summer:test')).toBeNull()
})
