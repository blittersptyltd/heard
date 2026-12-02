import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from './route'

const mock = vi.hoisted(() => ({ exchange: vi.fn(), logout: vi.fn() }))
const origin = 'https://heard.example'
const provider = 'heard-web'
vi.mock('@/lib/server/openid-config', () => ({
  openIdConfiguration: () => ({ origin, provider, matrix: 'https://matrix.example' }),
}))
vi.mock('@/lib/server/env', () => ({
  serverEnv: () => ({
    HOMESERVER_SERVICE_USER: '@bridge:example',
    OPERATOR_USER_IDS: '@operator:example',
  }),
}))
vi.mock('@/lib/server/security-deps', () => ({
  securityDeps: () => ({ serverName: 'example', logout: mock.logout }),
}))
vi.mock('@/lib/server/matrix-fetch', () => ({ matrixServerFetch: mock.exchange }))
const route = (step: string) => ({ params: Promise.resolve({ step }) })
const state = 'a'.repeat(43)
function callback(cookie: string) {
  return new NextRequest(
    origin + '/api/auth/openid/callback?state=' + state + '&loginToken=ticket',
    {
      headers: { cookie: '__Host-heard-openid-state=' + cookie },
    },
  )
}
beforeEach(() => {
  vi.resetAllMocks()
  mock.logout.mockResolvedValue(undefined)
})
it('requires a same-origin navigation to start and binds the return to the browser', async () => {
  const start = (source: string) =>
    POST(
      new NextRequest(origin + '/api/auth/openid/start', {
        method: 'POST',
        headers: { origin: source },
      }),
      route('start'),
    )
  expect((await start('https://other.example')).status).toBe(403)
  const response = await start(origin)
  const cookie = response.cookies.get('__Host-heard-openid-state')
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
  const broker = new URL(response.headers.get('location')!)
  expect(broker.origin).toBe('https://matrix.example')
  expect(broker.searchParams.get('redirectUrl')).toBe(
    origin + '/api/auth/openid/callback?state=' + cookie!.value,
  )
  await GET(callback('another-browser'), route('callback'))
  expect(mock.exchange).not.toHaveBeenCalled()
})
it.each([
  '@operator:example',
  '@bridge:example',
  '@admin:example',
  '@ai.agent:example',
  '@person:elsewhere',
])('revokes the broker device and clears pending access for %s', async (user_id) => {
  mock.exchange.mockResolvedValue(
    Response.json({ user_id, device_id: 'BROWSER', access_token: 'fixture' }),
  )
  const response = await GET(callback(state), route('callback'))
  expect(mock.logout).toHaveBeenCalledWith('fixture')
  expect(response.cookies.get('__Host-heard-openid-pending')?.value).toBe('')
  expect(response.headers.get('location')).toBe(origin + '/login/openid')
})
