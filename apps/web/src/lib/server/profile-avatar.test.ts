import { afterEach, expect, it, vi } from 'vitest'

vi.mock('undici', () => ({
  Pool: class {},
  fetch: (url: URL, init: RequestInit) => fetch(url.href, init),
}))

vi.mock('./env', () => ({
  serverEnv: () => ({
    HOMESERVER_URL: 'https://matrix.test',
    HOMESERVER_SERVICE_USER: 'service',
    HOMESERVER_SERVICE_PASSWORD: 'test-only',
  }),
}))

afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

it('reads the Matrix profile avatar and returns null when unset, invalid or unreadable', async () => {
  const { loadProfileAvatar } = await import('./public-profile')
  const answers: Response[] = [
    json({ access_token: 'service-token' }),
    json({ avatar_url: 'mxc://heardme.app/photo' }),
    json({}),
    json({ avatar_url: 'https://elsewhere.example/a.png' }),
    json({ errcode: 'M_NOT_FOUND' }, 404),
  ]
  const fetch = vi.fn(async () => answers.shift()!)
  vi.stubGlobal('fetch', fetch)
  expect(await loadProfileAvatar('@ai.gav_doyle:heardme.app')).toBe('mxc://heardme.app/photo')
  expect(fetch).toHaveBeenLastCalledWith(
    'https://matrix.test/_matrix/client/v3/profile/%40ai.gav_doyle%3Aheardme.app/avatar_url',
    expect.anything(),
  )
  expect(await loadProfileAvatar('@ai.a:heardme.app')).toBeNull()
  expect(await loadProfileAvatar('@ai.b:heardme.app')).toBeNull()
  expect(await loadProfileAvatar('@ai.c:heardme.app')).toBeNull()
})
