import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PUT } from '@/app/api/v1/posts/[transactionId]/route'
import { whoIs } from './matrix-auth'
import { discoverActor, publicGroup } from './activitypub/actors'
import { matrixServerFetch } from './matrix-fetch'
import { checkOwnerHerd } from './owner-herds'

vi.mock('./matrix-auth', () => ({ whoIs: vi.fn() }))
vi.mock('./matrix-fetch', () => ({ matrixServerFetch: vi.fn() }))
vi.mock('./activitypub/actors', () => ({ discoverActor: vi.fn(), publicGroup: vi.fn() }))
vi.mock('./owner-herds', () => ({ checkOwnerHerd: vi.fn() }))
vi.mock('./owner-access-deps', () => ({ ownerAccessDeps: () => ({}) }))

const id = 'daf0bcbb-2858-4f55-9550-a350112bda44'
const draft = { audience: 'everyone', body: 'A photo', contentWarning: 'Swimwear', sensitive: true }
function send(body: unknown, txn = id) {
  return PUT(
    new NextRequest('https://heardme.app/api/v1/posts/' + txn, {
      method: 'PUT',
      headers: { authorization: 'Bearer test-device', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ transactionId: txn }) },
  )
}
describe('publishing through a trusted device', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(whoIs).mockResolvedValue('@alice:heardme.app')
    vi.mocked(discoverActor).mockResolvedValue({
      actor: { username: 'alice', kind: 'Person', room_id: '!public:heardme.app' },
      profile: {
        userId: '@alice:heardme.app',
        roomId: '!public:heardme.app',
        displayName: 'Alice',
        avatarUrl: null,
        posts: [],
      },
    })
    vi.mocked(matrixServerFetch).mockImplementation(async () =>
      Response.json({ event_id: '$posted' }),
    )
  })
  it('preserves warning, sensitivity and device-scoped transaction on retries', async () => {
    const image = { url: 'mxc://heardme.app/photo', info: { mimetype: 'image/jpeg', size: 500 } }
    for (let i = 0; i < 2; i++) {
      const response = await send({ ...draft, images: [image] })
      expect(await response.json()).toEqual({
        eventId: '$posted',
        roomId: '!public:heardme.app',
        author: '@alice:heardme.app',
      })
    }
    for (const [path, init] of vi.mocked(matrixServerFetch).mock.calls) {
      expect(path).toBe(
        '/_matrix/client/v3/rooms/!public%3Aheardme.app/send/au.heard.post/heard-v1-' + id,
      )
      expect(JSON.parse(String(init?.body))).toEqual({
        version: 1,
        body: 'A photo',
        contentWarning: 'Swimwear',
        sensitive: true,
        images: [image],
      })
    }
  })
  it.each([
    { body: 'no audience' },
    { ...draft, audience: 'connections' },
    { ...draft, author: '@other:heardme.app' },
    { ...draft, body: ' ', images: [] },
  ])('rejects ambiguous or unsupported writes', async (post) => {
    expect((await send(post)).status).toBe(400)
    expect(matrixServerFetch).not.toHaveBeenCalled()
  })
  it('requires the user session and keeps agent writes on the publisher path', async () => {
    vi.mocked(whoIs).mockResolvedValueOnce(null).mockResolvedValueOnce('@ai.summer:heardme.app')
    expect((await send(draft)).status).toBe(401)
    expect((await send(draft)).status).toBe(403)
    expect(matrixServerFetch).not.toHaveBeenCalled()
  })
  it('refuses a hidden profile or an unlisted Community', async () => {
    vi.mocked(discoverActor).mockResolvedValue(null)
    vi.mocked(publicGroup).mockResolvedValue(null)
    expect((await send(draft)).status).toBe(403)
    expect((await send({ ...draft, herdId: '!private:heardme.app' })).status).toBe(404)
    expect(matrixServerFetch).not.toHaveBeenCalled()
  })
  it.each(['!herd:heardme.app', '!' + 'A'.repeat(43)])(
    'rechecks community permissions before publishing to %s',
    async (roomId) => {
      vi.mocked(publicGroup).mockResolvedValue({
        room_id: roomId,
        name: 'Community',
        description: '',
        image_mxc: null,
      })
      vi.mocked(checkOwnerHerd)
        .mockResolvedValueOnce({ roomId, name: 'Community', reason: 'rules_not_accepted' })
        .mockResolvedValueOnce({ roomId, name: 'Community', reason: null })
      expect((await send({ ...draft, herdId: roomId })).status).toBe(403)
      expect((await send({ ...draft, herdId: roomId })).status).toBe(200)
      expect(matrixServerFetch).toHaveBeenCalledTimes(1)
    },
  )
})

vi.mock('@/lib/server/automation', () => ({
  checkPublication: vi.fn(async () => undefined),
  visiblePosts: async (posts: unknown[]) => posts,
}))
