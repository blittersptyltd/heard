import { humanOnlyPosts, mediaOnlyPosts } from '@/lib/client/herd-feed'
import type { HeardPost } from '@heard/core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HerdsFeedHeader, HerdsNavigation } from './herds-feed-header'

const base = {
  filter: 'latest' as const,
  followCount: 0,
  yourHerds: [{ roomId: '!mtb:local', name: 'Mountain Bikers' }],
  invitations: [],
  results: [{ roomId: '!birds:local', name: 'Backyard Birders', note: 'Request sent' }],
  searched: '',
  searching: false,
  onSearch: () => undefined,
}

describe('HerdsFeedHeader', () => {
  it('offers every filter with Group and Follow wording, marking the current one', () => {
    const html = renderToStaticMarkup(
      createElement(HerdsFeedHeader, { ...base, filter: 'trending', followCount: 3 }),
    )
    for (const label of ['Trending', 'Liked', 'Latest', 'Random', 'Followed (3)', 'Saved'])
      expect(html).toContain(`>${label}</a>`)
    expect(html).toMatch(/aria-current="page"[^>]*data-testid="herd-filter-trending"/)
    expect(html).toContain('href="/herds"')
    expect(html).not.toContain('href="/herds?filter=followed-mix"')
    expect(html).toContain('Posts other people are liking and commenting on in the last 48 hours.')
    expect(html).not.toMatch(/owned|favourite/i)
    expect(html).not.toContain('herd-filter-all')
    expect(html).toMatch(/data-testid="herd-filter-latest"[^>]*href="\/herds"/)
  })

  it('shows Shuffle only for Random and Followed Mix', () => {
    const shuffle = { ...base, onShuffle: () => undefined }
    expect(renderToStaticMarkup(createElement(HerdsFeedHeader, shuffle))).not.toContain(
      'herd-shuffle',
    )
    expect(
      renderToStaticMarkup(createElement(HerdsFeedHeader, { ...shuffle, filter: 'random' })),
    ).toContain('herd-shuffle')
    expect(
      renderToStaticMarkup(createElement(HerdsFeedHeader, { ...shuffle, filter: 'followed-mix' })),
    ).toContain('herd-shuffle')
  })

  it('links your groups and search results to group pages, and New group', () => {
    const html = renderToStaticMarkup(createElement(HerdsFeedHeader, base))
    expect(html).toContain('href="/g/!mtb%3Alocal"')
    expect(html).toMatch(/data-testid="directory-group"[^>]*>.*Backyard Birders.*Request sent/)
    expect(html).toContain('href="/herds?create=1"')
  })

  it('explains an empty search', () => {
    const none = renderToStaticMarkup(
      createElement(HerdsFeedHeader, { ...base, results: [], searched: 'kayak' }),
    )
    expect(none).toContain('No public groups match.')
    const joined = renderToStaticMarkup(
      createElement(HerdsFeedHeader, { ...base, results: [], searched: 'moun', allJoined: true }),
    )
    expect(joined).toContain('You are already in every public group that matches.')
  })
})

describe('Groups navigation separation', () => {
  it('keeps directory links and search without duplicate feed filters', () => {
    const html = renderToStaticMarkup(
      createElement(HerdsFeedHeader, { ...base, compact: true, directoryOnly: true }),
    )
    expect(html).toContain('your-herds')
    expect(html).toContain('Your groups')
    expect(html).toContain('New group')
    expect(html).toContain('Find groups')
    expect(html).not.toContain('herd-filters')
    expect(html).not.toContain('herd-filter-help')
  })
  it('offers the existing filters as tabs with separate discovery actions', () => {
    const html = renderToStaticMarkup(
      createElement(HerdsNavigation, {
        filter: 'liked',
        onSelect: () => {},
        onBrowse: () => {},
        onShuffle: () => {},
        browseOpen: false,
        mediaOnly: false,
        humanOnly: false,
        onHumanOnlyChange: () => {},
        onMediaOnlyChange: () => {},
      }),
    )
    expect(html).toContain('role="tablist"')
    expect(html).toMatch(/data-testid="view-tab-liked" aria-selected="true"/)
    expect(html).not.toContain('role="search"')
    expect(html).toContain('Find groups')
    expect(html).toContain('aria-expanded="false"')
  })
})

describe('Media group posts', () => {
  it('keeps photos and videos in feed order and excludes text and empty attachments', () => {
    const posts = [
      { eventId: 'text', images: [] },
      { eventId: 'photo', images: [{}] },
      { eventId: 'empty', images: [], videos: [] },
      { eventId: 'video', images: [], videos: [{}] },
      { eventId: 'link', images: [], preview: { image: 'thumbnail' } },
    ] as HeardPost[]
    expect(mediaOnlyPosts(posts).map((post) => post.eventId)).toEqual(['photo', 'video'])
    expect(posts).toHaveLength(5)
  })
})

describe('Human posts', () => {
  it('excludes AI personas and agents, retains human authors and combines with media filtering', () => {
    const posts = [
      { eventId: 'human-text', author: '@brad:local', images: [] },
      { eventId: 'persona', author: '@ai.salem:local', images: [{}] },
      { eventId: 'human-photo', author: '@charles:local', images: [{}] },
      { eventId: 'agent', author: '@agent.brad.helper:local', images: [] },
      { eventId: 'human-video', author: '@ai_fan:local', images: [], videos: [{}] },
    ] as HeardPost[]
    expect(humanOnlyPosts(posts).map((post) => post.eventId)).toEqual([
      'human-text',
      'human-photo',
      'human-video',
    ])
    expect(mediaOnlyPosts(humanOnlyPosts(posts)).map((post) => post.eventId)).toEqual([
      'human-photo',
      'human-video',
    ])
    expect(posts).toHaveLength(5)
  })
})
