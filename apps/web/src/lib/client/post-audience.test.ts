import { afterEach, expect, it, vi } from 'vitest'
import type { HeardClient, HeardPost } from '@heard/core'
import { changePostAudience } from '@heard/core'
import { updatePostAudience } from './post-audience'

vi.mock('@heard/core', () => ({ changePostAudience: vi.fn() }))

const heard = {
  userId: '@author:test',
  matrix: { getDeviceId: () => 'DEVICE', getAccessToken: () => 'test-token' },
} as unknown as HeardClient
const post = {
  eventId: '$original',
  roomId: '!private',
  author: heard.userId,
  ts: 42,
  body: 'private text',
} as HeardPost
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('recovers a lost completion response without publishing twice or storing post content', async () => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  })
  vi.stubGlobal('navigator', {})
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ operation: 'operation' }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', request)
  vi.mocked(changePostAudience).mockImplementation(async (_client, _source, _target, claim) => {
    await claim!()
    return '$public'
  })
  await expect(updatePostAudience(heard, post, 'everyone')).rejects.toThrow(/Retry on this device/)
  expect([...store.values()].join('')).not.toContain(post.body)
  await updatePostAudience(heard, post, 'everyone')
  expect(changePostAudience).toHaveBeenCalledTimes(1)
  expect(store.size).toBe(0)
  expect(request.mock.calls.map(([, init]) => JSON.parse(init.body).action)).toEqual([
    'claim',
    'finish',
    'finish',
  ])
})
