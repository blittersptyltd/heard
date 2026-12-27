import { it, expect, vi } from 'vitest'
import { preparePublicPost } from './post-mentions'
it('sends only a bounded anonymous hint for hosted posts and tolerates errors', async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockImplementationOnce(() => {
      throw Error('unsupported')
    })
  vi.stubGlobal('fetch', send)
  vi.useFakeTimers()
  try {
    vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'blitters.heardme.app')
    await preparePublicPost()
    expect(send).not.toHaveBeenCalled()
    vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
    await preparePublicPost()
    await preparePublicPost()
    expect(send).toHaveBeenCalledExactlyOnceWith('/api/post-mentions', {
      method: 'HEAD',
      headers: { 'X-Heard-Prepare': 'post' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: expect.any(AbortSignal),
    })
    vi.advanceTimersByTime(31000)
    await preparePublicPost()
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  }
})
