import { LivenConnectionStatus } from './liven-connection-status'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import {
  LivenAccountCard,
  LivenAgentPanel,
  LivenCharacterPicker,
  LivenAgentSettings,
  LivenLoadingCard,
} from './liven-account-settings'
const meta = {
  title: 'Heard/Settings/Liven account',
  component: LivenAccountCard,
  args: { account: { connected: false }, busy: false, act: () => {} },
} satisfies Meta<typeof LivenAccountCard>
export default meta
type Story = StoryObj<typeof meta>
const link = {
  character_id: 'summer',
  agent_id: '@ai.summer:example.test',
  mode: 'compact' as const,
  sync_profile: false,
  last_read: null,
  chats: [
    { agent_id: '@ai.summer:example.test', chat: 'original' as const },
    { agent_id: '@ai.hm_0123456789abcdef0123:example.test', chat: 'direct' as const },
  ],
}
const account = {
  connected: true as const,
  production: true,
  id: 'f8e58385-6385-4fc9-8e56-99185a20722e',
  account: 'owner@example.test',
  characters: [
    { id: 'summer', name: 'Summer Hamilton' },
    { id: 'nova', name: 'Nova' },
  ],
  links: [link],
  agents: [link.agent_id, '@ai.nova:example.test'],
}
export const Available: Story = {}
export const Connected: Story = { args: { account } }
export const Expired: Story = {
  args: { account: { ...account, expired: true, characters: [] } },
}
export const Compact: Story = {
  render: () => <LivenAgentPanel account={account} link={link} busy={false} act={() => {}} />,
}
export const OnDemand: Story = {
  render: () => (
    <LivenAgentPanel
      account={account}
      link={{ ...link, mode: 'on-demand' }}
      busy={false}
      act={() => {}}
    />
  ),
}

export const ChooseCharacter: Story = {
  render: () => (
    <LivenCharacterPicker
      account={account}
      agent="@ai.nova:example.test"
      busy={false}
      act={() => {}}
    />
  ),
}

export const AgentProfile: Story = {
  render: () => (
    <LivenAgentSettings
      social="@ai.nova:example.test"
      agents={['@ai.nova:example.test', '@ai.hm_0123456789abcdef0123:example.test']}
    />
  ),
  parameters: { docs: { disable: true } },
}

export const ReturningFromLiven: Story = { render: () => <LivenConnectionStatus /> }
export const ConnectionError: Story = {
  render: () => <LivenConnectionStatus error="Your connection request expired." />,
}
export const LoadingAgent: Story = { render: () => <LivenLoadingCard /> }
export const LinkingCharacter: Story = {
  render: () => (
    <LivenCharacterPicker
      account={account}
      agent="@ai.nova:example.test"
      busy={true}
      act={() => {}}
    />
  ),
}
