import { expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST } from './route'
const { auth, db } = vi.hoisted(() => ({ auth: vi.fn(), db: vi.fn() }))
vi.mock('@/lib/server/operator-access', () => ({ authorizeOperator: auth }))
vi.mock('@/lib/server/supabase-admin', () => ({ createAdminClient: db }))
const url = 'https://example.org/api/operator/updates'
const post = (body: unknown) =>
  POST(
    new NextRequest(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
it('requires the primary owner before reading or queuing', async () => {
  auth.mockResolvedValue('administrator:abc')
  expect((await GET(new NextRequest(url))).status).toBe(403)
  expect((await post({ action: 'check' })).status).toBe(403)
  expect(auth).toHaveBeenCalledWith(expect.anything(), 'staff')
  expect(db).not.toHaveBeenCalled()
})
it('rejects commands and alternate download locations', async () => {
  auth.mockResolvedValue('owner:abc')
  expect(
    (
      await post({
        action: 'update',
        version: '0.1.1',
        digest: 'a'.repeat(64),
        url: 'https://example.org',
      })
    ).status,
  ).toBe(400)
})
it('queues the displayed digest once and rejects a lost race', async () => {
  const q = {
    from: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({ data: { request: {} } })
      .mockResolvedValueOnce({ data: null }),
  }
  db.mockReturnValue(q)
  auth.mockResolvedValue('owner:abc')
  const req = { action: 'update', version: '0.1.1', digest: 'c'.repeat(64) }
  expect((await post(req)).status).toBe(202)
  expect(q.is).toHaveBeenCalledWith('request', null)
  expect(q.eq).toHaveBeenCalledWith('report->offer->>digest', req.digest)
  expect(q.eq).toHaveBeenCalledWith('report->offer->>version', req.version)
  expect((await post(req)).status).toBe(409)
})
