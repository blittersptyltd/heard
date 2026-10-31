import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ADMIN_SECTION, SETTINGS_SECTIONS, WorkspaceLayout } from './workspace-layout'

const render = (props: Partial<ComponentProps<typeof WorkspaceLayout>>) =>
  renderToStaticMarkup(
    <WorkspaceLayout title="Settings" header={null} {...props}>
      Body
    </WorkspaceLayout>,
  )

describe('Settings nav', () => {
  it('links every Settings page from the nav, each with its test id', () => {
    const html = render({ active: '/settings' })
    expect(html).toContain('aria-label="Settings sections"')
    for (const section of SETTINGS_SECTIONS) {
      expect(html).toContain(`href="${section.href}"`)
      expect(html).toContain(`data-testid="${section.testId}"`)
    }
    expect(html).not.toContain('heard admin')
  })

  it('adds heard admin when given the operator sections', () => {
    const html = render({ active: '/settings', sections: [...SETTINGS_SECTIONS, ADMIN_SECTION] })
    expect(html).toContain('href="/operator"')
    expect(html).toContain('data-testid="admin-link"')
  })

  it('shows in-page section nav and marks the current section', () => {
    const html = render({
      navLabel: 'Herd settings',
      sections: [
        { href: '#herd-agents', label: 'Agents' },
        { href: '#herd-members', label: 'Members' },
      ],
      active: '#herd-members',
    })
    expect(html).toContain('aria-label="Herd settings sections"')
    expect(html).toMatch(/href="#herd-members"[^>]*aria-current="location"/)
    expect(html).not.toMatch(/href="#herd-agents"[^>]*aria-current/)
  })

  it('has no section nav on single pages', () => {
    expect(render({})).not.toContain('sections"')
  })
})
