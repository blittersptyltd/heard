import { afterEach, expect, it, vi } from 'vitest'

vi.mock('undici', () => ({
  Pool: class {},
  fetch: (url: URL, init: RequestInit) => fetch(url.href, init),
}))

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

it('overlaps a single login with lookup without requesting room data early', async () => {
  let release!: (response: Response) => void
  const login = new Promise<Response>((r) => {
    release = r
  })
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/login')) return login
    const headers = new Headers(init.headers)
    expect(headers.get('Authorization')).toBe('Bearer ordinary')
    expect(headers.has('x-heard-gateway-key')).toBe(false)
    return Response.json([])
  })
  vi.stubGlobal('fetch', request)
  const { preparePublicSession, matrixGet } = await import('./public-profile')
  preparePublicSession()
  preparePublicSession()
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls[0][0]).toMatch(/\/login$/)
  const read = matrixGet('/_matrix/client/v3/rooms/!room/state')
  release(Response.json({ access_token: 'ordinary' }))
  expect((await read).status).toBe(200)
  expect(request).toHaveBeenCalledTimes(2)
})

it('uses the login pool for aliases and policy, keeping gateway credentials off reads', async () => {
  const request = vi.fn(async (url: string, init: RequestInit & { dispatcher?: unknown }) => {
    expect(init.redirect).toBe('error')
    return Response.json(url.endsWith('/login') ? { access_token: 'ordinary' } : {})
  })
  vi.stubGlobal('fetch', request)
  const { matrixGet } = await import('./public-profile')
  const alias = '/_matrix/client/v3/directory/room/%23p.demo%3Aexample.org'
  await Promise.all([matrixGet(alias), matrixGet('/_matrix/client/v3/rooms/!room/state')])
  expect(request).toHaveBeenCalledTimes(3)
  const pool = request.mock.calls[0][1].dispatcher
  expect(pool).toBeDefined()
  for (const [, init] of request.mock.calls.slice(1)) {
    expect(init.dispatcher).toBe(pool)
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer ordinary')
    expect(new Headers(init.headers).has('x-heard-gateway-key')).toBe(false)
  }
  await matrixGet(alias, 'bytes=0-9')
  expect(request.mock.calls[3][1].dispatcher).toBeUndefined()
})

it('shares the ordinary login between route bundles only within one deployment', async () => {
  let logins = 0
  let reads = 0
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/login')) return Response.json({ access_token: 'token-' + ++logins })
    reads++
    return Response.json([])
  })
  try {
    for (const deploy of ['one', 'one', 'two']) {
      vi.stubEnv('VERCEL_DEPLOYMENT_ID', deploy)
      vi.resetModules()
      const { matrixGet } = await import('./public-profile')
      await matrixGet('/_matrix/client/v3/rooms/!room/state')
    }
    expect(logins).toBe(2)
    expect(reads).toBe(3)
  } finally {
    vi.unstubAllEnvs()
  }
})

it('shares the standalone directory login with the visitor route and renews it once', async () => {
  let logins = 0
  vi.stubEnv('HEARD_LOCAL_ONLY', '0')
  vi.stubEnv('VERCEL_DEPLOYMENT_ID', undefined)
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/login')) return Response.json({ access_token: 'session-' + ++logins })
    const headers = new Headers(init.headers)
    expect(headers.has('x-heard-gateway-key')).toBe(false)
    if (url.endsWith('/user_directory/search')) {
      if (headers.get('authorization') === 'Bearer session-1')
        return new Response(null, { status: 401 })
      return Response.json({ results: [] })
    }
    return Response.json([])
  })
  try {
    const first = await import('./public-profile')
    await first.matrixGet('/room/state')
    vi.resetModules()
    const second = await import('./public-profile')
    await second.matrixGet('/room/state')
    expect(logins).toBe(1)
    expect(await second.localDirectory('Alex')).toEqual([])
    await first.matrixGet('/room/state')
    expect(logins).toBe(2)
  } finally {
    vi.unstubAllEnvs()
  }
})
