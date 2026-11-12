import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { watchLivenProfileSync } from './liven-profile-sync'
vi.mock('./session', () => ({ loadSession: () => ({ accessToken: 'owner-session' }) }))
vi.mock('./liven-profile-apply', () => ({
  applyLivenProfile: vi.fn(),
  readPendingLivenApply: vi.fn(),
  readLivenAvatarState: vi.fn(),
}))
const joinRoom = vi.fn()
const heard = { userId: '@owner:test', matrix: { joinRoom } } as any
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
  vi.stubGlobal('navigator', {})
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes('joining') ? { targets: ['@agent:test'] } : { enabled: true, active: null },
    })),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('joins only server-authorized agent profile targets and stops with the last subscriber', async () => {
  joinRoom.mockResolvedValue({})
  const stop = watchLivenProfileSync(heard)
  const stopSecond = watchLivenProfileSync(heard)
  await vi.advanceTimersByTimeAsync(1)
  expect(joinRoom).toHaveBeenCalledExactlyOnceWith('#u.agent:test')
  stop()
  await vi.advanceTimersByTimeAsync(10000)
  expect(joinRoom).toHaveBeenCalledTimes(1)
  stopSecond()
  const count = vi.mocked(fetch).mock.calls.length
  await vi.advanceTimersByTimeAsync(60000)
  expect(fetch).toHaveBeenCalledTimes(count)
})
it('retries an invitation that has not arrived yet', async () => {
  joinRoom.mockRejectedValueOnce(new Error('not invited')).mockResolvedValue({})
  const stop = watchLivenProfileSync(heard)
  await vi.advanceTimersByTimeAsync(10001)
  expect(joinRoom).toHaveBeenCalledTimes(2)
  stop()
})
