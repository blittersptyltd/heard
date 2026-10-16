import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ whoIs: vi.fn(), deps: vi.fn(), overview: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./env', () => ({ serverEnv: () => ({ OPERATOR_USER_IDS: '@braddown:heardme.app' }) }))
vi.mock('./operator-deps', () => ({ operatorDeps: mocks.deps, operatorOverview: mocks.overview }))
import { GET, POST } from '@/app/api/operator/route'

beforeEach(() => {
  vi.clearAllMocks()
})
describe('operator API authorization', () => {
  it.each([
    null,
    '@member:heardme.app',
    '@admin:heardme.app',
    '@braddown:localhost',
    '@braddown:other.app',
  ])('denies reads and writes before constructing service-role dependencies (%s)', async (user) => {
    mocks.whoIs.mockResolvedValue(user)
    for (const method of [GET, POST]) {
      const response = await method(
        new NextRequest('http://localhost/api/operator', {
          method: method === POST ? 'POST' : 'GET',
        }),
      )
      expect(response.status).toBe(user ? 403 : 401)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(mocks.deps).not.toHaveBeenCalled()
    expect(mocks.overview).not.toHaveBeenCalled()
  })
  it('allows an access check without reading private tables', async () => {
    mocks.whoIs.mockResolvedValue('@braddown:heardme.app')
    const response = await GET(new NextRequest('http://localhost/api/operator?access=1'))
    expect(await response.json()).toEqual({ operator: true })
    expect(mocks.overview).not.toHaveBeenCalled()
  })
  it('rejects non-JSON and oversized input without constructing dependencies', async () => {
    mocks.whoIs.mockResolvedValue('@braddown:heardme.app')
    const badType = await POST(
      new NextRequest('http://localhost/api/operator', { method: 'POST', body: '{}' }),
    )
    expect(badType.status).toBe(415)
    const huge = await POST(
      new NextRequest('http://localhost/api/operator', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(9000),
      }),
    )
    expect(huge.status).toBe(413)
    expect(mocks.deps).not.toHaveBeenCalled()
  })
})
