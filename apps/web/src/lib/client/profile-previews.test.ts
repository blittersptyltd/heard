import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isProfilePublic, downloadAttachment, type HeardClient, type HeardPost } from '@heard/core'
import {
  profilePreviewPlan,
  imageCache,
  loadImage,
  loadProfileHistoryFirst,
  warmProfilePreviews,
} from './profile-previews'

vi.mock('@heard/core', () => ({
  downloadAttachment: vi.fn(),
  getPublicProfileRoom: () => ({ roomId: 'public' }),
  isProfilePublic: vi.fn(() => true),
}))
const client = () =>
  ({
    userId: '@me:test',
    profileRoomId: 'mine',
    matrix: {
      getRoom: (id: string) => ({ getMyMembership: () => (id === 'left' ? 'leave' : 'join') }),
    },
  }) as unknown as HeardClient
function photo(id: string, size = 500) {
  return { url: 'mxc://example/' + id, info: { mimetype: 'image/jpeg', size } }
}
function post(id: string): HeardPost {
  return {
    author: '@me:test',
    eventId: id,
    roomId: 'mine',
    ts: 1,
    wasEncrypted: false,
    body: 'Photo',
    images: [photo(id)],
    mentions: [],
  }
}
describe('own profile startup', () => {
  const download = vi.mocked(downloadAttachment)
  beforeEach(() => {
    download.mockReset().mockResolvedValue(new Blob(['test']))
    vi.stubGlobal(
      'Image',
      class {
        async decode() {}
      },
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it('starts both owner rooms immediately, then loads other rooms in order', async () => {
    let release!: () => void
    const held = new Promise<void>((done) => {
      release = done
    })
    const load = vi.fn(async (id: string) => {
      if (id === 'mine') await held
    })
    const work = loadProfileHistoryFirst(client(), ['other', 'mine', 'another', 'public'], load)
    expect(load.mock.calls.flat()).toEqual(['mine', 'public'])
    release()
    await work
    expect(load.mock.calls.flat()).toEqual(['mine', 'public', 'other', 'another'])
  })
  it('never adds the public room to a restricted feed or hides errors', async () => {
    const load = vi.fn(async () => {
      throw Error('offline')
    })
    await expect(loadProfileHistoryFirst(client(), ['mine'], load)).rejects.toThrow('offline')
    expect(load).toHaveBeenCalledExactlyOnceWith('mine')
  })
  it('prepares only the first four own cards and shares their in-flight downloads', async () => {
    const heard = client()
    const preview = photo('thumbnail')
    const first = {
      ...post('1'),
      images: [{ ...photo('full'), thumbnail: preview }, photo('second')],
    }
    const posts = [
      { ...post('other'), author: '@someone:test' },
      first,
      ...['2', '3', '4', '5'].map(post),
    ]
    const tried = profilePreviewPlan()
    warmProfilePreviews(heard, posts, tried)
    warmProfilePreviews(heard, [post('extra')], tried)
    const url = await loadImage(heard, preview)
    expect(download.mock.calls.map(([, asset]) => asset.url)).toEqual([
      preview.url,
      photo('2').url,
      photo('3').url,
      photo('4').url,
    ])
    expect(await loadImage(heard, preview)).toBe(url)
    expect(await loadImage(client(), preview)).not.toBe(url)
    expect(download).toHaveBeenCalledTimes(5)
  })
  it('warms a missing third card after sync, even with all four restored requests in flight', async () => {
    const heard = client()
    const plan = profilePreviewPlan()
    const posts = [1, 2, 3, 4, 5].map((n) => ({ ...post(String(n)), ts: 10 - n }))
    posts[2]!.images[0]!.info.size = 437060
    warmProfilePreviews(
      heard,
      posts.filter((p) => p.eventId !== '3'),
      plan,
    )
    warmProfilePreviews(heard, posts, plan)
    warmProfilePreviews(heard, posts, plan)
    await loadImage(heard, posts[2]!.images[0]!)
    expect(download.mock.calls.map(([, asset]) => asset.url)).toEqual(
      ['1', '2', '4', '5', '3'].map((id) => photo(id).url),
    )
  })
  it('bounds replacement traffic by both request count and total bytes', () => {
    const heard = client()
    for (const [size, count] of [
      [512 * 1024, 4],
      [400000, 5],
      [100, 8],
    ] as const) {
      const plan = profilePreviewPlan()
      download.mockClear()
      for (let i = 0; i < 20; i++) {
        const id = String(size) + '-' + i
        warmProfilePreviews(heard, [{ ...post(id), ts: i, images: [photo(id, size)] }], plan)
      }
      expect(download).toHaveBeenCalledTimes(count)
      expect(plan.remaining).toBe(2 * 1024 * 1024 - count * size)
    }
  })
  it('does not spend the budget twice for previews already loading on Home', async () => {
    const heard = client()
    const plan = profilePreviewPlan()
    const first = post('shown')
    const work = loadImage(heard, first.images[0]!)
    warmProfilePreviews(heard, [first], plan)
    await work
    expect(plan.tried.size).toBe(0)
    expect(download).toHaveBeenCalledTimes(1)
  })
  it('skips hidden posts, rooms the member left, large files and animations', () => {
    const heard = client()
    warmProfilePreviews(
      heard,
      [
        { ...post('1'), sensitive: true },
        { ...post('2'), contentWarning: 'spoiler' },
        { ...post('3'), roomId: 'left' },
        { ...post('4'), images: [photo('large', 1_000_000)] },
      ],
      profilePreviewPlan(),
    )
    warmProfilePreviews(
      heard,
      [
        {
          ...post('gif'),
          images: [{ ...photo('gif'), info: { size: 30, mimetype: 'image/gif' } }],
        },
      ],
      profilePreviewPlan(),
    )
    expect(download).not.toHaveBeenCalled()
  })
  it('uses persistent storage only for the owner’s plain photos in a currently public room', async () => {
    const open = vi.fn(async () => {
      throw Error('storage disabled')
    })
    vi.stubGlobal('caches', { open })
    const publicPost = { ...post('public'), roomId: 'public' }
    const warm = async (item: HeardPost) => {
      const heard = client()
      warmProfilePreviews(heard, [item], profilePreviewPlan())
      await Promise.all(imageCache(heard).pending.values())
    }
    await warm(post('connections'))
    await warm({ ...publicPost, wasEncrypted: true })
    await warm({
      ...publicPost,
      images: [
        {
          ...photo('x'),
          file: { url: 'mxc://example/encrypted' } as NonNullable<
            HeardPost['images'][number]['file']
          >,
        },
      ],
    })
    vi.mocked(isProfilePublic).mockReturnValueOnce(false)
    await warm(publicPost)
    expect(open).not.toHaveBeenCalled()
    await warm(publicPost)
    expect(open).toHaveBeenCalledOnce()
    expect(download).toHaveBeenCalledTimes(5)
  })
  it('counts public profile preview cache hits for different arrival orders', async () => {
    const download = vi.mocked(downloadAttachment)
    const cache = new Map<string, Response>()
    const media = {
      match: async (k: string) => cache.get(k)?.clone(),
      put: async (k: string, v: Response) => cache.set(k, v),
      keys: async () => [...cache.keys()],
    }
    vi.stubGlobal('caches', { open: async () => media })
    vi.stubGlobal(
      'Image',
      class {
        async decode() {}
      },
    )
    download.mockImplementation(async () => new Blob(['fixture'], { type: 'image/jpeg' }))
    const posts = ['one', 'two', 'three', 'four'].map((k) => ({ ...post(k), roomId: 'public' }))
    for (const [scenario, expected] of [
      ['cold home first', 4],
      ['warm home first', 0],
      ['warm profile first', 0],
    ] as const) {
      const heard = client()
      download.mockClear()
      const cards = () => Promise.all(posts.map((p) => loadImage(heard, p.images[0]!, p)))
      const early = scenario === 'warm profile first' ? cards() : null
      warmProfilePreviews(heard, posts, profilePreviewPlan())
      await Promise.all(imageCache(heard).pending.values())
      await (early ?? cards())

      expect(download).toHaveBeenCalledTimes(expected)
      expect(cache.size).toBe(4)
    }
  })

  it('does not look in persistent storage for ineligible card loads', async () => {
    const open = vi.fn()
    vi.stubGlobal('caches', { open })
    const p = { ...post('own'), roomId: 'public' }
    for (const item of [
      post('private'),
      { ...p, author: '@other:test' },
      { ...p, sensitive: true },
      { ...p, contentWarning: 'warning' },
      { ...p, wasEncrypted: true },
      { ...p, images: [photo('large', 600000)] },
    ]) {
      await loadImage(client(), item.images[0]!, item)
    }
    const big = { ...photo('full'), thumbnail: photo('preview') }
    await loadImage(client(), big, { ...p, images: [big] })
    expect(open).not.toHaveBeenCalled()
  })
  it('lets the real card retry a failed preview', async () => {
    const heard = client()
    download.mockRejectedValueOnce(Error('offline'))
    warmProfilePreviews(heard, [post('a')], profilePreviewPlan())
    await Promise.allSettled(imageCache(heard).pending.values())
    expect(imageCache(heard).decoded.size).toBe(0)
    await loadImage(heard, photo('a'))
    expect(download).toHaveBeenCalledTimes(2)
  })
})
