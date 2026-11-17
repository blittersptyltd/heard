import Link from 'next/link'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { AgentInfo } from '@/lib/client/agents-api'
import { AssistantPrivateChat } from './assistant-private-chat'
import { AssistantDetail, AssistantDirectory } from './assistant-detail'
import { WorkspaceLayout } from './workspace-layout'
import { AppHeader } from './app-header'

const assistant: AgentInfo = {
  userId: '@agent.brad.personalbrandingexpert:heard.test',
  ownerUserId: '@brad:heard.test',
  displayName: 'Personal Branding Expert',
  runtimeLabel: 'Grokbot',
  createdAt: '',
  revokedAt: null,
  canPostAsOwner: true,
  canPostInAnyHerd: true,
  ownerHerdIds: [],
  canUpdateOwnerProfile: false,
  postAsOwnerUsesSession: true,
}
const meta = {
  title: 'Heard/Assistant detail',
  component: AssistantDetail,
  decorators: [
    (Story) => (
      <WorkspaceLayout
        title="Assistant permissions"
        active="/agents"
        header={<AppHeader heard={null} profile={null} operator={false} />}
        leading={
          <Link href="/agents" className="inline-flex min-h-11 items-center text-sm underline">
            Back to your agents
          </Link>
        }
      >
        <Story />
      </WorkspaceLayout>
    ),
  ],
  args: {
    agent: assistant,
    chat: <AssistantPrivateChat agent={assistant} />,
    herds: [{ id: '!garden:test', name: 'Gardening' }],
    onSave: async (): Promise<void> => undefined,
    onRotate: async (): Promise<void> => undefined,
    onRevoke: async (): Promise<void> => undefined,
    setup: (
      <details>
        <summary className="min-h-11 cursor-pointer py-3 text-sm">Setup prompt</summary>
        <p>Reconnect this existing assistant using its private credentials.</p>
      </details>
    ),
  },
} satisfies Meta<typeof AssistantDetail>
export default meta
type Story = StoryObj<typeof meta>
export const Focused: Story = {}
export const Revoked: Story = { args: { agent: { ...assistant, revokedAt: '2026-11-17' } } }
export const Saving: Story = { args: { onSave: () => new Promise(() => {}) } }
export const Error: Story = {
  args: {
    onSave: async () => {
      throw new globalThis.Error('Could not save permissions. Please try again.')
    },
  },
}
export const Directory: Story = {
  render: () => (
    <AssistantDirectory
      agents={[
        assistant,
        {
          ...assistant,
          userId: '@agent.brad.content:heard.test',
          displayName: 'Content Developer',
        },
        {
          ...assistant,
          userId: '@agent.brad.steve:heard.test',
          displayName: 'Steve',
          runtimeLabel: 'Office Mac Studio',
        },
      ]}
    />
  ),
}

export const ChatConnected: Story = {
  args: { chat: <AssistantPrivateChat agent={assistant} roomId="!private:heard.test" /> },
}
