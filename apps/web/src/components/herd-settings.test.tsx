import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { activeHerdSection, herdSettingsNav, herdSettingsParts } from './herd-settings'
import { GroupRulesEditor } from './group-rules'
import { GroupHeader } from './group-header'

const ids = (parts: { id: string }[]) => parts.map((p) => p.id)

describe('Community settings sections', () => {
  it('gives the creator every section, in page order, with delete last', () => {
    const parts = herdSettingsParts({ isCreator: true, isAdmin: true, canDelete: true })
    expect(ids(parts)).toEqual([
      'herd-details',
      'herd-profile',
      'herd-rules',
      'herd-invite',
      'herd-agents',
      'herd-members',
      'herd-leave',
      'herd-delete',
    ])
    expect(parts.find((p) => p.id === 'herd-details')?.label).toBe('Discovery and privacy')
    expect(herdSettingsNav(parts)[0]).toEqual({
      href: '#herd-details',
      label: 'Discovery and privacy',
      testId: 'herd-settings-nav-herd-details',
    })
    expect(herdSettingsNav(parts).map((s) => s.href)).toContain('#herd-rules')
  })

  it('gives an admin the name, invitations and requests but not the profile, rules or delete', () => {
    const parts = herdSettingsParts({
      isCreator: false,
      isAdmin: true,
      canDelete: false,
      requests: 2,
      banned: 1,
    })
    expect(ids(parts)).toEqual([
      'herd-details',
      'herd-invite',
      'herd-agents',
      'herd-requests',
      'herd-members',
      'herd-banned',
      'herd-leave',
    ])
    expect(parts[0]!.label).toBe('Community name')
    expect(parts.find((p) => p.id === 'herd-requests')?.label).toBe('Requests (2)')
  })

  it('gives a member agents, members and leave only', () => {
    const parts = herdSettingsParts({
      isCreator: false,
      isAdmin: false,
      canDelete: false,
    })
    expect(ids(parts)).toEqual(['herd-agents', 'herd-members', 'herd-leave'])
  })

  it('has no Overview item or overview cards: the nav is the only way between sections', () => {
    const parts = herdSettingsParts({ isCreator: true, isAdmin: true, canDelete: true })
    const nav = herdSettingsNav(parts)
    expect(nav.map((s) => s.label)).not.toContain('Overview')
    expect(nav.map((s) => s.href)).toEqual(parts.map((p) => `#${p.id}`))
  })

  it('marks the section in the URL hash as current, else the first section', () => {
    const parts = herdSettingsParts({ isCreator: false, isAdmin: false, canDelete: false })
    expect(activeHerdSection(parts, '')).toBe('#herd-agents')
    expect(activeHerdSection(parts, '#herd-members')).toBe('#herd-members')
    expect(activeHerdSection(parts, '#herd-overview')).toBe('#herd-agents')
    expect(activeHerdSection([], '')).toBeUndefined()
  })
})

describe('Community rules editing', () => {
  it('lives in Community settings: Save rules stays disabled until the rules change', () => {
    const html = renderToStaticMarkup(
      createElement(GroupRulesEditor, { rules: 'Be kind.', onSave: () => undefined }),
    )
    expect(html).toContain('Rules (optional)')
    expect(html).toContain('Be kind.')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save rules</)
    expect(html).toContain('Changes require members to accept again')
  })
})

describe('Community card', () => {
  const base = {
    name: 'Mountain Bikers',
    memberCount: 2,
    membersHref: '/g/x/members',
    about: createElement('p', null, 'Mountain biking stuff only!'),
    onOpenChange: () => {},
    open: true,
  }
  it('keeps Community settings outside collapsed About, alongside the members link', () => {
    const html = renderToStaticMarkup(
      createElement(GroupHeader, { ...base, open: false, settingsHref: '/g/x/members' }),
    )
    expect(html).toMatch(/data-testid="herd-settings-link"[^>]*>Community settings/)
    const about = html.slice(html.indexOf('data-testid="group-about"'))
    expect(about).not.toContain('herd-settings-link')
    expect(html).toContain('data-testid="members-link"')
  })
  it('has no settings link for people who cannot open them', () => {
    const html = renderToStaticMarkup(createElement(GroupHeader, { ...base, settingsHref: null }))
    expect(html).not.toContain('herd-settings-link')
  })
})
