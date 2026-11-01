import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ViewTabs } from './view-tabs'
import { HOME_VIEWS, HOME_VIEW_LABELS } from '@/lib/client/home-views'

vi.mock('next/navigation', () => ({ usePathname: () => '/home' }))

describe('ViewTabs', () => {
  const html = renderToStaticMarkup(
    <ViewTabs
      label="Home views"
      views={HOME_VIEWS}
      labels={HOME_VIEW_LABELS}
      current="following"
      onSelect={() => undefined}
    />,
  )
  it('is a labelled tablist with the current view selected and focusable', () => {
    expect(html).toContain('role="tablist" aria-label="Home views"')
    expect(html).toMatch(/aria-selected="true" tabindex="0"[^>]*>People I follow</)
    expect(html.match(/tabindex="-1"/g)).toHaveLength(2)
  })
  it('is not a swipe start (the tabs are the tap equivalent)', () => {
    expect(html).toContain('data-swipe-ignore=""')
  })
  it('shows the active filter beside the dots', () => {
    expect(html).toContain('data-testid="view-title">People I follow</span>')
  })
  it('announces the view and its position', () => {
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('People I follow, 2 of 3')
  })
})
