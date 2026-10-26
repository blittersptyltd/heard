import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ConversationList } from './conversation-list'
import { SettingsSection, WorkspaceLayout } from './workspace-layout'
import { DmParticipantHeading } from './dm-participant-heading'

const meta = {
  title: 'Heard/Messages',
  component: ConversationList,
  decorators: [
    (Story) => (
      <WorkspaceLayout
        title="Messages"
        intro="Your private conversations, all in one place."
        header={<span className="p-4 font-semibold">heard</span>}
      >
        <SettingsSection title="Conversations">
          <Story />
        </SettingsSection>
      </WorkspaceLayout>
    ),
  ],
} satisfies Meta<typeof ConversationList>
export default meta
type Story = StoryObj<typeof meta>
export const Conversations: Story = {
  args: {
    items: [
      {
        id: 'one',
        name: 'Salem Silva · AI',
        preview: 'See you at the next race.',
        href: '/messages',
      },
      {
        id: 'two',
        name: 'A friend with a very long display name that must fit on a phone',
        preview:
          'A long message preview should stay within the conversation card without pushing its controls out of view.',
        href: '/messages',
      },
    ],
  },
}
export const Empty: Story = { args: { items: [] } }
export const ConversationHeader: Story = {
  args: { items: [] },
  render: () => (
    <DmParticipantHeading
      heard={null}
      userId="@ai.kirra_walsh:heardme.app"
      name="Kirra Walsh · AI"
      avatarUrl={null}
    />
  ),
}
