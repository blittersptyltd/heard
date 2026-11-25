import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ConnectionProgressStatus } from './connection-progress'
const meta = {
  title: 'People/Connection progress',
  component: ConnectionProgressStatus,
  decorators: [
    (Story) => (
      <div className="max-w-sm p-4">
        <h2 className="mb-2 font-semibold">Charles Farley</h2>
        <Story />
      </div>
    ),
  ],
  args: {
    progress: { status: 'connecting', failed: false, needsConfirmation: false },
    onRetry: () => {},
  },
} satisfies Meta<typeof ConnectionProgressStatus>
export default meta
type Story = StoryObj<typeof meta>
export const Connecting: Story = {}
export const RequestSent: Story = {
  args: { progress: { status: 'requested', failed: false, needsConfirmation: false } },
}
export const RetryAfterFailure: Story = {
  args: { progress: { status: 'connecting', failed: true, needsConfirmation: false } },
}
export const LegacyApproval: Story = {
  args: { progress: { status: 'connecting', failed: false, needsConfirmation: true } },
}
export const Retrying: Story = {
  args: { busy: true, progress: { status: 'connecting', failed: true, needsConfirmation: false } },
}
