import { expect, it, vi } from 'vitest'
import { profileFor, readableName, profileHandle } from './remote-profile'
it('omits internal IDs, keeps public names and falls back to a federated handle', () => {
  expect(readableName(' @brad:heard.test ')).toBeUndefined()
  expect(readableName(' Brad Down ')).toBe('Brad Down')
  expect(profileHandle(new URL('https://heard.test/ap/brad'))).toBe('@brad@heard.test')
})
it('shares active requests but retries a failed profile lookup', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockResolvedValue(Response.json({ name: 'Chuck Farley' }))
  vi.stubGlobal('fetch', fetcher)
  try {
    const read = () => profileFor(null, 'https://test.example/ap/chuck', 'profile=test')
    const pending = read()
    expect(read()).toBe(pending)
    expect(await pending).toEqual({})
    expect(await read()).toEqual({ name: 'Chuck Farley' })
    expect(await read()).toEqual({ name: 'Chuck Farley' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})
