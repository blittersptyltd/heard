import { describe, expect, it, vi } from 'vitest'
import {
  cachedPublicPreview,
  clearProfileImageCaches,
  createMediaCache,
  MAX_PREVIEW_BYTES,
} from './media-cache'

const blob = () => new Blob(['x'], { type: 'image/jpeg' })

describe('createMediaCache', () => {
  it('fetches once for many users of the same image and revokes after the last release', async () => {
    let n = 0
    const revoke = vi.fn()
    const cache = createMediaCache(() => `blob:${++n}`, revoke)
    const load = vi.fn(async () => blob())
    const urls = await Promise.all(Array.from({ length: 25 }, () => cache.acquire('a', load)))
    expect(load).toHaveBeenCalledTimes(1)
    expect(new Set(urls)).toEqual(new Set(['blob:1']))
    for (let i = 0; i < 24; i++) cache.release('a')
    await Promise.resolve()
    expect(revoke).not.toHaveBeenCalled()
    cache.release('a')
    await Promise.resolve()
    await Promise.resolve()
    expect(revoke).toHaveBeenCalledWith('blob:1')
    expect(cache.size()).toBe(0)
  })

  it('keeps different images and sizes separate', async () => {
    const cache = createMediaCache(
      (b) => `blob:${b.size}`,
      () => {},
    )
    const load = vi.fn(async () => blob())
    await cache.acquire('48|a', load)
    await cache.acquire('80|a', load)
    await cache.acquire('48|b', load)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('does not cache failures, so a later mount retries', async () => {
    const cache = createMediaCache(
      () => 'blob:ok',
      () => {},
    )
    expect(await cache.acquire('a', async () => null)).toBeNull()
    await Promise.resolve()
    expect(cache.size()).toBe(0)
    expect(await cache.acquire('a', async () => blob())).toBe('blob:ok')
    expect(await cache.acquire('b', () => Promise.reject(new Error('net')))).toBeNull()
  })
})

describe('persistent profile images', () => {
  it('reuses bytes across mounts, isolates accounts, and fetches changed images', async () => {
    const { cachedAvatar } = await import('./media-cache')
    const values = new Map<string, Response>()
    const cache = {
      match: async (key: string) => values.get(key)?.clone(),
      put: async (key: string, value: Response) => {
        values.set(key, value)
      },
      keys: async () => [...values.keys()],
      delete: async (key: string) => values.delete(key),
    }
    const storage = { open: async () => cache } as unknown as CacheStorage
    const load = vi.fn(async () => blob())
    await cachedAvatar('alice', 'https://matrix/a', load, storage)
    await cachedAvatar('alice', 'https://matrix/a', load, storage)
    expect(load).toHaveBeenCalledTimes(1)
    await cachedAvatar('bob', 'https://matrix/a', load, storage)
    await cachedAvatar('alice', 'https://matrix/b', load, storage)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('loads normally when persistent storage is blocked and does not store failures', async () => {
    const { cachedAvatar } = await import('./media-cache')
    const storage = {
      open: async () => {
        throw new Error('blocked')
      },
    } as unknown as CacheStorage
    const load = vi.fn(async () => blob())
    expect(await cachedAvatar('alice', 'a', load, storage)).toBeInstanceOf(Blob)
    expect(await cachedAvatar('alice', 'a', async () => null, storage)).toBeNull()
  })
})

it('keeps eight small public previews, separates accounts and clears both caches on logout', async () => {
  const values = new Map<string, Response>()
  const remove = vi.fn(async () => values.clear())
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (key: string) => values.get(key)?.clone(),
      put: async (key: string, response: Response) => values.set(key, response),
      keys: async () => [...values.keys()],
      delete: async (key: string) => values.delete(key),
    }),
    delete: remove,
  })
  try {
    const load = vi.fn(async () => new Blob(['image'], { type: 'image/jpeg' }))
    for (let i = 0; i < 9; i++) await cachedPublicPreview('alice', 'mxc://example/' + i, load)
    expect(values.size).toBe(8)
    const last = 'mxc://example/8'
    await cachedPublicPreview('alice', last, load)
    expect(load).toHaveBeenCalledTimes(9)
    await cachedPublicPreview('bob', last, load)
    await cachedPublicPreview('alice', 'mxc://example/0', load)
    expect(load).toHaveBeenCalledTimes(11)
    await clearProfileImageCaches()
    expect(remove).toHaveBeenCalledTimes(2)
    await cachedPublicPreview(
      'alice',
      last,
      async () => new Blob([new Uint8Array(MAX_PREVIEW_BYTES + 1)], { type: 'image/jpeg' }),
    )
    expect(values.size).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})
