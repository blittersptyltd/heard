import { renderToStaticMarkup } from 'react-dom/server'
import { load } from 'cheerio'
import { describe, expect, it, vi } from 'vitest'
import { HerdPageLink } from './herd-page-link'
import HerdLoading from '@/app/(app)/g/[roomId]/loading'

const status = vi.hoisted(() => ({ pending: false }))
vi.mock('next/link', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/link')>()),
  useLinkStatus: () => status,
}))

describe('opening a community', () => {
  it('keeps the encoded destination and clears the indicator on cancellation', () => {
    const render = () =>
      load(
        renderToStaticMarkup(
          <HerdPageLink roomId="!room:example.org" className="underline" testId="post-group-link">
            Trail rides
          </HerdPageLink>,
        ),
      )
    expect(render()('a').attr('href')).toBe('/g/!room%3Aexample.org')
    expect(render()('[role=status]')).toHaveLength(0)
    status.pending = true
    const pending = render()
    expect(pending('a [role=status]').text()).toBe('Opening community…')
    expect(pending('a .spinner')).toHaveLength(1)
    status.pending = false
    expect(render()('a').text()).toBe('Trail rides')
  })

  it('announces one community loading state without claiming there are no posts', () => {
    const $ = load(renderToStaticMarkup(<HerdLoading />))
    expect($('[role=status]')).toHaveLength(1)
    expect($('[role=status]').text()).toBe('Loading community…')
    expect($('.skeleton-card[aria-hidden=true]').length).toBeGreaterThan(1)
    expect($('body').text()).not.toMatch(/Nothing here|up to date/)
  })
})
