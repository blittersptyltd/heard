import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { AgentIdentitySettings } from './agent-identity-settings'
import { YourAgentsList } from './your-agents'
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
function IdentitiesFixture({
  initial = false,
  fail = false,
  unavailable = false,
}: {
  initial?: boolean
  fail?: boolean
  unavailable?: boolean
}) {
  const [linked, setLinked] = useState(initial)
  const [chat, setChat] = useState('')
  const settings = (
    <AgentIdentitySettings
      name="Nova Cane"
      directUserId={direct}
      owner={owner}
      socialUserId={linked ? social : undefined}
      choices={unavailable ? [] : [{ userId: social, name: 'Nova Cane' }]}
      onLink={async (id) => {
        if (fail) throw new Error('Could not save the link. Try again.')
        setLinked(!!id)
      }}
      onSocialChat={async () => {
        setChat('Social Chat opened; Direct Chat history unchanged')
      }}
    />
  )
  return (
    <div className="mx-auto max-w-3xl p-4">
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
            identities: settings,
          },
          ...(!linked
            ? [
                {
                  id: social,
                  name: 'Nova Cane public identity',
                  purpose: 'AI Persona · Social Chat' as const,
                  computer: 'Office Mac Studio',
                  href: '/u/ai.nova',
                  action: 'Public profile',
                },
              ]
            : []),
        ]}
      />
      <p role="status">{chat}</p>
    </div>
  )
}
const meta = {
  title: 'Heard/Linked agent identities',
  component: AgentIdentitySettings,
  args: {
    name: 'Nova Cane',
    directUserId: direct,
    owner,
    choices: [],
    onLink: async () => {},
    onSocialChat: async () => {},
  },
} satisfies Meta<typeof AgentIdentitySettings>
export default meta
type Story = StoryObj<typeof meta>
export const Link: Story = { render: () => <IdentitiesFixture /> }
export const Linked: Story = { render: () => <IdentitiesFixture initial /> }
export const Failure: Story = { render: () => <IdentitiesFixture fail /> }
export const Unavailable: Story = { render: () => <IdentitiesFixture initial unavailable /> }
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
