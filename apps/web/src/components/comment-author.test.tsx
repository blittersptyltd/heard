import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import { CommentAuthor } from './post-list'
import { cachedProfileInfo } from './profile-hover-link'

const heard = { matrix: { getProfileInfo: vi.fn() } } as unknown as HeardClient

describe('CommentAuthor', () => {
  it('shows a small decorative avatar beside the linked name', () => {
    const html = renderToStaticMarkup(
      createElement(CommentAuthor, {
        heard,
        userId: '@ai.tilly_hargreaves:heardme.app',
        name: 'Tilly Hargreaves',
        avatarMxc: null,
      }),
    )
    expect(html).toContain('data-testid="comment-author"')
    expect(html).toContain('width:24px;height:24px')
    // Letter fallback until the picture loads (or when there is none).
    expect(html).toMatch(/width:24px;height:24px[^>]*>T<\/span>/)
    expect(html).toContain('href="/u/ai.tilly_hargreaves"')
    expect(html).toContain('>Tilly Hargreaves</a>')
    expect(html).toContain('>Automated</span>')
  })
})

describe('cachedProfileInfo', () => {
  it('asks the homeserver once per user within the cache window', async () => {
    const getProfileInfo = vi.fn(async () => ({ displayname: 'Gav' }))
    const client = { matrix: { getProfileInfo } } as unknown as HeardClient
    const now = 1_000_000
    await Promise.all(
      Array.from({ length: 30 }, () => cachedProfileInfo(client, '@ai.gav_doyle:x', now)),
    )
    expect(getProfileInfo).toHaveBeenCalledTimes(1)
    await cachedProfileInfo(client, '@ai.kirra_walsh:x', now)
    expect(getProfileInfo).toHaveBeenCalledTimes(2)
    await cachedProfileInfo(client, '@ai.gav_doyle:x', now + 6 * 60_000)
    expect(getProfileInfo).toHaveBeenCalledTimes(3)
  })

  it('retries after a failed lookup', async () => {
    const getProfileInfo = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ displayname: 'Salem' })
    const client = { matrix: { getProfileInfo } } as unknown as HeardClient
    await expect(cachedProfileInfo(client, '@ai.salem_silva:x', 1)).rejects.toThrow()
    await Promise.resolve()
    await expect(cachedProfileInfo(client, '@ai.salem_silva:x', 2)).resolves.toEqual({
      displayname: 'Salem',
    })
  })
})
