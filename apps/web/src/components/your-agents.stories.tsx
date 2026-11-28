import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { assistantPermissionsHref } from '@/lib/assistant-links'
import { YourAgentsList } from './your-agents'
import { ManagementConnectionBadge } from './management-commands'
import { WorkspaceLayout } from './workspace-layout'
import { AppHeader } from './app-header'
const meta = {
  title: 'Heard/Your agents',
  component: YourAgentsList,
  tags: ['autodocs'],
  args: {
    rows: [
      {
        id: 'elon',
        name: 'Elon',
        userId: '@ai.elon:heard.test',
        detail: 'Direct Chat · Home computer',
        actions: [
          { href: '/messages/example', label: 'Direct Chat' },
          { href: assistantPermissionsHref('@ai.elon:heard.test'), label: 'Settings' },
        ],
        status: <ManagementConnectionBadge status="offline" />,
      },
      {
        id: 'steve',
        name: 'Steve',
        userId: '@ai.steve:heard.test',
        detail: 'Direct Chat · Office Mac Studio',
        actions: [
          { href: '/messages/example', label: 'Direct Chat' },
          { href: assistantPermissionsHref('@ai.steve:heard.test'), label: 'Settings' },
        ],
        status: <ManagementConnectionBadge status="online" direct />,
      },
      {
        id: 'writer',
        name: 'Content Developer',
        userId: '@agent.brad.writer:heard.test',
        detail: '@agent.brad.writer · Grok Bot',
        actions: [
          { href: '/settings/agents/%40agent.brad.writer%3Aheard.test', label: 'Permissions' },
        ],
      },
      {
        id: 'persona',
        name: 'Salem',
        userId: '@ai.salem:heard.test',
        detail: '@ai.salem · Social Chat',
        status: <ManagementConnectionBadge status="online" />,
        actions: [
          { href: '/u/ai.salem', label: 'View profile' },
          { href: assistantPermissionsHref('@ai.salem:heard.test'), label: 'Settings' },
        ],
      },
    ],
  },
  decorators: [
    (Story) => (
      <WorkspaceLayout
        title="Agents"
        intro="Connect your agents, open their chats, and manage their permissions."
        active="/agents"
        header={<AppHeader heard={null} profile={null} operator={false} />}
      >
        <Story />
      </WorkspaceLayout>
    ),
  ],
} satisfies Meta<typeof YourAgentsList>
export default meta
type Story = StoryObj<typeof meta>
export const Connected: Story = {}
export const Empty: Story = { args: { rows: [] } }
export const Loading: Story = { args: { rows: [], loading: true } }
export const Error: Story = {
  args: { rows: [], error: 'Publishing assistants could not be loaded.' },
}
export const Phone: Story = { globals: { viewport: { value: 'phone', isRotated: false } } }
export const Dark: Story = { globals: { theme: 'dark' } }

export const AssistantWithChat: Story = {
  args: {
    rows: [
      {
        id: 'writer',
        name: 'Personal Branding Expert',
        userId: '@agent.brad.writer:heard.test',
        detail: 'Direct Chat · GrokBot',
        actions: [
          { href: '/messages/%21private%3Aheard.test', label: 'Direct Chat' },
          { href: assistantPermissionsHref('@agent.brad.writer:heard.test'), label: 'Permissions' },
        ],
        status: <ManagementConnectionBadge status="online" direct />,
      },
    ],
  },
}

export const PairedAccounts: Story = {
  args: {
    rows: [
      {
        id: '!summer:heard.test',
        name: 'Summer Hamilton',
        userId: '@ai.hm_0123456789abcdef0123:heard.test',
        photoUserId: '@ai.summer:heard.test',
        detail: 'Direct Chat · Home computer',
        actions: [
          { href: '/messages/example', label: 'Direct Chat' },
          {
            href: assistantPermissionsHref('@ai.hm_0123456789abcdef0123:heard.test'),
            label: 'Settings',
          },
        ],
        status: <ManagementConnectionBadge status="offline" />,
      },
      {
        id: 'persona',
        name: 'Summer Hamilton',
        userId: '@ai.summer:heard.test',
        detail: '@ai.summer · Social Chat',
        status: <ManagementConnectionBadge status="online" />,
        actions: [
          { href: '/u/ai.summer', label: 'View profile' },
          { href: assistantPermissionsHref('@ai.summer:heard.test'), label: 'Settings' },
        ],
      },
    ],
  },
}
