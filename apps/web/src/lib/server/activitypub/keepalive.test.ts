import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/activitypub/pilot/route'
import { startKeepalive } from '../../../../scripts/federation/keepalive'

const warm = vi.hoisted(() => vi.fn())
vi.mock('../public-matrix-transport', () => ({ warmCheckPool: warm }))
const key = 'test'.repeat(10)
const probe = vi.fn()
function call(extra = {}, token = key) {
  return POST(
    new Request('https://heardme.app/api/activitypub/pilot', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({ op: 'keepalive', ...extra }),
    }),
  )
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
  vi.stubEnv('HEARD_INBOX_SECRET', key)
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('VERCEL_REGION', 'syd1')
  vi.stubEnv('VERCEL_DEPLOYMENT_ID', undefined)
  vi.stubEnv('HEARD_FEDERATION_KEEPALIVE_EVENT', 'demo_1-A')
  warm.mockResolvedValue(98)
  vi.stubGlobal('fetch', probe)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
  probe.mockReset()
  warm.mockReset()
})

it('only sends anonymous OPTIONS to the configured literal path and returns timings', async () => {
  probe.mockResolvedValueOnce(
    new Response(null, { status: 204, headers: { 'x-vercel-id': 'syd1::abc' } }),
  )
  expect(await (await call()).json()).toEqual({
    region: 'syd1',
    edge: 'syd1',
    status: 204,
    checkMs: 98,
    ms: expect.any(Number),
  })
  expect(probe).toHaveBeenCalledTimes(1)
  expect(probe).toHaveBeenCalledWith('https://heardme.app/ap/braddown/posts/$demo_1-A', {
    method: 'OPTIONS',
    headers: { 'user-agent': 'Heard-Sydney-Keepalive/1.0' },
    redirect: 'error',
    cache: 'no-store',
    signal: expect.any(AbortSignal),
  })
})

it('fails closed outside production Sydney and never accepts a caller-supplied URL', async () => {
  expect((await call({}, 'bad')).status).toBe(403)
  expect((await call({ url: 'https://example.org/' })).status).toBe(400)
  vi.stubEnv('HEARD_FEDERATION_KEEPALIVE_EVENT', '../bad')
  expect((await call()).status).toBe(503)
  vi.stubEnv('HEARD_FEDERATION_KEEPALIVE_EVENT', undefined)
  expect((await call()).status).toBe(204)
  vi.stubEnv('VERCEL_REGION', 'sin1')
  expect((await call()).status).toBe(403)
  vi.stubEnv('VERCEL_REGION', 'syd1')
  vi.stubEnv('VERCEL_ENV', 'preview')
  expect((await call()).status).toBe(403)
  expect(probe).not.toHaveBeenCalled()
  expect(warm).not.toHaveBeenCalled()
})

it('reports a gateway failure or timeout without fetching the post', async () => {
  probe
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockRejectedValueOnce(Error('timeout'))
  expect((await call()).status).toBe(502)
  expect((await call()).status).toBe(503)
  expect(probe).toHaveBeenCalledTimes(2)
})

it('starts immediately, skips overlapping ticks and recovers on the next interval', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const success = vi.spyOn(console, 'info').mockImplementation(() => {})
  let release!: (r: Response) => void
  const callback = vi
    .fn()
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve
      }),
    )
    .mockRejectedValueOnce(Error('timeout'))
    .mockResolvedValueOnce(Response.json({ region: 'syd1', edge: 'syd1', status: 204, ms: 230 }))
  const timer = startKeepalive(callback)
  expect(callback).toHaveBeenCalledWith({ op: 'keepalive' })
  await vi.advanceTimersByTimeAsync(20000)
  expect(callback).toHaveBeenCalledTimes(1)
  release(new Response(null, { status: 503 }))
  await vi.advanceTimersByTimeAsync(39999)
  expect(callback).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(callback).toHaveBeenCalledTimes(3)
  expect(success).toHaveBeenCalledWith('Sydney keepalive', 'syd1', 'syd1', 204, 230)
  clearInterval(timer)
})

it('accepts a successful Sydney probe without an optional edge ID', async () => {
  vi.useFakeTimers()
  const success = vi.spyOn(console, 'info').mockImplementation(() => {})
  probe.mockResolvedValueOnce(new Response(null, { status: 204 }))
  const timer = startKeepalive(() => call())
  await vi.advanceTimersByTimeAsync(1)
  expect(success).toHaveBeenCalledWith(
    'Sydney keepalive',
    'syd1',
    'unknown',
    204,
    expect.any(Number),
  )
  clearInterval(timer)
})

it('warms the anonymous profile route without forwarding credentials or delaying retries for federation', async () => {
  vi.useFakeTimers()
  vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_test')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  probe.mockImplementation(async (url: string) => {
    if (url.endsWith('/u/_warm')) throw Error('timeout')
    return new Response(null, { status: 204 })
  })
  expect((await call({}, 'bad')).status).toBe(403)
  expect(probe).not.toHaveBeenCalled()
  expect((await call()).status).toBe(200)
  expect(probe).toHaveBeenCalledWith('https://heardme.app/u/_warm', {
    method: 'GET',
    headers: { 'user-agent': 'Heard-Sydney-Keepalive/1.0' },
    redirect: 'error',
    cache: 'no-store',
    signal: expect.any(AbortSignal),
  })
  expect(warn).toHaveBeenCalledTimes(1)
  await call()
  expect(probe).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(300000)
  await call()
  expect(probe).toHaveBeenCalledTimes(5)
  vi.stubEnv('HEARD_PROFILE_WARMUP', '0')
  await vi.advanceTimersByTimeAsync(300000)
  await call()
  expect(probe).toHaveBeenCalledTimes(6)
})
