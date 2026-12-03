import { afterEach, expect, it, vi } from 'vitest'
import { liveRead } from './liven-account'
import { encryptSecret } from './secrets'

vi.mock('./env', () => ({
  serverEnv: () => ({
    SUPABASE_URL: 'https://database.example',
    SUPABASE_SERVICE_ROLE_KEY: 'test-only',
    APP_ENCRYPTION_KEY: '00'.repeat(32),
  }),
}))

const grant = (letter: string) => ({
  access_token: 'lva_' + letter.repeat(43),
  refresh_token: 'lvr_' + letter.repeat(43),
  token_type: 'Bearer',
  scope: 'draft:read',
  expires_in: 900,
})
const expired = () => ({
  id: 'original',
  credentials: encryptSecret(JSON.stringify(grant('a'))),
  expires_at: new Date(Date.now() - 1000).toISOString(),
  refresh_lease: '-infinity',
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it('serves concurrent link and settings reads using one rotated grant', async () => {
  const initial = expired()
  const stored = { ...initial }
  const providerReads: string[] = []
  let exchanges = 0,
    leaseMisses = 0
  let allowExchange!: () => void
  const contention = new Promise<void>((resolve) => {
    allowExchange = resolve
  })
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit) => {
    const url = new URL(input)
    if (url.pathname === '/oauth/token') {
      exchanges++
      expect(String(init.body)).toContain(grant('a').refresh_token)
      await contention
      return Response.json(grant('b'))
    }
    if (url.pathname === '/agent/heard') {
      providerReads.push(new Headers(init.headers).get('authorization')!)
      return Response.json({ characters: [] })
    }
    expect(url.pathname).toBe('/rest/v1/liven_account_connections')
    expect(url.searchParams.get('id')).toBe('eq.original')
    if (init.method === 'GET') return Response.json([stored])
    const patch = JSON.parse(String(init.body))
    if (patch.credentials) {
      expect(url.searchParams.get('refresh_lease')).toBe('eq.' + stored.refresh_lease)
      Object.assign(stored, patch)
      return Response.json({ id: stored.id })
    }
    expect(url.searchParams.get('credentials')).toBe('eq.' + initial.credentials)
    if (stored.refresh_lease !== '-infinity') {
      leaseMisses++
      allowExchange()
      return Response.json([])
    }
    stored.refresh_lease = patch.refresh_lease
    return Response.json([{ id: stored.id }])
  })
  const list = { action: 'list' }
  await Promise.all([liveRead(initial, list), liveRead(initial, list)])
  expect(exchanges).toBe(1)
  expect(leaseMisses).toBe(1)
  expect(providerReads).toEqual(Array(2).fill('Bearer ' + grant('b').access_token))
})

it('stops waiting if the original connection is disconnected', async () => {
  const initial = { ...expired(), refresh_lease: new Date(Date.now() + 25_000).toISOString() }
  const fetcher = vi.fn(async (input: string | URL, init: RequestInit) => {
    const url = new URL(input)
    expect(url.hostname).toBe('database.example')
    expect(url.searchParams.get('id')).toBe('eq.original')
    expect(init.method).toBe('GET')
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetcher)
  await expect(liveRead(initial, { action: 'list' })).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining('connection changed'),
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})
