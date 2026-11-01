import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ usePathname: () => '/home' }))

import { YouPanelContent } from './you-panel'
import { AppHeader } from './app-header'

vi.mock('@/components/device-approval-banner', () => ({ DeviceApprovalBanner: () => null }))

const panel = (operator: boolean) =>
  renderToStaticMarkup(
    <YouPanelContent
      heard={null}
      name="Brad Down"
      userId="@braddown:heardme.app"
      avatarMxc={null}
      connectionCount={42}
      posts={[{ eventId: '$1', body: 'Back from Vietnam', images: [] }]}
      operator={operator}
      composer={<button type="button">New post</button>}
    />,
  )

describe('You panel', () => {
  it('has your profile, New post, your posts and Settings', () => {
    const html = panel(false)
    expect(html).toContain('Brad Down')
    expect(html).toContain('@braddown · 42 connections')
    expect(html).toContain('New post')
    expect(html).toContain('Back from Vietnam')
    expect(html).toContain('href="/u/braddown"')
    expect(html).toContain('href="/settings"')
    expect(html.indexOf('New post')).toBeLessThan(html.indexOf('Your posts'))
  })
  it('shows Heard Operations to operators only', () => {
    expect(panel(false)).not.toContain('/operator')
    expect(panel(true)).toContain('href="/operator"')
    expect(panel(true)).toContain('Heard Operations')
  })
})

describe('AppHeader avatar', () => {
  const profile = { userId: '@braddown:heardme.app', displayName: 'Brad Down', avatarUrl: null }
  it('opens You on Home and Herds', () => {
    const html = renderToStaticMarkup(
      <AppHeader heard={null} profile={profile} operator={false} onYou={() => undefined} />,
    )
    expect(html).toContain('data-testid="you-button"')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).not.toContain('aria-label="Your profile"')
  })
  it('links to your profile elsewhere', () => {
    const html = renderToStaticMarkup(<AppHeader heard={null} profile={profile} operator={false} />)
    expect(html).toContain('aria-label="Your profile"')
  })
})
