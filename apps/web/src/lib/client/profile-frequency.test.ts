import { expect, it } from 'vitest'
import { repostsEnabled, setRepostsEnabled, type HeardClient, type HeardPost } from '@heard/core'
import { frequency, latestPosts, saveFrequency } from './profile-frequency'
import { humanOnlyPosts, mediaOnlyPosts } from './herd-feed'

const local = '@river:heardme.app'
function device(data = new Map<string, unknown>()) {
  return {
    userId: '@me:heardme.app',
    matrix: {
      getRoom: () => null,
      getAccountData: (name: string) => ({ getContent: () => data.get(name) }),
      setAccountData: async (name: string, value: unknown) => {
        data.set(name, value)
      },
    },
  } as unknown as HeardClient
}
function item(id: string, author = local, day = 5, hour = 12): HeardPost {
  return {
    author,
    eventId: id,
    roomId: '!' + id,
    ts: new Date(2026, 3, day, hour).getTime(),
    body: id,
    mentions: [],
    images: [],
    wasEncrypted: false,
  }
}
const newest = item('newest')
const older = item('older', local, 5, 0)
const previous = item('previous', local, 4, 23)
const other = item('other', '@avery:heardme.app')
const posts = [newest, other, older, previous]

it('keeps chronological order and limits across public and connected rooms on each device', async () => {
  const data = new Map<string, unknown>()
  const reader = device(data)
  const second = device(data)
  expect(latestPosts(posts, reader)).toEqual(posts)
  await saveFrequency(reader, local, 'daily')
  expect(latestPosts(posts, second)).toEqual([newest, other, previous])
  await saveFrequency(second, local, 'latest')
  expect(latestPosts(posts, reader)).toEqual([newest, other])
  await saveFrequency(reader, local, 'hidden')
  expect(latestPosts(posts, second)).toEqual([other])
  await saveFrequency(reader, local, 'all')
  expect(latestPosts(posts, second)).toEqual(posts)
  expect(latestPosts(posts, device())).toEqual(posts)
})

it('uses the remote follow that delivered a post and preserves independent repost controls', async () => {
  const reader = device()
  const author = 'https://social.example/users/river'
  const remote = { author, href: author + '/1', subscription: 'one', photos: [] }
  const direct = { ...newest, author, remote }
  const via = {
    ...older,
    author,
    remote: {
      ...remote,
      subscription: 'two',
      repostedBy: { actor: 'https://town.example/users/sam', handle: 'sam@town.example' },
    },
  }
  const feed = [direct, via, previous]
  await setRepostsEnabled(reader.matrix, 'one', false)
  await saveFrequency(reader, 'one', 'hidden')
  expect(latestPosts(feed, reader)).toEqual([via, previous])
  expect(repostsEnabled(reader.matrix, 'one')).toBe(false)
  expect(repostsEnabled(reader.matrix, 'two')).toBe(true)
  await saveFrequency(reader, 'two', 'hidden')
  expect(latestPosts(feed, reader)).toEqual([previous])
  await setRepostsEnabled(reader.matrix, 'one', true)
  expect(frequency(reader, 'one')).toBe('hidden')
})

it('takes the newest qualifying post even when a newer post was filtered out', async () => {
  const reader = device()
  const media = { ...older, images: [{ url: 'mxc://example/image' }] } as HeardPost
  const repost = { ...newest, repost: { author: '@ai.agent:heardme.app', href: '/u/ai.agent' } }
  await saveFrequency(reader, local, 'latest')
  expect(latestPosts(mediaOnlyPosts([newest, media]), reader)).toEqual([media])
  expect(latestPosts(humanOnlyPosts([repost, older]), reader)).toEqual([older])
})

it('keeps own posts and defaults to all for unrecognised preferences', async () => {
  const data = new Map<string, unknown>()
  const reader = device(data)
  await saveFrequency(reader, local, 'hidden')
  for (const key of data.keys()) data.set(key, { mode: 'unknown' })
  await saveFrequency(reader, reader.userId, 'hidden')
  const mine = item('mine', reader.userId)
  expect(latestPosts([mine, ...posts], reader)).toEqual([mine, ...posts])
})

it('keeps a local highlight in place using unique hearts and unredacted comments', async () => {
  const reader = device()
  const like = { getSender: () => '@lee:example.org', isRedacted: () => false }
  const room = {
    relations: {
      getChildEventsForEvent: (id: string) => ({
        getSortedAnnotationsByKey: () => (id === 'older' ? [['❤️', [like, like]]] : []),
        getRelations: () => (id === 'previous' ? [like, like] : [{ isRedacted: () => true }]),
      }),
    },
  }
  reader.matrix.getRoom = () =>
    room as unknown as NonNullable<ReturnType<typeof reader.matrix.getRoom>>
  await saveFrequency(reader, local, 'highlights')
  expect(latestPosts(posts, reader, newest.ts)).toEqual([newest, other, previous])
})

it('breaks ties by recency, skips zero scores and ages out the extra post after 24 hours', async () => {
  const reader = device()
  await saveFrequency(reader, local, 'highlights')
  const liked = { ...older, publicCounts: { likes: 1, comments: 0 } }
  const tied = { ...previous, publicCounts: { likes: 0, comments: 1 } }
  expect(latestPosts(posts, reader, newest.ts)).toEqual([newest, other])
  expect(latestPosts([newest, liked, tied], reader, newest.ts)).toEqual([newest, liked])
  const top = { ...newest, publicCounts: { likes: 0, comments: 1 } }
  expect(latestPosts([top, liked, tied], reader, newest.ts)).toEqual([top])
  const expiry = liked.ts + 86400000
  expect(latestPosts([newest, liked], reader, expiry - 1)).toEqual([newest, liked])
  expect(latestPosts([newest, liked], reader, expiry)).toEqual([newest])
  expect(latestPosts([newest, liked], reader, expiry + 86400000)).toEqual([newest])
})

it('compares Fediverse posts per subscription without double counting Heard replies or likes', async () => {
  const reader = device()
  const author = 'https://social.example/users/river'
  const remote = { author, href: author, subscription: 'one', photos: [] }
  const direct = { ...newest, author, remote: { ...remote, totals: { likes: 6 } } }
  const engagement = { likes: 1, comments: 2, reposts: 0, liked: true, reposted: false }
  const via = {
    ...older,
    author,
    remote: {
      ...remote,
      engagement,
      replyCount: 4,
      totals: { likes: 2 },
      repostedBy: { actor: 'https://town.example/users/sam', handle: 'sam@town.example' },
    },
  }
  const separate = {
    ...previous,
    author,
    remote: { ...remote, subscription: 'two', totals: { likes: 99 } },
  }
  await saveFrequency(reader, 'one', 'highlights')
  await saveFrequency(reader, 'two', 'highlights')
  expect(latestPosts([direct, via, separate], reader, newest.ts)).toEqual([direct, separate])
  const verified = { ...via, remote: { ...via.remote, totals: { likes: 2, visible: 3 } } }
  expect(latestPosts([direct, verified, separate], reader, newest.ts)).toEqual([
    direct,
    verified,
    separate,
  ])
})
