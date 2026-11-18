import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { AgentIdentitySettings } from './agent-identity-settings'
import { YourAgentsList } from './your-agents'
import { AgentsViews, type AgentsView } from './agents-views'
import { AgentSetup } from './agent-setup'
import { ConversationList } from './conversation-list'
import { DmParticipantHeading } from './dm-participant-heading'
import { ManagementConnectionBadge } from './management-commands'
const direct = '@ai.hm_cddafebcbabb0f8c0614:heard.test',
  social = '@ai.nova:heard.test'
const owner = '@owner:heard.test'
const directRoom = {
  roomId: '!direct:heard.test',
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
  getMembers: () => [
    { userId: owner, membership: 'join' },
    { userId: direct, membership: 'join' },
  ],
}
const heard = {
  userId: owner,
  matrix: {
    getUserId: () => owner,
    getRooms: () => [directRoom],
    getProfileInfo: async () => ({ displayname: 'Nova Cane' }),
    getAccountData: () => undefined,
  },
} as unknown as HeardClient
function IdentitiesFixture({ view = 'agents' }: { view?: AgentsView }) {
  return (
    <div className="mx-auto max-w-3xl p-4">
      <AgentsViews
        view={view}
        agents={
          <YourAgentsList
            rows={[
              {
                id: direct,
                name: 'Nova Cane',
                purpose: 'AI Agent · Direct Chat',
                computer: 'Office Mac Studio',
                href: '/messages/%21direct%3Aheard.test',
                action: 'Direct Chat',
                status: <ManagementConnectionBadge status="online" />,
                identities: (
                  <AgentIdentitySettings name="Nova Cane" directUserId={direct} owner={owner} />
                ),
              },
              {
                id: social,
                name: 'Nova Cane',
                purpose: 'AI Persona · Social Chat',
                computer: 'Office Mac Studio',
                href: '/u/ai.nova',
                action: 'View profile',
              },
            ]}
          />
        }
        connect={
          <AgentSetup
            kind="chat"
            prompt="Connect this harness to Direct Chat."
            copied={false}
            signedIn
            onKindChange={() => {}}
            onCopy={() => {}}
          />
        }
      />
    </div>
  )
}
const meta = {
  title: 'Heard/Linked agent identities',
  component: AgentIdentitySettings,
  args: { name: 'Nova Cane', directUserId: direct, owner },
} satisfies Meta<typeof AgentIdentitySettings>
export default meta
type Story = StoryObj<typeof meta>
export const List: Story = { render: () => <IdentitiesFixture /> }
export const Connect: Story = { render: () => <IdentitiesFixture view="connect" /> }
export const Chats: Story = {
  render: () => (
    <div className="max-w-sm p-4">
      <ConversationList
        heard={null}
        items={[
          {
            id: 'direct',
            name: 'Nova Cane',
            agentRole: 'private',
            directChat: true,
            preview: 'Create a post for tomorrow.',
            href: '/messages/%21direct%3Aheard.test',
          },
          {
            id: 'social',
            name: 'Nova Cane',
            agentRole: 'social',
            directChat: false,
            preview: 'How was your day?',
            href: '/messages/%21social%3Aheard.test',
          },
        ]}
        selectedId="direct"
      />
    </div>
  ),
}
export const Heading: Story = {
  render: () => (
    <div className="p-4">
      <DmParticipantHeading
        heard={heard}
        roomId="!direct:heard.test"
        userId={direct}
        name="Nova Cane"
        avatarUrl={null}
        onShowAiNotice={() => {}}
        onOpenProfile={() => {}}
        connectionStatus={<ManagementConnectionBadge status="online" />}
      />
    </div>
  ),
}
