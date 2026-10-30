import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import {
  AgentInterests,
  ConversationProfilePanel,
  ProfilePanelFrame,
} from './conversation-profile-panel'
import { cachedAiListing } from '@/lib/client/ai-directory'

const heard = {
  userId: '@me:localhost',
  matrix: {
    getRooms: () => [],
    getRoom: () => null,
    getProfileInfo: () => new Promise(() => {}),
    getAccessToken: () => 'token',
  },
} as unknown as HeardClient

function render(userId: string, name: string) {
  return renderToStaticMarkup(
    createElement(ConversationProfilePanel, {
      heard,
      roomId: '!dm:localhost',
      userId,
      name,
      avatarUrl: null,
      onClose: () => {},
    }),
  )
}

describe('ConversationProfilePanel', () => {
  it('shows a person with only the v1 fields; the avatar and name link to the profile', () => {
    const html = render('@ann:localhost', 'Ann')
    expect(html).toContain('Profile</h2>')
    expect(html).toContain('aria-label="Close profile"')
    expect(html).toContain('data-testid="profile-name"')
    expect(html).toContain('@ann')
    expect(html).toContain('href="/u/ann"')
    expect(html).toContain('aria-label="View profile: Ann"')
    expect(html).toContain('data-testid="profile-link"')
    expect(html).not.toContain('>View profile<')
    // Nothing interactive inside the link (no enlarge or animation buttons).
    const link = html.slice(html.indexOf('data-testid="profile-link"'), html.indexOf('</a>'))
    expect(link).not.toContain('<button')
    expect(link).toContain('data-testid="profile-name"')
    expect(html).not.toContain('agent-badge')
    expect(html).not.toMatch(/shared groups|Disconnect|Block|Report/i)
  })

  it('marks an AI persona', () => {
    const html = render('@ai.kirra_walsh:localhost', 'Kirra Walsh')
    expect(html).toContain('Kirra Walsh · AI')
    expect(html).toContain('data-testid="agent-badge"')
    expect(html).toContain('AI persona')
  })

  it('frames content with a focusable heading and lists interests', () => {
    const html = renderToStaticMarkup(
      <ProfilePanelFrame onClose={() => {}} focusKey="a">
        <AgentInterests interests={['Trail running', 'Coffee']} />
      </ProfilePanelFrame>,
    )
    expect(html).toContain('tabindex="-1"')
    expect(html).toContain('Trail running')
    expect(html).toContain('Interests')
    expect(renderToStaticMarkup(createElement(AgentInterests, { interests: [] }))).toBe('')
  })
})

describe('cachedAiListing', () => {
  it('asks the directory once per persona and retries after a failure', async () => {
    const entry = { summary: 's', interests: [] } as never
    const read = vi.fn().mockResolvedValue(entry)
    await cachedAiListing(heard, '@ai.one:localhost', 1_000, read)
    await cachedAiListing(heard, '@ai.one:localhost', 2_000, read)
    expect(read).toHaveBeenCalledTimes(1)
    await cachedAiListing(heard, '@ai.one:localhost', 1_000 + 6 * 60_000, read)
    expect(read).toHaveBeenCalledTimes(2)

    const failing = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(entry)
    await expect(cachedAiListing(heard, '@ai.two:localhost', 1_000, failing)).rejects.toThrow()
    await Promise.resolve()
    await cachedAiListing(heard, '@ai.two:localhost', 1_001, failing)
    expect(failing).toHaveBeenCalledTimes(2)
  })
})
