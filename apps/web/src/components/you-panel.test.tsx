import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ usePathname: () => '/home' }))

// The avatar's behaviour depends on the phone media query; tests choose it.
const media = vi.hoisted(() => ({ phone: false }))
vi.mock('@/lib/client/media-query', async (actual) => ({
  ...(await actual<typeof import('@/lib/client/media-query')>()),
  useMediaQuery: () => media.phone,
}))

import { YouPanelContent, youPostSummary } from './you-panel'
import { AppHeader } from './app-header'

vi.mock('@/components/device-approval-banner', () => ({ DeviceApprovalBanner: () => null }))

const LONG =
  'Today I choose the end result of being at peace and loving my home and my family. I choose that everything I have and everything I experience is through my own creative power.'
const photo = { url: 'mxc://x/1', info: { mimetype: 'image/jpeg', size: 1 } }

const panel = (operator: boolean) =>
  renderToStaticMarkup(
    <YouPanelContent
      heard={null}
      name="Brad Down"
      userId="@braddown:heardme.app"
      avatarMxc={null}
      connectionCount={42}
      posts={[
        { eventId: '$1', body: 'Back from Vietnam', images: [], ts: Date.now() },
        { eventId: '$2', body: LONG, images: [photo], ts: Date.now() },
        { eventId: '$3', body: '', images: [photo, photo], ts: Date.now() },
      ]}
      operator={operator}
      composer={<button type="button">New post</button>}
    />,
  )

describe('You panel', () => {
  it('has your profile, New post, your latest posts and Settings', () => {
    const html = panel(false)
    expect(html).toContain('Brad Down')
    expect(html).toContain('@braddown · 42 connections')
    expect(html).toContain('New post')
    expect(html).toContain('Back from Vietnam')
    expect(html).toContain('href="/u/braddown"')
    expect(html).toContain('href="/settings"')
    expect(html.indexOf('New post')).toBeLessThan(html.indexOf('Your latest posts'))
  })
  it('lists latest posts as links to each post, with a clamped preview and the photo count', () => {
    const html = panel(false)
    expect(html).toContain('href="/u/braddown?post=%241"')
    expect(html).toContain('href="/u/braddown?post=%242"')
    expect(html.match(/data-testid="you-post-link"/g)).toHaveLength(3)
    expect(html.match(/class="you-post-text"/g)).toHaveLength(3)
    expect(html).toContain('· Photo')
    expect(html).toContain('2 photos')
    expect(html).toContain('data-testid="you-see-all"')
  })
  it('shows Heard Operations to operators only', () => {
    expect(panel(false)).not.toContain('/operator')
    expect(panel(true)).toContain('href="/operator"')
    expect(panel(true)).toContain('Heard Operations')
  })
  it('summarises posts without words', () => {
    expect(youPostSummary({ body: '  Hello\n\nthere ', images: [] })).toBe('Hello there')
    expect(youPostSummary({ body: '', images: [photo] })).toBe('Photo')
    expect(youPostSummary({ body: '', images: [], videos: [photo] })).toBe('Video')
    expect(youPostSummary({ body: '', images: [] })).toBe('Post')
  })
})

describe('AppHeader avatar', () => {
  const profile = { userId: '@braddown:heardme.app', displayName: 'Brad Down', avatarUrl: null }
  beforeEach(() => {
    media.phone = false
  })
  it.each([true, false])('links the avatar to the profile on phone=%s', (phone) => {
    media.phone = phone
    const html = renderToStaticMarkup(<AppHeader heard={null} profile={profile} operator={false} />)
    expect(html).not.toContain('data-testid="you-button"')
    expect(html).toContain('aria-label="Post as Brad Down"')
    expect(html).toContain('href="/u/braddown"')
    expect(html).toContain('href="/u/braddown?compose=1"')
    expect(html).toContain('aria-label="Your profile"')
  })
  it('links to your profile elsewhere', () => {
    media.phone = true
    const html = renderToStaticMarkup(<AppHeader heard={null} profile={profile} operator={false} />)
    expect(html).toContain('aria-label="Post as Brad Down"')
  })
})

describe('Contextual header posting', () => {
  const profile = { userId: '@braddown:heardme.app', displayName: 'Brad Down', avatarUrl: null }
  it('uses the community composer destination while keeping avatar navigation personal', () => {
    const html = renderToStaticMarkup(
      <AppHeader
        heard={null}
        profile={profile}
        operator={false}
        postHref="/g/!r%3Alocal?compose=1"
      />,
    )
    expect(html).toContain('href="/g/!r%3Alocal?compose=1"')
    expect(html).toContain('href="/u/braddown"')
    expect(html).not.toContain('/u/braddown?compose=1')
  })
  it('replaces profile posting with a community picker on the aggregate feed', () => {
    const html = renderToStaticMarkup(
      <AppHeader
        heard={null}
        profile={profile}
        operator={false}
        postAction={<button>Post to a community</button>}
      />,
    )
    expect(html).toContain('Post to a community')
    expect(html).not.toContain('/u/braddown?compose=1')
    expect(html).toContain('href="/u/braddown"')
  })
})

describe('Header loading state', () => {
  it('shows a loading spinner rather than a question mark before profile arrives', () => {
    const html = renderToStaticMarkup(<AppHeader heard={null} profile={null} operator={false} />)
    expect(html).toContain('Loading profile photo')
    expect(html).toContain('profile-avatar-progress')
    expect(html).not.toContain('class="spinner"')
    expect(html).not.toContain('>?</')
    expect(html).not.toContain('>Post</')
  })
})
