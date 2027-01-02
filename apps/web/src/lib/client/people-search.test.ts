import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import { peopleQuery } from '../fediverse-handle'
import { localSearch, mergePeople, phoneQuery, resolvePeopleQuery } from './people-search'

const self = '@me:home.example'
const peers = ['west.example', 'other.example']
const signal = new AbortController().signal
function client() {
  const getProfileInfo = vi.fn(async () => ({ displayname: 'River Green' }))
  const matrix = {
    getUserId: () => self,
    getAccessToken: () => 'test-only',
    getRooms: () => [],
    getIgnoredUsers: () => ['@hidden:home.example'],
    getProfileInfo,
    searchUserDirectory: vi.fn(async () => ({ results: [] as { user_id: string }[] })),
  }
  return { heard: { userId: self, matrix } as unknown as HeardClient, matrix }
}
afterEach(() => vi.unstubAllGlobals())

describe('Find people addressing', () => {
  it.each([
    'river',
    '@river',
    'river.home.example',
    '@river@home.example',
    '@river:home.example',
    'river.home',
  ])('keeps %s local', (input) => {
    expect(peopleQuery(input, self, peers)).toEqual({ term: 'river', remote: false })
  })
  it.each([
    'river.west',
    'river.west.example',
    '@river@West.Example',
    'river@west.example',
    '@river:west.example',
  ])('targets only west for %s', (input) => {
    expect(peopleQuery(input, self, peers)).toEqual({ term: 'river@west.example', remote: true })
  })
  it('keeps names, AI usernames, unsupported shortcuts and ambiguous short names local', () => {
    expect(peopleQuery('  River    Green  ', self)).toEqual({ term: 'River Green', remote: false })
    for (const term of [
      'ai.river',
      'tilly.ai',
      'river.west',
      'agent.alex.helper',
      'user.127.0.0.1',
    ]) {
      expect(peopleQuery(term, self, ['west.example', 'west.test'])).toEqual({
        term,
        remote: false,
      })
    }
    expect(peopleQuery('ai.river.west.example', self)).toEqual({
      term: 'ai.river@west.example',
      remote: true,
    })
  })
  it('resolves only an explicit shortcut from configured peers, never sending search text', async () => {
    const fetch = vi.fn(async () => Response.json({ peers }))
    vi.stubGlobal('fetch', fetch)
    const { heard } = client()
    for (const input of ['River Green', 'river', '@river', 'ai.river', 'river.west.example'])
      await resolvePeopleQuery(heard, input, signal)
    expect(fetch).not.toHaveBeenCalled()
    expect(await resolvePeopleQuery(heard, 'river.west', signal)).toEqual({
      term: 'river@west.example',
      remote: true,
    })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      '/api/heard/people?servers=1',
      expect.objectContaining({ signal }),
    )
  })
  it('distinguishes phone numbers from names and explicit numeric handles', () => {
    for (const number of ['+61 400 000 000', '(0400) 000-000', '0400000000'])
      expect(phoneQuery(number)).toBe(true)
    for (const name of ['river23', 'R2D2', '@123456789']) expect(phoneQuery(name)).toBe(false)
  })
})
describe('local results', () => {
  it('finds an exact username without rooms, keeps it first and avoids duplicates', async () => {
    const { heard, matrix } = client()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const search = localSearch(heard, 'River', signal)
    const exact = await search.exact
    expect(matrix.getProfileInfo).toHaveBeenCalledWith('@river:home.example')
    expect(await search.directory).toEqual([])
    expect(await search.fallback).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(
      mergePeople(
        'River',
        [{ user_id: '@rivers:home.example' }, { user_id: '@river:home.example' }],
        exact,
      ),
    ).toEqual([
      { user_id: '@river:home.example', display_name: 'River Green' },
      { user_id: '@rivers:home.example' },
    ])
  })
  it('falls back to matching local public names when Matrix has no match', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ people: [{ username: 'river', name: 'River Green' }], partial: false }),
    )
    vi.stubGlobal('fetch', fetch)
    const { heard, matrix } = client()
    const search = localSearch(heard, 'River Green', signal)
    expect(await search.fallback).toEqual([
      { user_id: '@river:home.example', display_name: 'River Green' },
    ])
    expect(matrix.getProfileInfo).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      '/api/heard/people?q=River+Green',
      expect.objectContaining({ signal }),
    )
  })
  it('does not leak ignored people, private agents, foreign identities or the viewer', async () => {
    const { heard, matrix } = client()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    )
    const search = localSearch(heard, 'hidden', signal)
    for (const id of [
      self,
      '@hidden:home.example',
      '@amy:west.example',
      '@agent.me.writer:home.example',
      '@ai.person:home.example',
    ])
      expect(search.visible(id)).toBe(false)
    expect(await search.exact).toEqual([])
    expect(matrix.getProfileInfo).not.toHaveBeenCalled()
    expect(await search.fallback).toEqual([])
    search.publicAi.add('@ai.person:home.example')
    expect(search.visible('@ai.person:home.example')).toBe(true)
  })
})
