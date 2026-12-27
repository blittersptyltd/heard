import { NextRequest } from 'next/server'
import { it, expect, vi } from 'vitest'

const warm = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/server/public-matrix-transport', async (original) => ({
  ...(await original<typeof import('@/lib/server/public-matrix-transport')>()),
  warmCheckPool: warm,
}))
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => void fn(),
}))
it('only prewarms the hosted worker for same-origin hints, once per cooldown', async () => {
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('HEARD_LOCAL_ONLY', undefined)
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  vi.stubEnv('HEARD_OUTBOUND_WORKER', '0')
  try {
    const { HEAD } = await import('./route')
    vi.useFakeTimers()
    const hint = (site = 'same-origin', kind = 'post') =>
      HEAD(
        new NextRequest('https://heardme.app/api/post-mentions', {
          method: 'HEAD',
          headers: { 'sec-fetch-site': site, 'x-heard-prepare': kind },
        }),
      )
    hint()
    vi.stubEnv('HEARD_OUTBOUND_WORKER', '1')
    hint('cross-site')
    hint('same-origin', '')
    expect(warm).not.toHaveBeenCalled()
    warm.mockRejectedValueOnce(Error('unavailable'))
    expect(hint().status).toBe(204)
    expect(hint().headers.get('cache-control')).toContain('no-store')
    expect(warm).toHaveBeenCalledExactlyOnceWith(true)
    vi.advanceTimersByTime(30000)
    hint()
    expect(warm).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  }
})
