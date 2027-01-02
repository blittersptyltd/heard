import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import {
  AgentInterests,
  ConversationProfilePanel,
  ProfilePanelFrame,
} from './conversation-profile-panel'
import { ProvenanceText } from './agent-badge'
import { cachedAiListing } from '@/lib/client/ai-directory'
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const heard = {
  userId: '@me:localhost',
  matrix: {
    getUserId: () => null,
    getRooms: () => [],
    getAccountData: () => undefined,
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

describe('ProvenanceText', () => {
  it('says Managed by and where it runs, in small print, never owned', () => {
    const html = renderToStaticMarkup(<ProvenanceText managerName="Brad Down" runtime="Grok Bot" />)
    expect(html).toContain('data-testid="agent-provenance"')
    expect(html).toContain('Managed by Brad Down · Runs on Grok Bot')
    expect(html).toContain('text-xs')
    expect(html).not.toMatch(/owned/i)
    expect(renderToStaticMarkup(<ProvenanceText managerName={null} runtime={null} />)).toBe('')
  })
})

describe('ProfilePanelFrame back', () => {
  it('offers a way back to the group only when opened from it', () => {
    const back = renderToStaticMarkup(
      <ProfilePanelFrame
        onClose={() => {}}
        onBack={() => {}}
        backLabel="Back to group chat"
        focusKey="a"
      >
        <p>x</p>
      </ProfilePanelFrame>,
    )
    expect(back).toContain('aria-label="Back to group chat"')
    const plain = renderToStaticMarkup(
      <ProfilePanelFrame onClose={() => {}} focusKey="a">
        <p>x</p>
      </ProfilePanelFrame>,
    )
    expect(plain).not.toContain('profile-panel-back')
  })
})

describe('ConversationProfilePanel', () => {
  it('shows a person with only the v1 fields; the avatar and name link to the profile', () => {
    const html = render('@ann:localhost', 'Ann')
    expect(html).toContain('Profile</h2>')
    expect(html).toContain('aria-label="Close profile"')
    expect(html).toContain('data-testid="profile-name"')
    expect(html).toContain('@ann')
    expect(html).toContain('href="/u/ann"')
    expect(html).not.toContain('aria-label="Settings"')
    expect(html).toContain('aria-label="View profile: Ann"')
    expect(html).toContain('data-testid="profile-link"')
    expect(html).not.toContain('>View profile<')
    // Nothing interactive inside the link (no enlarge button).
    const link = html.slice(html.indexOf('data-testid="profile-link"'), html.indexOf('</a>'))
    expect(link).not.toContain('<button')
    expect(link).toContain('data-testid="profile-name"')
    expect(html).not.toContain('agent-badge')
    expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/shared groups|Disconnect|Block|Report/i)
  })

  it('marks an AI persona', () => {
    const html = render('@ai.kirra_walsh:localhost', 'Kirra Walsh')
    expect(html.replace(/<[^>]*>/g, '')).not.toContain('Kirra Walsh · AI')
    expect(html).toContain('aria-label="AI persona"')
    // Only the AI label: no persona chip, and nothing about who manages it without a known mark.
    expect(html).toContain('AI Persona · Social Chat')
    expect(html).not.toContain('aria-label="Settings"')
    expect(html).not.toMatch(/owned/i)
  })

  it('hides Settings for a private connector without a verified owner chat', () => {
    expect(render('@ai.hm_d7a8443df668eb50cb9c:localhost', 'Summer')).not.toContain(
      'aria-label="Settings"',
    )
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
