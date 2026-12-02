import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({
  enabled: 'false',
  whoIs: vi.fn(),
  action: vi.fn(),
  deps: vi.fn(),
}))
vi.mock('./env', () => ({
  serverEnv: () => ({ AUTH_SECURITY_ENABLED: mocks.enabled, AUTH_GATEWAY_KEY: 'k'.repeat(64) }),
}))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./security-deps', () => ({ securityDeps: mocks.deps }))
vi.mock('./security', async (original) => ({
  ...(await original<typeof import('./security')>()),
  securityAction: mocks.action,
}))
import { POST, GET } from '@/app/api/auth/route'
import { POST as settings } from '@/app/api/security/route'
beforeEach(() => {
  vi.clearAllMocks()
  mocks.enabled = 'false'
  mocks.action.mockResolvedValue({ ok: true })
  mocks.whoIs.mockResolvedValue(null)
})
function request(action: string, key?: string) {
  return new NextRequest('http://localhost/api/auth', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'x-heard-gateway-key': key } : {}) },
    body: JSON.stringify({ action }),
  })
}
it('keeps public enrollment and login unavailable until the gateway cutover is enabled', async () => {
  expect(await (await GET()).json()).toEqual({ enabled: false })
  expect((await POST(request('login'))).status).toBe(503)
  expect((await POST(request('login', 'wrong'))).status).toBe(503)
  expect(mocks.deps).not.toHaveBeenCalled()
})
it('allows only native login through the trusted gateway during staging', async () => {
  expect((await POST(request('reset.start', 'k'.repeat(64)))).status).toBe(503)
  expect((await POST(request('login', 'k'.repeat(64)))).status).toBe(200)
  expect(mocks.action).toHaveBeenCalledTimes(1)
})
it('never treats a public bearer header as authority to change account security', async () => {
  mocks.enabled = 'true'
  await POST(request('mfa.disable'))
  expect(mocks.action).toHaveBeenCalledWith(undefined, { action: 'mfa.disable' }, 'unknown')
})
it('requires homeserver identity for settings before opening service-role dependencies', async () => {
  mocks.enabled = 'true'
  expect((await settings(request('totp.start'))).status).toBe(401)
  expect(mocks.deps).not.toHaveBeenCalled()
})
it('rejects malformed JSON and marks authentication responses non-cacheable', async () => {
  mocks.enabled = 'true'
  const response = await POST(
    new NextRequest('http://localhost/api/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    }),
  )
  expect(response.status).toBe(400)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(mocks.action).not.toHaveBeenCalled()
})

it('transports settings proof in an HttpOnly cookie and binds settings to the verified bearer', async () => {
  mocks.enabled = 'true'
  mocks.action.mockResolvedValueOnce({
    session: { access_token: 'one-device' },
    settingsCookie: 'signed-proof',
  })
  const signedIn = await POST(request('login'))
  expect(await signedIn.json()).toEqual({ session: { access_token: 'one-device' } })
  expect(signedIn.cookies.get('heard_mfa_settings')).toMatchObject({
    path: '/api/security',
    value: 'signed-proof',
    httpOnly: true,
    sameSite: 'strict',
  })
  mocks.whoIs.mockResolvedValue('@alice:heardme.app')
  const result = await settings(
    new NextRequest('http://localhost/api/security', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer one-device',
        cookie: 'heard_mfa_settings=signed-proof',
      },
      body: JSON.stringify({ action: 'totp.start' }),
    }),
  )
  expect(result.status).toBe(200)
  expect(mocks.action).toHaveBeenLastCalledWith(
    undefined,
    { action: 'totp.start' },
    'unknown',
    '@alice:heardme.app',
    { token: 'one-device', cookie: 'signed-proof' },
  )
})
