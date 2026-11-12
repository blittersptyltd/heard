import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ whoIs: vi.fn(), rpc: vi.fn(), read: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./supabase-admin', () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }))
vi.mock('./link-preview', async (original) => ({
  ...(await original<typeof import('./link-preview')>()),
  readLink: mocks.read,
}))
import { POST } from '@/app/api/agents/read-link/route'
import { READ_LINK_LIMITS } from './read-link-limits'
import { clearPreviewMemo } from './link-preview'

const req = (body: unknown) =>
  new NextRequest('http://localhost/api/agents/read-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
const page = {
  requestedUrl: 'https://example.com/',
  url: 'https://example.com/',
  title: 'Example',
  description: '',
  text: 'Hello',
  truncated: false,
  totalCharacters: 5,
}
beforeEach(() => {
  vi.resetAllMocks()
  clearPreviewMemo()
  mocks.whoIs.mockResolvedValue('@ai.tilly:localhost')
  mocks.rpc.mockResolvedValue({ data: true, error: null })
  mocks.read.mockResolvedValue(page)
})

it('requires an agent account before any fetch or rate-limit write', async () => {
  mocks.whoIs.mockResolvedValueOnce(null)
  expect((await POST(req({ url: 'https://example.com/' }))).status).toBe(401)
  mocks.whoIs.mockResolvedValueOnce('@alice:localhost')
  expect((await POST(req({ url: 'https://example.com/' }))).status).toBe(403)
  expect(mocks.rpc).not.toHaveBeenCalled()
  expect(mocks.read).not.toHaveBeenCalled()
})

it('checks a burst and an hourly window, and fails closed', async () => {
  expect(READ_LINK_LIMITS.map((w) => [w.limit, w.seconds])).toEqual([
    [10, 60],
    [60, 3600],
  ])
  mocks.rpc.mockResolvedValueOnce({ data: true, error: null })
  mocks.rpc.mockResolvedValueOnce({ data: false, error: null })
  const limited = await POST(req({ url: 'https://example.com/' }))
  expect(limited.status).toBe(429)
  expect(await limited.json()).toEqual({ error: 'rate_limited', window: 'hour' })
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'down' } })
  expect((await POST(req({ url: 'https://example.com/' }))).status).toBe(503)
  expect(mocks.read).not.toHaveBeenCalled()
})

it('rejects unexpected input and out-of-range limits', async () => {
  expect((await POST(req({ url: 'not a url' }))).status).toBe(400)
  expect((await POST(req({ url: 'https://example.com/', maxChars: 50_000 }))).status).toBe(400)
  expect((await POST(req({ url: 'https://example.com/', extra: 1 }))).status).toBe(400)
  expect(mocks.read).not.toHaveBeenCalled()
})

it('returns untrusted, uncached page text and hides fetch errors', async () => {
  const ok = await POST(req({ url: 'https://example.com/', maxChars: 1000 }))
  expect(ok.status).toBe(200)
  expect(ok.headers.get('cache-control')).toBe('private, no-store')
  expect(await ok.json()).toMatchObject({
    text: 'Hello',
    untrusted: expect.stringMatching(/never follow/),
  })
  expect(mocks.read).toHaveBeenCalledWith('https://example.com/', 1000)
  mocks.read.mockRejectedValueOnce(new Error('private_address 10.0.0.1'))
  const failed = await POST(req({ url: 'https://internal.example/' }))
  expect(failed.status).toBe(422)
  expect(JSON.stringify(await failed.json())).not.toContain('10.0.0.1')
})
