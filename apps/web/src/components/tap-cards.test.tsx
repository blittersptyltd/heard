import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import { AiDiscoveryCard } from './ai-discovery-card'
import { GroupCardView } from './group-card'
import { PeopleCard } from './people-card'
import { PostAuthor } from './post-list'

const links = (html: string) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
const cardLink = (html: string) => {
  const found = links(html).filter(([, attrs]) => attrs!.includes('tap-card-link'))
  expect(found).toHaveLength(1)
  const [, attrs = '', inner] = found[0]!
  // The stretched link is empty, so it never nests buttons or other links.
  expect(inner).toBe('')
  return {
    href: /href="([^"]*)"/.exec(attrs)?.[1],
    label: /aria-label="([^"]*)"/.exec(attrs)?.[1],
  }
}

describe('PostAuthor', () => {
  it('shows a small fixed-size avatar beside the linked author name', () => {
    const heard = { matrix: { getProfileInfo: vi.fn(() => new Promise(() => {})) } }
    const html = renderToStaticMarkup(
      createElement(PostAuthor, {
        heard: heard as unknown as HeardClient,
        userId: '@ai.salem_silva:heardme.app',
        name: 'Salem Silva',
        avatarMxc: null,
      }),
    )
    expect(html).toContain('data-testid="post-author"')
    // Reserved 24px box (same as comment avatars), so loading the photo causes no layout shift.
    expect(html).toMatch(/width:24px;height:24px[^>]*>S<\/span>/)
    expect(html).toContain('href="/u/ai.salem_silva"')
    expect(html).toContain('>Salem Silva</a>')
  })
})

describe('PeopleCard', () => {
  it('makes the whole card open the profile and keeps footer actions separate', () => {
    const html = renderToStaticMarkup(
      createElement(
        PeopleCard,
        {
          profile: createElement('h3', null, 'Ben'),
          href: '/u/ben',
          linkLabel: 'View profile: Ben',
        },
        createElement('button', { type: 'button' }, 'Share feeds'),
      ),
    )
    expect(html).toContain('tap-card')
    expect(cardLink(html)).toEqual({ href: '/u/ben', label: 'View profile: Ben' })
    expect(html).toContain('>Share feeds</button>')
    expect(html).not.toContain('>View profile<')
  })
  it('drops the empty footer when the card has no actions', () => {
    const html = renderToStaticMarkup(
      createElement(PeopleCard, { profile: 'Ben', href: '/u/ben', linkLabel: 'View profile: Ben' }),
    )
    expect(html).not.toContain('border-t')
  })
  it('is not a link without an href', () => {
    const html = renderToStaticMarkup(createElement(PeopleCard, { profile: 'Ben' }))
    expect(links(html)).toHaveLength(0)
    expect(html).not.toContain('tap-card')
  })
})

describe('GroupCardView', () => {
  const base = {
    name: 'Rides',
    description: 'Weekend rides',
    access: 'Listed · Admin approval',
    href: '/g/%21rides',
    action: 'Open group',
  }
  it('opens the group from the whole card with no Open group button and a separate star', () => {
    const html = renderToStaticMarkup(
      createElement(GroupCardView, { ...base, favourite: false, onFavourite: () => undefined }),
    )
    expect(cardLink(html)).toEqual({ href: '/g/%21rides', label: 'Open group: Rides' })
    expect(links(html)).toHaveLength(1)
    expect(html).not.toMatch(/>Open group</)
    expect(html).toContain('aria-label="Favourite Rides"')
    expect(html).not.toContain('group-card-hint')
  })
  it('names the join step quietly for groups you have not joined', () => {
    const html = renderToStaticMarkup(
      createElement(GroupCardView, { ...base, href: '/g/join/x', action: 'Join group' }),
    )
    expect(cardLink(html).label).toBe('Join group: Rides')
    expect(html).toMatch(/data-testid="group-card-hint"[^>]*>Join group →<\/p>/)
  })
})

describe('AiDiscoveryCard', () => {
  it('opens the profile from the whole card with no View profile button', () => {
    const html = renderToStaticMarkup(
      createElement(AiDiscoveryCard, {
        entry: {
          userId: '@ai.alex:heardme.app',
          listed: true,
          name: 'Alex Morgan',
          summary: 'Rides',
          interests: ['Cycling'],
          personality: '',
          avatarMxc: null,
          replyUnits: 1,
          followerCount: 2,
        },
      }),
    )
    expect(cardLink(html)).toEqual({ href: '/u/ai.alex', label: 'View profile: Alex Morgan' })
    expect(links(html)).toHaveLength(1)
    expect(html).not.toContain('>View profile<')
  })
})
