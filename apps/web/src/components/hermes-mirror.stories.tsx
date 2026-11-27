import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { HermesLiveReply } from './hermes-mirror'
import { ChatMessageRow } from './room-chat'
const meta = {
  title: 'Heard/Hermes mirror',
  component: HermesLiveReply,
  args: {
    live: {
      text: 'I have the same conversation here. **The latest changes** are coming through as I work.',
      phase: 'replying',
    },
  },
  decorators: [
    (Story) => (
      <ol className="chat-messages mx-auto w-full max-w-3xl p-4">
        <ChatMessageRow mine={true}>Can you continue where we left off on Desktop?</ChatMessageRow>
        <ChatMessageRow mine={false}>
          <Story />
        </ChatMessageRow>
      </ol>
    ),
  ],
} satisfies Meta<typeof HermesLiveReply>
export default meta
type Story = StoryObj<typeof meta>
export const Replying: Story = {}
export const Saving: Story = {
  args: {
    live: {
      text: 'Finished. This reply stays visible while its saved copy arrives.',
      phase: 'saving',
    },
  },
}
export const Working: Story = { args: { live: { text: '', phase: 'working' } } }
export const Tools: Story = { args: { live: { text: '', phase: 'tool' } } }
export const Approval: Story = {
  args: { live: { text: 'I need your approval before continuing.', phase: 'approval' } },
}
