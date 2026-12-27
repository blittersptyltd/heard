import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/activitypub/post-registration/route'
import { postRegistration } from './post-registration'

const primary = vi.hoisted(() => vi.fn())
const retry = vi.hoisted(() => vi.fn().mockReturnThis())
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ abortSignal: vi.fn().mockReturnThis(), retry, maybeSingle: primary }),
      }),
    }),
  }),
}))
vi.mock('../env', () => ({ serverEnv: () => ({ APP_ENCRYPTION_KEY: 'aa'.repeat(32) }) }))

const row = { username: 'demo', kind: 'Person', room_id: '!room', enabled: true }
const relay = vi.fn(async (url: string, init: RequestInit) => POST(new Request(url, init)))
let clock = Date.now()
beforeEach(() => {
  // Start beyond any temporary outage window from the preceding test.
  clock += 60_000
  vi.useFakeTimers({ now: clock })
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('VERCEL_REGION', 'sin1')
  vi.stubGlobal('fetch', relay)
  retry.mockReturnThis()
  primary.mockResolvedValue({ data: row, error: null })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it('reads the primary each time, including disabled and absent registrations', async () => {
  expect(await postRegistration('demo')).toEqual(row)
  primary.mockResolvedValueOnce({ data: { ...row, enabled: false } })
  expect(await postRegistration('demo')).toEqual({ ...row, enabled: false })
  primary.mockResolvedValueOnce({ data: null })
  expect(await postRegistration('demo')).toBeNull()
  expect(primary).toHaveBeenCalledTimes(3)
  expect(relay).toHaveBeenCalledTimes(3)
  const [url, init] = relay.mock.calls[0]
  expect(url).toBe('https://heardme.app/api/activitypub/post-registration')
  expect(init).toMatchObject({ cache: 'no-store', redirect: 'error', method: 'POST' })
  expect(JSON.stringify(init)).not.toContain('aa'.repeat(32))
  expect((await relay.mock.results[0].value).headers.get('cache-control')).toContain('no-store')
})

it('rejects missing, expired and mismatched requests before any primary read', async () => {
  await postRegistration('demo')
  primary.mockClear()
  const [url, init] = relay.mock.calls[0]
  const wrong = new Headers(init.headers)
  wrong.set('x-heard-profile', 'other')
  expect((await POST(new Request(url, { method: 'POST' }))).status).toBe(403)
  expect((await POST(new Request(url, { ...init, headers: wrong }))).status).toBe(403)
  vi.advanceTimersByTime(11000)
  expect((await POST(new Request(url, init))).status).toBe(403)
  expect(primary).not.toHaveBeenCalled()
})

it('keeps other deployments and regions on direct reads', async () => {
  vi.stubEnv('VERCEL_REGION', 'syd1')
  expect(await postRegistration('demo')).toEqual(row)
  vi.stubEnv('VERCEL_REGION', 'sin1')
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'example.org')
  expect(await postRegistration('demo')).toEqual(row)
  expect(relay).not.toHaveBeenCalled()
})

it('finishes a slow Sydney read once, shares in-flight work and discards the result', async () => {
  const deadlines = vi.spyOn(AbortSignal, 'timeout')
  primary.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 850))
    return { data: row }
  })
  const pending = Promise.all([postRegistration('demo'), postRegistration('demo')])
  await vi.advanceTimersByTimeAsync(850)
  expect(await pending).toEqual([row, row])
  expect(relay).toHaveBeenCalledTimes(1)
  expect(primary).toHaveBeenCalledTimes(1)
  expect(retry).toHaveBeenCalledWith(false)
  expect(deadlines).toHaveBeenCalledWith(2000)
  expect(relay.mock.calls[0][1].signal?.aborted).toBe(false)
  primary.mockResolvedValueOnce({ data: { ...row, enabled: false } })
  expect((await postRegistration('demo'))?.enabled).toBe(false)
  expect(primary).toHaveBeenCalledTimes(2)
})

it('keeps simultaneous profile reads separate', async () => {
  const other = { ...row, username: 'other' }
  primary.mockResolvedValueOnce({ data: row }).mockResolvedValueOnce({ data: other })
  expect(await Promise.all([postRegistration('demo'), postRegistration('other')])).toEqual([
    row,
    other,
  ])
  expect(primary).toHaveBeenCalledTimes(2)
})

it('can use the primary immediately if the route is absent before a read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  relay.mockResolvedValueOnce(new Response(null, { status: 404 }))
  expect(await postRegistration('demo')).toEqual(row)
  expect(primary).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(16000)
  expect(await postRegistration('demo')).toEqual(row)
  expect(relay).toHaveBeenCalledTimes(2)
})

it.each(['lost', 'invalid', 'mismatched', 'failed'] as const)(
  'does not replay a read with a %s receipt and recovers on the next request',
  async (kind) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    relay.mockImplementationOnce(async (url, init) => {
      const response = await POST(new Request(url, init))
      if (kind === 'lost') throw new DOMException('Timeout', 'TimeoutError')
      if (kind === 'failed') return new Response(null, { status: 503 })
      if (kind === 'invalid')
        return Response.json({ username: 'other', registration: null, databaseMs: 1 })
      return Response.json({
        ...(await response.json()),
        registration: { ...row, username: 'other' },
      })
    })
    await expect(postRegistration('demo')).rejects.toThrow('temporarily unavailable')
    expect(primary).toHaveBeenCalledTimes(1)
    primary.mockResolvedValueOnce({ data: { ...row, enabled: false } })
    expect((await postRegistration('demo'))?.enabled).toBe(false)
    expect(primary).toHaveBeenCalledTimes(2)
    expect(relay).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(16000)
    expect(await postRegistration('demo')).toEqual(row)
    expect(relay).toHaveBeenCalledTimes(2)
  },
)

it('authenticates the Railway callback and checks the live registration on each request', async () => {
  const { POST: lookup } = await import('@/app/api/activitypub/pilot/route')
  vi.stubEnv('HEARD_INBOX_SECRET', 'x'.repeat(32))
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  const ask = (token: string, username = 'demo') =>
    lookup(
      new Request('https://heardme.app/api/activitypub/pilot', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token },
        body: JSON.stringify({ op: 'post', username, eventId: '$post', literal: true, web: false }),
      }),
    )
  expect((await ask('fake')).status).toBe(403)
  const key = 'x'.repeat(32)
  expect((await ask(key, '../test')).status).toBe(400)
  expect(primary).not.toHaveBeenCalled()
  expect(await (await ask(key)).json()).toEqual({ registration: row })
  primary.mockResolvedValueOnce({ data: { ...row, enabled: false }, error: null })
  expect((await ask(key)).status).toBe(404)
  expect(primary).toHaveBeenCalledTimes(2)
})
