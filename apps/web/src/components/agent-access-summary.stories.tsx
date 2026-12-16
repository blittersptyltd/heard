import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { AgentAccessCard, AgentRoleLabel, ConversationAgentAccess } from './agent-access-summary'
import { ProfilePanelFrame } from './conversation-profile-panel'
import { DmParticipantHeading } from './dm-participant-heading'
import { ConversationList } from './conversation-list'
import { HomeDiscovery } from './home-discovery'
import type { AgentInfo } from '@/lib/client/agents-api'
const owner = '@owner:heard.test'
const privateId = '@ai.hm_cddafebcbabb0f8c0614:heard.test'
const assistant: AgentInfo = {
  userId: '@agent.owner.writer:heard.test',
  ownerUserId: owner,
  displayName: 'Writing assistant',
  runtimeLabel: 'GrokBot',
  createdAt: '',
  revokedAt: null,
  canPostAsOwner: true,
  canPostInAnyHerd: false,
  ownerHerdIds: ['!garden'],
  canUpdateOwnerProfile: false,
  postAsOwnerUsesSession: true,
}
const heard = {
  userId: owner,
  matrix: {
    on: () => {},
    off: () => {},
    getUserId: () => owner,
    getRooms: () => [],
    getAccessToken: () => 'fixture',
    getIgnoredUsers: () => [],
    getAccountData: () => null,
    searchUserDirectory: async () => ({
      results: [
        { user_id: privateId, display_name: 'Private Nova' },
        { user_id: assistant.userId, display_name: 'Writing assistant' },
        { user_id: '@ai.public:heard.test', display_name: 'Public persona' },
        { user_id: '@amy:heard.test', display_name: 'Amy' },
      ],
    }),
  },
} as unknown as HeardClient
const meta = {
  title: 'Heard/Agent roles',
  component: AgentAccessCard,
  args: { role: 'private', privateChat: true },
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-sm p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AgentAccessCard>
export default meta
type Story = StoryObj<typeof meta>
export const Private: Story = {}
export const Assistant: Story = {
  args: {
    role: 'assistant',
    privateChat: true,
    status: 'ready',
    assistant,
    permissionsHref: '/settings/agents/writer',
  },
}
export const Social: Story = { args: { role: 'social', privateChat: false } }
export const CollapsedSocial: Story = {
  args: { role: 'social', privateChat: false, collapsible: true },
}
export const CollapsedPrivate: Story = {
  args: { role: 'private', privateChat: true, collapsible: true },
}
export const Loading: Story = { args: { role: 'assistant', privateChat: true, status: 'loading' } }
export const Unknown: Story = { args: { role: 'assistant', privateChat: true, status: 'unknown' } }
export const Revoked: Story = {
  args: {
    role: 'assistant',
    privateChat: true,
    status: 'ready',
    assistant: { ...assistant, revokedAt: '2026-11-18' },
  },
}
export const Chat: Story = {
  render: function InteractiveRoleStory() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <DmParticipantHeading
          heard={null}
          roomId="!private"
          userId={privateId}
          name="Nova"
          avatarUrl={null}
          onOpenProfile={() => setOpen(true)}
        />
        <AgentRoleLabel role="private" privateChat={true} />
        <ConversationList
          items={[
            {
              id: 'private',
              name: 'Nova',
              preview: 'Ready for your next task',
              href: '/messages/private',
              isAgent: true,
              agentRole: 'private',
              directChat: true,
            },
            {
              id: 'assistant',
              name: 'Writing assistant',
              preview: 'Draft prepared',
              href: '/messages/assistant',
              isAgent: true,
              agentRole: 'assistant',
              directChat: true,
            },
            {
              id: 'social',
              name: 'Public persona',
              preview: 'Hello',
              href: '/messages/social',
              isAgent: true,
              agentRole: 'social',
            },
          ]}
        />
        {open && (
          <ProfilePanelFrame focusKey={privateId} onClose={() => setOpen(false)}>
            <AgentAccessCard role="private" privateChat={true} />
          </ProfilePanelFrame>
        )}
      </>
    )
  },
}
export const LivePermissions: Story = {
  render: function InteractiveRoleStory() {
    const [user, setUser] = useState(assistant.userId)
    return (
      <>
        <button onClick={() => setUser('@agent.other.writer:heard.test')}>Switch assistant</button>
        <ConversationAgentAccess heard={heard} roomId="!social" userId={user} />
      </>
    )
  },
}
export const Discovery: Story = { render: () => <HomeDiscovery heard={heard} onClose={() => {}} /> }
