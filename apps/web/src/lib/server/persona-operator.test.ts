import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ whoIs: vi.fn(), db: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./env', () => ({ serverEnv: () => ({ OPERATOR_USER_IDS: '@braddown:heardme.app' }) }))
vi.mock('./supabase-admin', () => ({ createAdminClient: mocks.db }))
import { POST } from '@/app/api/operator/personas/route'
beforeEach(() => vi.clearAllMocks())
describe('persona code issuance', () => {
  it.each([null, '@ai.salem:heardme.app', '@braddown:elsewhere'])(
    'does not access the database for %s',
    async (user) => {
      mocks.whoIs.mockResolvedValue(user)
      const result = await POST(
        new NextRequest('http://localhost/api/operator/personas', { method: 'POST' }),
      )
      expect(result.status).toBe(user ? 403 : 401)
      expect(mocks.db).not.toHaveBeenCalled()
    },
  )
  it('stores only a hash and returns the code without caching', async () => {
    mocks.whoIs.mockResolvedValue('@braddown:heardme.app')
    const insert = vi.fn(async () => ({ error: null }))
    mocks.db.mockReturnValue({ from: () => ({ insert }) })
    const result = await POST(
      new NextRequest('http://localhost/api/operator/personas', { method: 'POST' }),
    )
    const body = await result.json()
    expect(body.code).toMatch(/^[a-f0-9]{48}$/)
    expect(insert.mock.calls[0]).not.toContain(body.code)
    expect(result.headers.get('cache-control')).toBe('no-store')
  })
})
