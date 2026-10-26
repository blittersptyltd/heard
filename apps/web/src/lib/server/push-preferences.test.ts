import { describe, expect, it, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({
  whoIs: vi.fn(),
  from: vi.fn(),
  eq: vi.fn(),
  upsert: vi.fn(),
  maybeSingle: vi.fn(),
  select: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./supabase-admin', () => ({ createAdminClient: () => ({ from: mocks.from }) }))
import { GET, PUT } from '@/app/api/push/preferences/route'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.whoIs.mockResolvedValue('@alice:heard.test')
  mocks.from.mockReturnValue({ select: mocks.select, upsert: mocks.upsert })
  mocks.select.mockReturnValue({ eq: mocks.eq })
  mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle })
  mocks.maybeSingle.mockResolvedValue({ data: null, error: null })
  mocks.upsert.mockResolvedValue({ error: null })
})
function request(body?: unknown) {
  return new NextRequest(
    'https://heard.test/api/push/preferences',
    body === undefined
      ? undefined
      : {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
}
describe('push preference routes', () => {
  it('requires authentication', async () => {
    mocks.whoIs.mockResolvedValue(null)
    expect((await GET(request())).status).toBe(401)
    expect((await PUT(request({ dms: true, comments: false, likes: false }))).status).toBe(401)
    expect(mocks.from).not.toHaveBeenCalled()
  })
  it('defaults to DMs only and scopes reads to the authenticated identity', async () => {
    const response = await GET(request())
    expect(await response.json()).toEqual({ dms: true, comments: false, likes: false })
    expect(mocks.eq).toHaveBeenCalledWith('user_id', '@alice:heard.test')
  })
  it('never accepts an identity supplied by the caller', async () => {
    const response = await PUT(
      request({ user_id: '@bob:heard.test', dms: false, comments: true, likes: true }),
    )
    expect(response.status).toBe(200)
    expect(mocks.upsert).toHaveBeenCalledWith({
      user_id: '@alice:heard.test',
      dms: false,
      comments: true,
      likes: true,
    })
  })
  it('rejects incomplete/nonboolean preferences', async () => {
    expect((await PUT(request({ dms: 'yes' }))).status).toBe(400)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('reports a failed write instead of claiming it saved', async () => {
    mocks.upsert.mockResolvedValue({ error: { message: 'database down' } })
    expect((await PUT(request({ dms: false, comments: true, likes: true }))).status).toBe(503)
  })
})
