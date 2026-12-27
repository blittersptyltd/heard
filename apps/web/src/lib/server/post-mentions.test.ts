import { describe, expect, it, vi } from 'vitest'
import {
  listPublicPostMentions,
  syncPublicPostMentions,
  type PublicMentionDeps,
} from './post-mentions'

const post = {
  eventId: '$post',
  body: 'Hello @bob',
  ts: 123,
  images: [],
  mentions: ['@bob:local'],
}
const profile = {
  userId: '@alice:local',
  displayName: 'Alice',
  avatarUrl: null,
  roomId: '!public:local',
  posts: [post],
}
function deps(): PublicMentionDeps {
  return {
    loadProfile: vi.fn(async () => profile),
    replace: vi.fn(async () => undefined),
    rows: vi.fn(async () => [
      {
        taggedUserId: '@bob:local',
        authorUserId: '@alice:local',
        roomId: '!public:local',
        eventId: '$post',
        postTs: 123,
      },
    ]),
  }
}

describe('public post mentions', () => {
  it('indexes only mentions verified on the public Matrix post', async () => {
    const service = deps()
    await expect(
      syncPublicPostMentions(service, '@alice:local', {
        roomId: '!public:local',
        eventId: '$post',
      }),
    ).resolves.toBe(1)
    expect(service.replace).toHaveBeenCalledWith(
      [expect.objectContaining({ taggedUserId: '@bob:local', postTs: 123 })],
      '@alice:local',
      '!public:local',
      '$post',
    )
  })

  it('omits stale rows when the post no longer tags the profile', async () => {
    const service = deps()
    service.loadProfile = vi.fn(async () => ({ ...profile, posts: [{ ...post, mentions: [] }] }))
    await expect(listPublicPostMentions(service, '@bob:local')).resolves.toEqual([])
  })
})

it('reads only the requested post and never falls back to history after a denial', async () => {
  const service = deps()
  const input = { roomId: profile.roomId, eventId: post.eventId }
  service.loadPost = vi.fn(async () => post)
  expect(await syncPublicPostMentions(service, profile.userId, input)).toBe(1)
  expect(service.loadPost).toHaveBeenCalledWith(profile.userId, profile.roomId, post.eventId)
  service.loadPost = async () => null
  await expect(syncPublicPostMentions(service, profile.userId, input)).rejects.toThrow()
  expect(service.loadProfile).not.toHaveBeenCalled()
  expect(service.replace).toHaveBeenCalledOnce()
})
