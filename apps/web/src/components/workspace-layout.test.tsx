import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SETTINGS_SECTIONS, SettingsSection, WorkspaceLayout } from './workspace-layout'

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
    // heard admin lives in the app header (operators only), not the Settings nav.
    expect(html).not.toContain('href="/operator"')
  })

  it('shows in-page section nav and marks the current section', () => {
    const html = render({
      navLabel: 'Community settings',
      sections: [
        { href: '#herd-agents', label: 'Agents' },
        { href: '#herd-members', label: 'Members' },
      ],
      active: '#herd-members',
    })
    expect(html).toContain('aria-label="Community settings sections"')
    expect(html).toMatch(/href="#herd-members"[^>]*aria-current="location"/)
    expect(html).not.toMatch(/href="#herd-agents"[^>]*aria-current/)
  })

  it('has no section nav on single pages', () => {
    expect(render({})).not.toContain('sections"')
  })
})

describe('Selected settings section', () => {
  it('hides other sections without dropping their contents', () => {
    const html = renderToStaticMarkup(
      <WorkspaceLayout
        title="Community"
        header={null}
        sectionView
        active="#members"
        sections={[
          { href: '#details', label: 'Details' },
          { href: '#members', label: 'Members' },
        ]}
      >
        <SettingsSection id="details" title="Details">
          <input defaultValue="Unsaved name" />
        </SettingsSection>
        <SettingsSection id="members" title="Members">
          Member list
        </SettingsSection>
      </WorkspaceLayout>,
    )
    expect(html).toContain('account-settings-workspace')
    expect(html).toMatch(/id="details" hidden=""/)
    expect(html).not.toMatch(/id="members" hidden/)
    expect(html).toContain('Unsaved name')
  })
})
