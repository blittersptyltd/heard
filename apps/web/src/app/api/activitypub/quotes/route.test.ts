import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { PUT, GET } from './route'
import { whoIs } from '@/lib/server/matrix-auth'
import { matrixServerFetch } from '@/lib/server/matrix-fetch'
import { actorUrl, discoverActor } from '@/lib/server/activitypub/actors'
import { domain } from '@/lib/server/activitypub/protocol'
import { quoteSource } from '@/lib/server/activitypub/quotes'
import { registerActor } from '@/lib/server/activitypub/store'

vi.mock('@/lib/server/matrix-auth', () => ({ whoIs: vi.fn() }))
vi.mock('@/lib/server/matrix-fetch', () => ({ matrixServerFetch: vi.fn() }))
vi.mock('@/lib/server/activitypub/actors', async (original) => ({
  ...(await original<typeof import('@/lib/server/activitypub/actors')>()),
  discoverActor: vi.fn(),
}))
vi.mock('@/lib/server/activitypub/quotes', () => ({ quoteSource: vi.fn() }))
vi.mock('@/lib/server/activitypub/store', () => ({ registerActor: vi.fn() }))

const transaction = '18334e48-3967-4fad-b446-eabb6723f1c1'
const original = { actor: 'alex', event: '$photo' }
const me = '@writer:' + domain
const session = { Authorization: 'Bearer test-only', 'Content-Type': 'application/json' }
const actor = { username: 'writer', kind: 'Person' as const, room_id: '!writers-public-room' }
const api = 'https://example.test/api/activitypub/quotes'
function publish() {
  return PUT(
    new NextRequest(api, {
      method: 'PUT',
      headers: session,
      body: JSON.stringify({ transaction, body: '  My comment  ', original, author: 'alex' }),
    }),
  )
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(whoIs).mockResolvedValue(me)
  vi.mocked(discoverActor).mockResolvedValue({
    actor,
    profile: {
      userId: me,
      roomId: actor.room_id,
      posts: [],
      displayName: 'Writer',
      avatarUrl: null,
    },
  })
  vi.mocked(registerActor).mockResolvedValue({
    ...actor,
    signing_key: null,
    enabled: true,
    enabled_at: '2026-01-01',
  })
})

it('checks the authenticated writer and current quote permission before writing', async () => {
  vi.mocked(whoIs).mockResolvedValueOnce(null)
  expect((await publish()).status).toBe(401)
  vi.mocked(quoteSource).mockResolvedValue(null)
  expect((await publish()).status).toBe(404)
  expect(quoteSource).toHaveBeenCalledWith(original, actorUrl('writer'))
  expect(matrixServerFetch).not.toHaveBeenCalled()
  const preview = await GET(
    new NextRequest(api + '?' + new URLSearchParams({ ...original, writer: me })),
  )
  expect(preview.status).toBe(404)
  expect(preview.headers.get('cache-control')).toBe('no-store')
})

it('publishes a distinct post in the writer’s room and reuses its Matrix transaction on retry', async () => {
  vi.mocked(quoteSource).mockResolvedValue({
    author: 'alex',
    authority: {
      ...actor,
      username: 'alex',
      signing_key: null,
      enabled: true,
      enabled_at: '2026-01-01',
    },
    post: {
      eventId: '$photo',
      body: 'Original text',
      author: '@alex:' + domain,
      ts: 1,
      images: [],
      mentions: [],
    },
    href: '/u/alex',
  })
  vi.mocked(matrixServerFetch).mockResolvedValue(new Response('{}'))
  expect((await publish()).status).toBe(204)
  expect((await publish()).status).toBe(204)
  const [first, retry] = vi.mocked(matrixServerFetch).mock.calls
  expect(first).toEqual(retry)
  expect(first?.[0]).toBe(
    '/_matrix/client/v3/rooms/!writers-public-room/send/au.heard.post/quote-' + transaction,
  )
  expect(first?.[1]?.headers).toEqual(session)
  expect(JSON.parse(String(first?.[1]?.body))).toEqual({
    version: 1,
    body: 'My comment',
    quote: original,
  })
})

vi.mock('@/lib/server/automation', () => ({
  checkPublication: vi.fn(async () => undefined),
  visiblePosts: async (posts: unknown[]) => posts,
}))
