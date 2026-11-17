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
        purpose: 'Private chat',
        computer: 'Home computer',
        profile: 'elon',
        href: '/messages/example',
        action: 'Open chat',
        status: <ManagementConnectionBadge status="offline" />,
      },
      {
        id: 'steve',
        name: 'Steve',
        purpose: 'Private chat',
        computer: 'Office Mac Studio',
        profile: 'default',
        href: '/messages/example',
        action: 'Open chat',
        status: <ManagementConnectionBadge status="online" />,
      },
      {
        id: 'writer',
        name: 'Content Developer',
        purpose: 'Publishing assistant',
        computer: 'Grok Bot',
        href: assistantPermissionsHref('@agent.brad.writer:heard.test'),
        action: 'Permissions',
      },
      {
        id: 'persona',
        name: 'Salem',
        purpose: 'AI persona',
        computer: 'Hermes',
        href: '/u/example',
        action: 'View profile',
      },
    ],
  },
  decorators: [
    (Story) => (
      <WorkspaceLayout
        title="Agents"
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
        purpose: 'Publishing assistant · Private chat',
        computer: 'GrokBot',
        href: '/messages/%21private%3Aheard.test',
        action: 'Open chat',
        secondary: {
          href: assistantPermissionsHref('@agent.brad.writer:heard.test'),
          label: 'Permissions',
        },
        status: <ManagementConnectionBadge status="online" />,
      },
    ],
  },
}
