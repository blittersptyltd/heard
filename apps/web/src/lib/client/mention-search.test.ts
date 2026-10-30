import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  MENTION_CACHE_TTL_MS,
  MENTION_DEBOUNCE_MS,
  MentionCache,
  localMentionCandidates,
  matchesMention,
  mergeMentionOptions,
  searchMentions,
  type MentionOption,
  type MentionSearchUpdate,
} from '@/lib/client/mention-search'
import { MentionSearchStatus } from '@/components/mention-text'

afterEach(() => vi.useRealTimers())

const gav: MentionOption = {
  userId: '@ai.gav_doyle:heardme.app',
  name: 'Gav Doyle',
  avatarUrl: null,
}
const salem: MentionOption = {
  userId: '@ai.salem_silva:heardme.app',
  name: 'Salem Silva',
  avatarUrl: null,
}
const ME = '@braddown:heardme.app'

// `name` is Matrix's room-disambiguated name; `rawDisplayName` is what the person chose.
function member(userId: string, name: string, disambiguated = name) {
  return { userId, name: disambiguated, rawDisplayName: name, getMxcAvatarUrl: () => undefined }
}

describe('local candidates', () => {
  it('matches handle or name and lists joined room members instantly, never yourself', () => {
    const heard = {
      userId: ME,
      matrix: {
        getRooms: () => [
          {
            getMyMembership: () => 'join',
            getJoinedMembers: () => [
              member(ME, 'Brad Down'),
              member(gav.userId, 'Gav Doyle'),
              member('@ruby:heardme.app', 'Ruby Gavin'),
            ],
          },
          {
            getMyMembership: () => 'invite',
            getJoinedMembers: () => [member('@stranger.gav:heardme.app', 'Gav Stranger')],
          },
          {
            getMyMembership: () => 'join',
            getJoinedMembers: () => [
              member(salem.userId, 'Salem Silva', `Salem Silva (${salem.userId})`),
            ],
          },
        ],
      },
    }
    expect(matchesMention(gav, 'GAV')).toBe(true)
    expect(matchesMention(gav, 'doyle')).toBe(true)
    expect(matchesMention(salem, 'gav')).toBe(false)
    const found = localMentionCandidates(heard as never, 'gav')
    expect(found.map((o) => o.userId)).toEqual([gav.userId, '@ruby:heardme.app'])
    expect(localMentionCandidates(heard as never, 'brad')).toEqual([])
  })

  it('merges lists without duplicates or yourself, at most eight', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      userId: `@p${i}:x`,
      name: `P${i}`,
      avatarUrl: null,
    }))
    expect(mergeMentionOptions(ME, [gav], [gav, salem]).map((o) => o.userId)).toEqual([
      gav.userId,
      salem.userId,
    ])
    expect(mergeMentionOptions(ME, [{ ...gav, userId: ME }], many)).toHaveLength(8)
  })
})

describe('mention cache', () => {
  it('expires entries and answers a longer query from a cached prefix', () => {
    let now = 0
    const cache = new MentionCache(() => now)
    cache.set('ga', [gav, salem])
    expect(cache.get('GA')).toEqual([gav, salem])
    expect(cache.prefix('gav')).toEqual([gav])
    now += MENTION_CACHE_TTL_MS
    expect(cache.get('ga')).toBeNull()
    expect(cache.prefix('gav')).toEqual([])
  })
})

describe('searchMentions', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
    return { promise, resolve, reject }
  }

  it('reports each directory as it lands and caches the full answer', async () => {
    vi.useFakeTimers()
    const people = deferred<MentionOption[]>()
    const ai = deferred<MentionOption[]>()
    const cache = new MentionCache()
    const updates: MentionSearchUpdate[] = []
    searchMentions('gav', { cache, people: () => people.promise, ai: () => ai.promise }, (update) =>
      updates.push(update),
    )
    await vi.advanceTimersByTimeAsync(MENTION_DEBOUNCE_MS)
    people.resolve([salem])
    await vi.advanceTimersByTimeAsync(0)
    // The faster directory shows straight away; still searching for the slower one.
    expect(updates.at(-1)).toEqual({ query: 'gav', options: [salem], status: 'searching' })
    ai.resolve([gav])
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)).toEqual({ query: 'gav', options: [salem, gav], status: 'done' })
    // A repeat answers from cache with no request.
    const people2 = vi.fn()
    searchMentions('gav', { cache, people: people2, ai: people2 }, (u) => updates.push(u))
    expect(updates.at(-1)?.status).toBe('done')
    expect(people2).not.toHaveBeenCalled()
  })

  it('never lets a cancelled (stale) query report, and aborts its requests', async () => {
    vi.useFakeTimers()
    const slow = deferred<MentionOption[]>()
    const signals: AbortSignal[] = []
    const updates: MentionSearchUpdate[] = []
    const cancel = searchMentions(
      'ga',
      {
        cache: new MentionCache(),
        people: (_q, signal) => (signals.push(signal), slow.promise),
        ai: (_q, signal) => (signals.push(signal), slow.promise),
      },
      (u) => updates.push(u),
    )
    await vi.advanceTimersByTimeAsync(MENTION_DEBOUNCE_MS)
    cancel()
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    slow.resolve([salem])
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([])
  })

  it('skips the network while typing fast, and reports failure only when both fail', async () => {
    vi.useFakeTimers()
    const lookup = vi.fn(async () => {
      throw new Error('offline')
    })
    const cache = new MentionCache()
    const updates: MentionSearchUpdate[] = []
    const cancel = searchMentions('g', { cache, people: lookup, ai: lookup }, (u) =>
      updates.push(u),
    )
    cancel()
    await vi.advanceTimersByTimeAsync(MENTION_DEBOUNCE_MS)
    expect(lookup).not.toHaveBeenCalled()
    searchMentions('ga', { cache, people: lookup, ai: lookup }, (u) => updates.push(u))
    await vi.advanceTimersByTimeAsync(MENTION_DEBOUNCE_MS)
    expect(updates.at(-1)).toEqual({ query: 'ga', options: [], status: 'failed' })
    expect(cache.get('ga')).toBeNull()
  })
})

describe('MentionSearchStatus', () => {
  const render = (status: 'idle' | 'searching' | 'done' | 'failed', hasOptions = false) =>
    renderToStaticMarkup(createElement(MentionSearchStatus, { status, hasOptions }))
  it('shows a spinner while searching, even with local matches, then an empty state', () => {
    expect(render('searching')).toContain('Searching…')
    expect(render('searching', true)).toContain('animate-spin')
    expect(render('done')).toContain('No matches')
    expect(render('done', true)).toBe('')
    expect(render('failed')).toContain('Could not load people')
    expect(render('idle')).toBe('')
  })
})
