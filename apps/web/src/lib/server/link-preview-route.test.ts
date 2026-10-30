import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ whoIs: vi.fn(), rpc: vi.fn(), preview: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./supabase-admin', () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }))
vi.mock('./link-preview', () => ({
  getLinkPreview: mocks.preview,
  memoised: (_scope: string, _user: string, _url: string, load: () => Promise<unknown>) => load(),
}))
import { POST } from '@/app/api/link-preview/route'
const req = (body: unknown) =>
  new NextRequest('http://localhost/api/link-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
beforeEach(() => {
  vi.resetAllMocks()
  mocks.whoIs.mockResolvedValue('@alice:localhost')
  mocks.rpc.mockResolvedValue({ data: true, error: null })
  mocks.preview.mockResolvedValue({
    url: 'https://example.com/',
    title: 'Example',
    description: '',
  })
})
it('requires authentication before fetching anything', async () => {
  mocks.whoIs.mockResolvedValue(null)
  expect((await POST(req({ url: 'https://example.com/' }))).status).toBe(401)
  expect(mocks.preview).not.toHaveBeenCalled()
  expect(mocks.rpc).not.toHaveBeenCalled()
})
it('rate limits before fetching and fails closed if the database fails', async () => {
  mocks.rpc.mockResolvedValueOnce({ data: false, error: null })
  expect((await POST(req({ url: 'https://example.com/' }))).status).toBe(429)
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'unavailable' } })
  expect((await POST(req({ url: 'https://example.com/' }))).status).toBe(503)
  expect(mocks.preview).not.toHaveBeenCalled()
})
it('rejects oversized or unexpected input', async () => {
  expect((await POST(req({ url: 'x'.repeat(5000) }))).status).toBe(400)
  expect((await POST(req({ url: 'https://example.com/', body: 'private post' }))).status).toBe(400)
  expect(mocks.preview).not.toHaveBeenCalled()
})
it('returns private non-cacheable metadata and only passes the URL to the fetcher', async () => {
  const result = await POST(req({ url: ' https://example.com/ ' }))
  expect(result.status).toBe(200)
  expect(result.headers.get('cache-control')).toBe('private, no-store')
  expect(mocks.preview).toHaveBeenCalledWith('https://example.com/')
  expect(mocks.rpc).toHaveBeenCalledWith(
    'security_rate_limit',
    expect.objectContaining({ p_limit: 60, p_seconds: 3600 }),
  )
})
