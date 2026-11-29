import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { AgentIdentitySettings } from './agent-identity-settings'
import { YourAgentsList } from './your-agents'
import { ConversationList } from './conversation-list'
import { DmParticipantHeading } from './dm-participant-heading'
import { ManagementConnectionBadge, SocialConnection } from './management-commands'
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
    getSyncState: () => 'SYNCING',
    getUser: () => ({ events: { presence: { getContent: () => ({ presence: 'online' }) } } }),
    on: () => {},
    off: () => {},
    getRooms: () => [directRoom],
    getProfileInfo: async () => ({ displayname: 'Nova Cane' }),
    getAccountData: () => undefined,
  },
} as unknown as HeardClient
function IdentitiesFixture({ connect = false }: { connect?: boolean }) {
  return (
    <div className="mx-auto max-w-3xl p-4">
      <YourAgentsList
        connect={connect}
        rows={[
          {
            id: direct,
            name: 'Nova Cane',
            userId: direct,
            detail: 'Direct Chat · Office Mac Studio',
            actions: [
              { href: '/messages/%21direct%3Aheard.test', label: 'Direct Chat' },
              { href: `/settings/agents/${encodeURIComponent(direct)}`, label: 'Settings' },
            ],
            status: <ManagementConnectionBadge status="online" list direct />,
          },
          {
            id: social,
            name: 'Nova Cane',
            userId: social,
            detail: '@ai.nova · Social Chat',
            status: <ManagementConnectionBadge status="online" list />,
            actions: [
              { href: '/u/ai.nova', label: 'View profile' },
              { href: `/settings/agents/${encodeURIComponent(social)}`, label: 'Settings' },
            ],
          },
        ]}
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
export const PublicPersonaSetup: Story = {}
export const List: Story = { render: () => <IdentitiesFixture /> }
export const Connect: Story = { render: () => <IdentitiesFixture connect /> }
export const Chats: Story = {
  render: () => (
    <div className="max-w-sm p-4">
      <ConversationList
        heard={heard}
        items={[
          {
            id: 'direct',
            userId: direct,
            name: 'Nova Cane',
            agentRole: 'private',
            directChat: true,
            preview: 'Create a post for tomorrow.',
            href: '/messages/%21direct%3Aheard.test',
          },
          {
            id: 'social',
            userId: social,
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
        connectionStatus={<ManagementConnectionBadge status="online" direct />}
      />
    </div>
  ),
}

export const SocialHeading: Story = {
  render: () => (
    <DmParticipantHeading
      heard={heard}
      roomId="!social:heard.test"
      userId={social}
      name="Nova Cane"
      avatarUrl={null}
      onShowAiNotice={() => {}}
      onOpenProfile={() => {}}
      connectionStatus={<SocialConnection heard={heard} userId={social} />}
    />
  ),
}
