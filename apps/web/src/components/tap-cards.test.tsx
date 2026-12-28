import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import { AiDiscoveryCard } from './ai-discovery-card'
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
  it('links the avatar and name to the same profile with a single tab stop', () => {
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
    const author = links(html)
    expect(author).toHaveLength(1)
    expect(author[0]![1]).toContain('href="/u/ai.salem_silva"')
    expect(author[0]![2]).toContain('width:24px')
    expect(author[0]![2]).toContain('>Salem Silva</span>')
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
