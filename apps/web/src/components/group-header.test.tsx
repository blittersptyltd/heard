import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GroupHeader } from './group-header'

const base = {
  name: 'The Girls',
  memberCount: 4,
  membersHref: '/g/%21room%3Aheardme.app/members',
  action: createElement('button', { 'data-testid': 'create-post' }, 'Create a post'),
  about: createElement('p', null, 'Be kind. No spam.'),
  onOpenChange: () => {},
}

describe('GroupHeader', () => {
  it('keeps the label, name, members link and Create a post visible', () => {
    const html = renderToStaticMarkup(createElement(GroupHeader, { ...base, open: false }))
    expect(html).toContain('>Community<')
    expect(html).toContain('data-testid="group-title"')
    expect(html).toContain('The Girls')
    expect(html).toMatch(/data-testid="members-link"[^>]*>4 members</)
    expect(html).toContain('href="/g/%21room%3Aheardme.app/members"')
    expect(html).toContain('Create a post')
  })

  it('collapses About by default with an accessible toggle, keeping the details mounted', () => {
    const html = renderToStaticMarkup(createElement(GroupHeader, { ...base, open: false }))
    const id = html.match(/aria-controls="([^"]+)"/)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('About this community')
    expect(html).toMatch(new RegExp(`id="${id}"[^>]*hidden=""`))
    // Mounted (so the rules panel still loads) but hidden.
    expect(html).toContain('Be kind. No spam.')
  })

  it('shows the details when open', () => {
    const html = renderToStaticMarkup(createElement(GroupHeader, { ...base, open: true }))
    expect(html).toContain('aria-expanded="true"')
    expect(html).not.toMatch(/data-testid="group-about"[^>]*hidden/)
  })

  it('omits the members link before joining and uses the singular for one member', () => {
    const invited = renderToStaticMarkup(
      createElement(GroupHeader, { ...base, open: false, memberCount: null, membersHref: null }),
    )
    expect(invited).not.toContain('members-link')
    const solo = renderToStaticMarkup(
      createElement(GroupHeader, { ...base, open: false, memberCount: 1 }),
    )
    expect(solo).toContain('>1 member<')
  })

  it('carries the community card: picture, description, access and Follow beside the action', () => {
    const html = renderToStaticMarkup(
      createElement(GroupHeader, {
        ...base,
        open: false,
        description: 'Weekend rides',
        access: 'Public · Open to join',
        cover: createElement('img', { 'data-testid': 'group-cover', alt: '' }),
        follow: createElement('button', { 'data-testid': 'follow-herd' }, 'Follow'),
      }),
    )
    expect(html.indexOf('group-cover')).toBeLessThan(html.indexOf('group-title'))
    expect(html).toMatch(/data-testid="herd-description"[^>]*>Weekend rides</)
    expect(html).toMatch(/data-testid="herd-access"[^>]*>Public · Open to join</)
    expect(html.indexOf('follow-herd')).toBeLessThan(html.indexOf('create-post'))
  })
})
