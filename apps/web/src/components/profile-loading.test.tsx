import { renderToStaticMarkup } from 'react-dom/server'
import { load } from 'cheerio'
import { describe, expect, it, vi } from 'vitest'
import { ProfileLinkAvatar, ProfileSkeleton } from './profile-loading'

const status = vi.hoisted(() => ({ pending: false }))
vi.mock('next/link', () => ({ useLinkStatus: () => status }))

describe('profile loading', () => {
  it('keeps the avatar and removes its indicator when navigation is cancelled', () => {
    const render = () => load(renderToStaticMarkup(<ProfileLinkAvatar>R</ProfileLinkAvatar>))
    expect(render()('.spinner')).toHaveLength(0)
    status.pending = true
    const pending = render()
    expect(pending('[role=status]').text()).toBe('Opening profile…')
    expect(pending('.spinner')).toHaveLength(1)
    status.pending = false
    expect(render()('body').text()).toBe('R')
  })

  it('shows one loading announcement with placeholders, without an empty state', () => {
    const $ = load(renderToStaticMarkup(<ProfileSkeleton />))
    expect($('[role=status]')).toHaveLength(1)
    expect($('[role=status]').text()).toBe('Loading profile…')
    expect($('.profile-tile .spinner')).toHaveLength(1)
    expect($('.skeleton-card[aria-hidden=true]').length).toBeGreaterThan(1)
    expect($('body').text()).not.toMatch(/Nothing here|up to date/)
  })
})
