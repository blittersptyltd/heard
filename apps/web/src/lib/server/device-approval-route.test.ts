import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({
  identity: vi.fn(),
  alert: vi.fn(),
  pending: vi.fn(),
  resolve: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIsDevice: mocks.identity }))
vi.mock('./device-approval', () => ({
  requestApprovalAlert: mocks.alert,
  pendingApprovals: mocks.pending,
}))
vi.mock('./device-approval-deps', () => ({
  realDeviceApprovalDeps: () => ({ resolve: mocks.resolve }),
}))
import { POST, GET, DELETE } from '@/app/api/devices/approval/route'
const req = (method: string, query = '') =>
  new NextRequest(`https://heard.test/api/devices/approval${query}`, {
    method,
    ...(method === 'POST'
      ? { body: JSON.stringify({ userId: '@victim:heard', deviceId: 'forged' }) }
      : {}),
  })
beforeEach(() => {
  vi.clearAllMocks()
  mocks.identity.mockResolvedValue({ userId: '@alice:heard', deviceId: 'real' })
  mocks.alert.mockResolvedValue({ status: 'pending' })
  mocks.pending.mockResolvedValue([])
})
it('uses only the homeserver identity and device, never caller supplied targets', async () => {
  expect((await POST(req('POST'))).status).toBe(200)
  expect(mocks.alert).toHaveBeenCalledWith(expect.anything(), '@alice:heard', 'real')
})
it('requires device authentication on every operation', async () => {
  mocks.identity.mockResolvedValue({ userId: '@alice:heard', deviceId: null })
  for (const [method, handler] of [
    ['POST', POST],
    ['GET', GET],
    ['DELETE', DELETE],
  ] as const)
    expect((await handler(req(method))).status).toBe(401)
  expect(mocks.alert).not.toHaveBeenCalled()
})
it('loads same-account requests and scopes dismissal to that account', async () => {
  const result = await GET(req('GET'))
  expect(result.headers.get('cache-control')).toBe('no-store')
  expect(mocks.pending).toHaveBeenCalledWith(expect.anything(), '@alice:heard', 'real')
  expect((await DELETE(req('DELETE', '?id=bad'))).status).toBe(400)
  expect((await DELETE(req('DELETE', '?id=00000000-0000-4000-8000-000000000001'))).status).toBe(200)
  expect(mocks.resolve).toHaveBeenCalledWith('@alice:heard', '00000000-0000-4000-8000-000000000001')
})
