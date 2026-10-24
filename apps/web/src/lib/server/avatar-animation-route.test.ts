import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ whoIs: vi.fn(), deps: vi.fn(), db: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./env', () => ({ serverEnv: () => ({ OPERATOR_USER_IDS: '@braddown:heardme.app' }) }))
vi.mock('./avatar-animation-deps', () => ({ animationDeps: mocks.deps }))
vi.mock('./supabase-admin', () => ({ createAdminClient: mocks.db }))
import { GET, POST } from '@/app/api/operator/avatar-animation/route'
import { GET as userGet, POST as userPost } from '@/app/api/avatar-animation/route'
beforeEach(() => vi.clearAllMocks())
describe('animation route authorization', () => {
  it.each([null, '@member:heardme.app', '@admin:heardme.app', '@braddown:other.app'])(
    'protects admin settings (%s)',
    async (user) => {
      mocks.whoIs.mockResolvedValue(user)
      for (const method of [GET, POST]) {
        const res = await method(
          new NextRequest('http://localhost/api/operator/avatar-animation', {
            method: method === POST ? 'POST' : 'GET',
          }),
        )
        expect(res.status).toBe(user ? 403 : 401)
        expect(res.headers.get('cache-control')).toBe('no-store')
      }
      expect(mocks.deps).not.toHaveBeenCalled()
      expect(mocks.db).not.toHaveBeenCalled()
    },
  )
  it('requires sign-in for generating and retrieving jobs', async () => {
    mocks.whoIs.mockResolvedValue(null)
    for (const method of [userGet, userPost]) {
      const res = await method(
        new NextRequest('http://localhost/api/avatar-animation', {
          method: method === userPost ? 'POST' : 'GET',
        }),
      )
      expect(res.status).toBe(401)
    }
    expect(mocks.deps).not.toHaveBeenCalled()
  })
  it('returns only safe configuration fields', async () => {
    mocks.whoIs.mockResolvedValue('@braddown:heardme.app')
    mocks.deps.mockReturnValue({
      config: async () => ({
        encrypted_key: 'DO_NOT_EXPOSE',
        enabled: true,
        per_user_daily: 2,
        global_daily: 20,
      }),
    })
    const res = await GET(new NextRequest('http://localhost/api/operator/avatar-animation'))
    const body = await res.text()
    expect(body).not.toContain('DO_NOT_EXPOSE')
    expect(JSON.parse(body)).toEqual({
      configured: true,
      provider: 'fal',
      enabled: true,
      perUserDaily: 2,
      globalDaily: 20,
    })
  })
})

it('requires a new key when changing providers', async () => {
  mocks.whoIs.mockResolvedValue('@braddown:heardme.app')
  mocks.deps.mockReturnValue({
    config: async () => ({ provider: 'fal', encrypted_key: 'existing-key' }),
  })
  const res = await POST(
    new NextRequest('http://localhost/api/operator/avatar-animation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'google',
        apiKey: '',
        enabled: true,
        perUserDaily: 2,
        globalDaily: 20,
      }),
    }),
  )
  expect(res.status).toBe(400)
  expect(mocks.db).not.toHaveBeenCalled()
})
