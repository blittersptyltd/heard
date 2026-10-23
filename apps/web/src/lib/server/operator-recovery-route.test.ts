import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({
  enabled: 'false',
  security: 'true',
  start: vi.fn(),
  deps: vi.fn(),
}))
vi.mock('./env', () => ({
  serverEnv: () => ({
    OPERATOR_RECOVERY_ENABLED: mocks.enabled,
    AUTH_SECURITY_ENABLED: mocks.security,
    AUTH_GATEWAY_KEY: 'k'.repeat(64),
    OPERATOR_USER_IDS: '@braddown:heardme.app',
  }),
}))
vi.mock('./security-deps', () => ({ securityDeps: mocks.deps }))
vi.mock('./security', async (original) => ({
  ...(await original<typeof import('./security')>()),
  startOperatorRecovery: mocks.start,
}))
import { POST } from '@/app/api/operator/recovery/route'
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
  mocks.enabled = 'false'
  mocks.security = 'true'
  mocks.start.mockResolvedValue({ challengeId: 'challenge' })
})
function request(username = 'braddown', key?: string, extra = {}) {
  return new NextRequest('https://heardme.app/api/operator/recovery', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer operator-session',
      ...(key ? { 'x-heard-gateway-key': key } : {}),
    },
    body: JSON.stringify({ username, email: 'BradDown@gmail.com', ...extra }),
  })
}
it('is disabled by default even with the infrastructure key', async () => {
  expect((await POST(request('braddown', 'k'.repeat(64)))).status).toBe(404)
  expect(mocks.deps).not.toHaveBeenCalled()
})
it('does not accept browser sessions, incorrect keys, non-operators or arbitrary body fields', async () => {
  mocks.enabled = 'true'
  for (const req of [
    request(),
    request('braddown', 'wrong'),
    request('member', 'k'.repeat(64)),
    request('braddown', 'k'.repeat(64), { userId: '@member:heardme.app' }),
  ]) {
    expect([400, 403]).toContain((await POST(req)).status)
  }
  expect(mocks.deps).not.toHaveBeenCalled()
})
it('requires account security to be enabled and only dispatches a normalized configured operator', async () => {
  mocks.enabled = 'true'
  mocks.security = 'false'
  expect((await POST(request('braddown', 'k'.repeat(64)))).status).toBe(404)
  mocks.security = 'true'
  const response = await POST(request('braddown', 'k'.repeat(64)))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(mocks.start).toHaveBeenCalledWith(
    undefined,
    '@braddown:heardme.app',
    'braddown@gmail.com',
    'unknown',
  )
})
