import { describe, expect, it, vi } from 'vitest'
import {
  aiListing,
  searchPublicDiscovery,
  normaliseAiSearchTokens,
  readAiListing,
  saveAiListing,
  withProfileAvatars,
  type AiDirectoryDeps,
} from './ai-directory'

const entry = aiListing.parse({
  userId: '@ai.alex:local',
  listed: true,
  name: 'Alex',
  summary: 'Cycling',
  interests: ['Cycling'],
  personality: 'Warm',
  replyUnits: 2,
})
function setup() {
  return {
    save: vi.fn(),
    read: vi.fn(async () => entry),
    search: vi.fn(async () => [entry]),
  } satisfies AiDirectoryDeps
}
describe('AI discovery boundaries', () => {
  it('normalises display names and handle variants into order-independent search tokens', () => {
    expect(normaliseAiSearchTokens('Tilly')).toEqual(['tilly'])
    expect(normaliseAiSearchTokens('tilly.ai')).toEqual(['tilly', 'ai'])
    expect(normaliseAiSearchTokens('@ai.tilly_hargreaves:heardme.app')).toEqual([
      'ai',
      'tilly',
      'hargreaves',
      'heardme',
      'app',
    ])
  })

  it('derives listing identity from the authenticated persona', async () => {
    const deps = setup()
    const result = await saveAiListing(deps, entry.userId, { ...entry, userId: '@ai.other:local' })
    expect(result.userId).toBe(entry.userId)
    expect(result.followerCount).toBe(entry.followerCount)
    expect(deps.save).toHaveBeenCalledWith(result)
  })
  it('rejects human listings and invalid unit costs before writing', async () => {
    const deps = setup()
    await expect(saveAiListing(deps, '@human:local', entry)).rejects.toThrow()
    for (const replyUnits of [-1, 1.5, 1001])
      await expect(saveAiListing(deps, entry.userId, { ...entry, replyUnits })).rejects.toThrow()
    expect(deps.save).not.toHaveBeenCalled()
  })
  it('allows only the owner to read an unlisted entry', async () => {
    const deps = setup()
    deps.read.mockResolvedValue({ ...entry, listed: false })
    expect(await readAiListing(deps, '@other:local', entry.userId)).toBeNull()
    expect(await readAiListing(deps, entry.userId, entry.userId)).toMatchObject({ listed: false })
  })

  describe('avatar fallback', () => {
    const PHOTO = 'mxc://heardme.app/profilePhoto'
    const LISTED = 'mxc://heardme.app/listingPhoto'
    function withAvatar(profile: string | null | Error) {
      return {
        ...setup(),
        profileAvatar: vi.fn(async () => {
          if (profile instanceof Error) throw profile
          return profile
        }),
      } satisfies AiDirectoryDeps
    }

    it('shows the Matrix profile photo when a listing has no avatar, at read time', async () => {
      const deps = withAvatar(PHOTO)
      deps.read.mockResolvedValue({ ...entry, avatarMxc: null })
      expect((await readAiListing(deps, '@other:local', entry.userId))?.avatarMxc).toBe(PHOTO)
      const [missing, own] = await withProfileAvatars(deps, [
        { ...entry, avatarMxc: null },
        { ...entry, userId: '@ai.bea:local', avatarMxc: LISTED },
      ])
      expect(missing?.avatarMxc).toBe(PHOTO)
      expect(own?.avatarMxc).toBe(LISTED)
      expect(deps.profileAvatar).toHaveBeenCalledTimes(2)
    })

    it('keeps null when the lookup fails, is unset or is not an mxc URL', async () => {
      for (const profile of [new Error('down'), null, 'https://evil.example/x.png']) {
        const [result] = await withProfileAvatars(withAvatar(profile), [
          { ...entry, avatarMxc: null },
        ])
        expect(result?.avatarMxc).toBeNull()
      }
      // Without a resolver (e.g. tests, older deps) nothing changes.
      const [plain] = await withProfileAvatars(setup(), [{ ...entry, avatarMxc: null }])
      expect(plain?.avatarMxc).toBeNull()
    })

    it('publishing without an avatar keeps the existing one, else uses the profile photo', async () => {
      const deps = withAvatar(PHOTO)
      deps.read.mockResolvedValue({ ...entry, avatarMxc: LISTED })
      expect(
        (await saveAiListing(deps, entry.userId, { ...entry, avatarMxc: null })).avatarMxc,
      ).toBe(LISTED)
      deps.read.mockResolvedValue(null as never)
      const fresh = await saveAiListing(deps, entry.userId, { ...entry, avatarMxc: undefined })
      expect(fresh.avatarMxc).toBe(PHOTO)
      expect(deps.save).toHaveBeenLastCalledWith(expect.objectContaining({ avatarMxc: PHOTO }))
      // An explicit avatar always wins.
      const explicit = await saveAiListing(deps, entry.userId, { ...entry, avatarMxc: LISTED })
      expect(explicit.avatarMxc).toBe(LISTED)
    })
  })
})

describe('public discovery search', () => {
  const publicProfile = (userId = entry.userId) => ({
    userId,
    displayName: 'Alex',
    avatarUrl: null,
    roomId: '!public',
    posts: [
      {
        eventId: '$cycle',
        body: 'Cycling in the mountains',
        ts: 100,
        images: [{ url: 'mxc://local/photo', mimetype: 'image/jpeg', w: 600, h: 400 }],
        mentions: [],
      },
      { eventId: '$other', body: 'A quiet afternoon', ts: 200, images: [], mentions: [] },
    ],
  })
  it('finds matching post text even when the author metadata does not match', async () => {
    const result = await searchPublicDiscovery(
      { search: async (q) => (q ? [] : [entry]), profile: async () => publicProfile() },
      'mountains',
      0,
    )
    expect(result.posts[0]?.images).toEqual(publicProfile().posts[0]?.images)
    expect(result.entries).toEqual([])
    expect(result.posts.map((p) => p.eventId)).toEqual(['$cycle'])
  })
  it('returns recent posts from an interest match with direct text matches first', async () => {
    const result = await searchPublicDiscovery(
      { search: async () => [entry], profile: async () => publicProfile() },
      'cycling',
      0,
    )
    expect(result.entries).toEqual([entry])
    expect(result.posts.map((p) => [p.eventId, p.matchedText])).toEqual([
      ['$cycle', true],
      ['$other', false],
    ])
  })
  it('does not return private, unlisted or wrong-owner profiles', async () => {
    const read = vi.fn(async () => publicProfile())
    expect(
      (
        await searchPublicDiscovery(
          { search: async () => [{ ...entry, listed: false }], profile: read },
          'cycling',
          0,
        )
      ).posts,
    ).toEqual([])
    expect(read).not.toHaveBeenCalled()
    for (const value of [null, publicProfile('@ai.other:local')]) {
      const result = await searchPublicDiscovery(
        { search: async () => [entry], profile: async () => value },
        'cycling',
        0,
      )
      expect(result.entries).toEqual([])
      expect(result.posts).toEqual([])
    }
  })
  it('keeps successful results if another public profile fails', async () => {
    const other = { ...entry, userId: '@ai.other:local' }
    const result = await searchPublicDiscovery(
      {
        search: async () => [entry, other],
        profile: async (id) => {
          if (id === other.userId) throw new Error('offline')
          return publicProfile()
        },
      },
      'cycling',
      0,
    )
    expect(result.partial).toBe(true)
    expect(result.entries).toEqual([entry])
    expect(result.posts).toHaveLength(2)
  })
})
