import { afterEach, expect, it, vi } from 'vitest'

vi.mock('./env', () => ({
  serverEnv: () => ({
    HOMESERVER_URL: 'https://matrix.example',
    HOMESERVER_SERVICE_USER: 'service',
    HOMESERVER_SERVICE_PASSWORD: 'fixture-password',
    AUTH_GATEWAY_KEY: 'fixture-gateway',
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('shares service logins across concurrent reads and renews a revoked session once', async () => {
  let logins = 0
  let revoked = false
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    if (url.endsWith('/login')) {
      expect(headers.get('x-heard-gateway-key')).toBe('fixture-gateway')
      return Response.json({ access_token: 'token-' + ++logins })
    }
    expect(headers.has('x-heard-gateway-key')).toBe(false)
    const status = revoked && headers.get('Authorization') === 'Bearer token-1' ? 401 : 200
    return new Response(null, { status })
  })
  vi.stubGlobal('fetch', request)
  const { matrixGet } = await import('./public-profile')
  const read = () => Promise.all(Array.from({ length: 12 }, () => matrixGet('/room/state')))
  expect((await read()).every((r) => r.ok)).toBe(true)
  expect(logins).toBe(1)
  revoked = true
  expect((await read()).every((r) => r.ok)).toBe(true)
  expect(logins).toBe(2)
})

it('can recover from a failed login and preserves a room access denial', async () => {
  let logins = 0
  vi.stubGlobal('fetch', async (url: string) => {
    if (!url.endsWith('/login')) return new Response(null, { status: 403 })
    return ++logins === 1
      ? new Response(null, { status: 429 })
      : Response.json({ access_token: 'fixture' })
  })
  const { matrixGet } = await import('./public-profile')
  await expect(matrixGet('/state')).rejects.toThrow('429')
  expect((await matrixGet('/state')).status).toBe(403)
  expect(logins).toBe(2)
})
