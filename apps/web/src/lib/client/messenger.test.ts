import { describe, expect, it } from 'vitest'
import { legacyDmRedirect, messagesHref, parsePanelPreference, profilePanelOpen } from './messenger'

const base = {
  tablet: true,
  desktop: true,
  wide: false,
  urlPanel: false,
  preference: null,
  drawerOpen: false,
} as const

describe('messenger routes', () => {
  it('encodes room ids and the profile panel', () => {
    expect(messagesHref('!a:localhost')).toBe('/messages/!a%3Alocalhost')
    expect(messagesHref('!a:localhost', true)).toBe('/messages/!a%3Alocalhost?panel=profile')
  })

  it('redirects old /dm/ links with their query', () => {
    expect(legacyDmRedirect('!r:localhost', {})).toBe('/messages/!r%3Alocalhost')
    expect(legacyDmRedirect('!r:localhost', { event: '$e', panel: 'profile' })).toBe(
      '/messages/!r%3Alocalhost?event=%24e&panel=profile',
    )
    expect(legacyDmRedirect('!r', { tag: ['a', 'b'], skip: undefined })).toBe(
      '/messages/!r?tag=a&tag=b',
    )
  })
})

describe('profilePanelOpen', () => {
  it('defaults open at 1440px and wider, closed at 1200–1439px', () => {
    expect(profilePanelOpen({ ...base, wide: true })).toBe(true)
    expect(profilePanelOpen(base)).toBe(false)
  })

  it('remembers the desktop choice over the width default', () => {
    expect(profilePanelOpen({ ...base, wide: true, preference: 'closed' })).toBe(false)
    expect(profilePanelOpen({ ...base, preference: 'open' })).toBe(true)
  })

  it('opens a desktop deep link without a saved choice', () => {
    expect(profilePanelOpen({ ...base, urlPanel: true })).toBe(true)
  })

  it('uses a drawer on tablets and the URL on phones', () => {
    const tablet = { ...base, desktop: false }
    expect(profilePanelOpen({ ...tablet, preference: 'open' })).toBe(false)
    expect(profilePanelOpen({ ...tablet, drawerOpen: true })).toBe(true)
    const phone = { ...tablet, tablet: false }
    expect(profilePanelOpen({ ...phone, drawerOpen: true })).toBe(false)
    expect(profilePanelOpen({ ...phone, urlPanel: true })).toBe(true)
  })

  it('ignores unknown stored values', () => {
    expect(parsePanelPreference('open')).toBe('open')
    expect(parsePanelPreference('closed')).toBe('closed')
    expect(parsePanelPreference('maybe')).toBeNull()
    expect(parsePanelPreference(null)).toBeNull()
  })
})
