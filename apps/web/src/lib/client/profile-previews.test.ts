import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadAttachment, type HeardClient, type HeardPost } from '@heard/core'
import {
  imageCache,
  loadImage,
  loadProfileHistoryFirst,
  warmProfilePreviews,
} from './profile-previews'

vi.mock('@heard/core', () => ({
  downloadAttachment: vi.fn(),
  getPublicProfileRoom: () => ({ roomId: 'public' }),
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
    const tried = new Set<string>()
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
      new Set(),
    )
    warmProfilePreviews(
      heard,
      [
        {
          ...post('gif'),
          images: [{ ...photo('gif'), info: { size: 30, mimetype: 'image/gif' } }],
        },
      ],
      new Set(),
    )
    expect(download).not.toHaveBeenCalled()
  })
  it('lets the real card retry a failed preview', async () => {
    const heard = client()
    download.mockRejectedValueOnce(Error('offline'))
    warmProfilePreviews(heard, [post('a')], new Set())
    await Promise.allSettled(imageCache(heard).pending.values())
    expect(imageCache(heard).decoded.size).toBe(0)
    await loadImage(heard, photo('a'))
    expect(download).toHaveBeenCalledTimes(2)
  })
})
