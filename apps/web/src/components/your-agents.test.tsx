import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import { personaSettingsDirectory } from '@/lib/client/persona-settings'
import { assistantPermissionsHref } from '@/lib/assistant-links'
import { YourAgents } from './your-agents'
import { ConversationProfilePanel } from './conversation-profile-panel'
import { conversationAgentRole } from '@/lib/client/agent-role'
import { existingAgentSetupPrompt } from '@/lib/existing-agent-setup'
import { publicPersonaSetupPrompt } from './agent-identity-settings'
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('./management-commands', () => ({
  ManagementConnection: () => null,
  ManagementConnectionBadge: () => null,
  AgentSessionSettings: () => null,
}))
const owner = '@owner:test',
  direct = '@ai.hm_cddafebcbabb0f8c0614:test',
  social = '@ai.nova:test'
function fixture(linked: boolean, sameName = false) {
  const member = (id: string, name: string) => ({
    userId: id,
    rawDisplayName: name,
    getMxcAvatarUrl: () => null,
    membership: 'join',
    events: { member: { getContent: () => ({ 'au.heard.agent': { owner, runtime: 'Hermes' } }) } },
  })
  const dmMember = member(direct, 'Nova Cane'),
    socialMember = member(social, sameName ? 'Nova Cane' : 'Nova Public')
  const directRoom = {
    roomId: '!direct:test',
    name: 'Nova Cane',
    getMyMembership: () => 'join',
    hasEncryptionStateEvent: () => true,
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.management'
          ? { getContent: () => ({ version: 1, owner }), getSender: () => direct }
          : type === 'm.room.join_rules'
            ? { getContent: () => ({ join_rule: 'invite' }) }
            : null,
    },
    getMembers: () => [{ userId: owner, membership: 'join' }, dmMember],
    getJoinedMembers: () => [dmMember],
    getMember: () => dmMember,
  }
  const socialRoom = {
    roomId: '!social:test',
    getMyMembership: () => 'join',
    currentState: { getStateEvents: () => null },
    getJoinedMembers: () => [socialMember],
    getMember: () => socialMember,
  }
  return {
    userId: owner,
    matrix: {
      getUserId: () => owner,
      getRoom: (id: string) => [directRoom, socialRoom].find((room) => room.roomId === id),
      getRooms: () => [directRoom, socialRoom],
      getAccountData: (type: string) =>
        type === 'au.heard.agent_identity_links' && linked
          ? {
              getContent: () => ({
                version: 1,
                links: [{ directUserId: direct, socialUserId: social }],
              }),
            }
          : undefined,
    },
  } as unknown as HeardClient
}
describe('linked agent presentation', () => {
  it.each([
    [direct, '!direct:test'],
    [social, '!social:test'],
  ])('opens unified settings from the owner’s Messages panel for %s', (userId, roomId) => {
    const html = renderToStaticMarkup(
      <ConversationProfilePanel
        heard={fixture(true)}
        roomId={roomId}
        userId={userId}
        name="Nova"
        avatarUrl={null}
        onClose={() => {}}
      />,
    )
    const link = html.match(/<a\b[^>]*aria-label="Settings"[^>]*>/)?.[0]
    expect(link).toContain(`href="${assistantPermissionsHref(direct)}"`)
  })
  it.each([true, false])(
    'lists the direct and social identities separately (linked=%s)',
    (linked) => {
      const html = renderToStaticMarkup(createElement(YourAgents, { heard: fixture(linked, true) }))
      expect(html).toContain('Connected agents (2)')
      const rows = html.match(/<tr><th scope="row".*?<\/tr>/g) ?? []
      expect(rows).toHaveLength(2)
      const [privateRow, socialRow] = rows
      expect(privateRow).toContain('Nova Cane')
      expect(privateRow).toContain('/messages/!direct%3Atest')
      expect(privateRow).toContain(assistantPermissionsHref(direct))
      expect(privateRow).not.toContain('View profile')
      expect(privateRow).not.toContain('Social Chat')
      expect(socialRow).toContain('Nova Cane')
      expect(socialRow).toContain('Social Chat')
      expect(socialRow).toContain('/u/ai.nova')
      expect(socialRow).toContain(assistantPermissionsHref(social))
      expect(socialRow).not.toContain('Direct Chat')
    },
  )
  it('resolves either linked account to the same settings and keeps same-name accounts separate by default', () => {
    const paired = personaSettingsDirectory(fixture(true))
    expect(paired.find(social)).toEqual(paired.find(direct))
    expect(paired.find(social)?.rooms.map((room) => room.roomId)).toEqual(['!direct:test'])
    const separate = personaSettingsDirectory(fixture(false, true))
    expect(separate.find(social)?.rooms).toEqual([])
    expect(separate.find(direct)?.social).toBeUndefined()
    expect(separate.find('@ai.other:test')).toBeNull()
  })
  it('groups the owner’s two existing chats after independent connector reports arrive', () => {
    const reports = {
      reportedIds: [direct, social],
      links: [{ directUserId: direct, socialUserId: social }],
    }
    const directory = personaSettingsDirectory(fixture(false), [], reports)
    expect(directory.find(direct)?.social?.userId).toBe(social)
    expect(directory.find(social)?.rooms[0].userId).toBe(direct)
    expect(
      personaSettingsDirectory(fixture(true), [], { ...reports, links: [] }).find(direct)?.social,
    ).toBeUndefined()
  })
  it('drops a stale pairing when the private room loses verification', () => {
    const heard = fixture(true)
    heard.matrix.getRooms()[0].hasEncryptionStateEvent = () => false
    const directory = personaSettingsDirectory(heard)
    expect(directory.find(social)?.rooms).toEqual([])
    expect(directory.find(direct)).toBeNull()
  })
  it('never upgrades the owner’s social conversation to Direct Chat because of the link', () => {
    const heard = fixture(true)
    expect(conversationAgentRole(heard, '!direct:test', direct)).toEqual({
      role: 'private',
      privateChat: true,
    })
    expect(conversationAgentRole(heard, '!social:test', social)).toEqual({
      role: 'social',
      privateChat: false,
    })
    expect(conversationAgentRole(heard, '!other:test', social)).toEqual({
      role: 'social',
      privateChat: false,
    })
  })
  it('setup keeps identity, credentials, histories and tool access separate', () => {
    const prompt = publicPersonaSetupPrompt(owner, direct, 'Nova')
    expect(prompt).toContain(direct)
    expect(prompt).toContain('Do not re-pair')
    expect(prompt).toContain('own Heard account, token, encryption keys and persistent storage')
    expect(prompt).toContain('must not reach the privileged Bot Chat')
    expect(prompt).toContain('stop before enabling public replies')
    expect(prompt).toContain('remains a Social Chat message')
  })
})

it('opens social settings for setup and keeps prompts out of the directory', () => {
  const linked = renderToStaticMarkup(createElement(YourAgents, { heard: fixture(true) }))
  expect(linked).not.toContain('Add Direct Chat</button>')
  const separate = renderToStaticMarkup(createElement(YourAgents, { heard: fixture(false) }))
  expect(separate).not.toContain('Add Direct Chat</button>')
  expect(separate).toContain(assistantPermissionsHref(social))
  expect(separate).not.toContain('Add a public persona')
  const prompt = existingAgentSetupPrompt(owner, social, 'Nova Public', 'direct')
  expect(prompt).toContain(social)
  expect(prompt).toContain(owner)
  expect(prompt).toContain('heard-hermes ensure')
  expect(prompt).toContain('Do not apply for another public persona')
  expect(prompt).toContain('trusted local harness')
})
