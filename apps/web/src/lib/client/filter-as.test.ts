import { it, expect } from 'vitest'
import type { HeardClient, HeardPost } from '@heard/core'
import { filterAs, saveFilterAs } from './filter-as'
import { excludedAccount, filterAccounts } from './herd-feed'
import { frequency, saveFrequency } from './profile-frequency'

function viewer(events = new Map<string, unknown>()) {
  return {
    userId: '@me:heard.test',
    matrix: {
      getAccountData: (key: string) =>
        events.has(key) ? { getContent: () => events.get(key) } : undefined,
      setAccountData: async (key: string, content: unknown) => {
        events.set(key, content)
      },
    },
  } as unknown as HeardClient
}
it.each(['@news:heard.test', 'https://mastodon.xyz/users/privacyint'])(
  'applies private account filters separately from Highlights for %s',
  async (actor) => {
    const heard = viewer()
    const hide = (id?: string, human = false, auto = true) =>
      excludedAccount(id, human, auto, new Map(), new Set(), id ? filterAs(heard, id) : 'default')
    await saveFrequency(heard, actor, 'highlights')
    expect(hide(actor)).toBe(false)
    await saveFilterAs(heard, actor, 'automated')
    expect(hide(actor)).toBe(true)
    expect(hide(actor, true, false)).toBe(true)
    expect(hide(actor, false, false)).toBe(false)
    expect(filterAs(viewer(), actor)).toBe('default')
    const post = { author: '@other:test' }
    const posts = [
      post,
      { author: actor },
      { ...post, repost: { author: actor } },
      { ...post, remote: { repostedBy: { actor } } },
    ] as HeardPost[]
    expect(filterAccounts(posts, (id) => hide(id))).toEqual([post])
    await saveFilterAs(heard, actor, 'organisation')
    expect(hide(actor)).toBe(false)
    expect(hide(actor, true, false)).toBe(true)
    await saveFilterAs(heard, actor, 'default')
    expect(hide(actor, true, true)).toBe(false)
    expect(frequency(heard, actor)).toBe('highlights')
  },
)
it('restores declared types when cleared and ignores invalid data', async () => {
  const h = viewer()
  const actor = 'https://town.example/users/news'
  const hidden = () =>
    excludedAccount(actor, false, true, new Map(), new Set([actor]), filterAs(h, actor))
  await saveFilterAs(h, actor, 'organisation')
  expect(hidden()).toBe(false)
  await saveFilterAs(h, actor, 'default')
  expect(hidden()).toBe(true)
  await expect(saveFilterAs(h, h.userId, 'automated')).rejects.toThrow()
  h.matrix.getAccountData = () => ({ getContent: () => ({ kind: 'person' }) }) as never
  expect(filterAs(h, actor)).toBe('default')
})

it.each([
  '@news:heard.test',
  'https://mastodon.xyz/users/privacyint',
  'https://example.test/users/café%20news',
])(
  'uses a gateway-safe key for %s and keeps legacy overrides cleared after sync',
  async (actor) => {
    const legacy = `au.heard.filter_as.${encodeURIComponent(actor)}`
    const events = new Map<string, unknown>([[legacy, { kind: 'automated' }]])
    const h = viewer(events)
    expect(filterAs(h, actor)).toBe('automated')
    await saveFilterAs(h, actor, 'organisation')
    const keys = [...events.keys()].filter((name) => name !== legacy)
    expect(keys).toEqual([`au.heard.filter_as.v2.${Buffer.from(actor).toString('hex')}`])
    expect(filterAs(h, actor)).toBe('organisation')
    await saveFilterAs(h, actor, 'default')
    expect(events.get(legacy)).toEqual({ kind: 'automated' })
    expect(filterAs(viewer(new Map(events)), actor)).toBe('default')
  },
)
