import { afterEach, describe, expect, it, vi } from 'vitest'
import { followConnections } from '@/lib/client/heard'

afterEach(() => vi.unstubAllGlobals())

describe('followConnections', () => {
  it('records AI follows for newly followed personas only, and never throws', async () => {
    const fetch = vi.fn(
      async () => new Response('{}', { headers: { 'content-type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetch)
    const heard = {
      autoFollowConnections: vi.fn(async () => ['@ai.gav_doyle:heardme.app', '@ben:heardme.app']),
      matrix: { getAccessToken: () => 'token' },
    }
    await followConnections(heard as never)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(
      JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string),
    ).toEqual({
      profileUserId: '@ai.gav_doyle:heardme.app',
      following: true,
    })
    fetch.mockRejectedValue(new Error('offline'))
    await expect(followConnections(heard as never)).resolves.toBeUndefined()
  })
})
