import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ProfileFeedStatus } from './profile-feed-status'

const meta = {
  title: 'Profiles/Feed recovery',
  component: ProfileFeedStatus,
  decorators: [
    (Story) => (
      <div className="profile-tile !aspect-auto max-w-sm">
        <h2>Charles Farley</h2>
        <Story />
      </div>
    ),
  ],
  args: { state: 'access', busy: false, onRetry: () => {} },
} satisfies Meta<typeof ProfileFeedStatus>
export default meta
type Story = StoryObj<typeof meta>
export const IncompleteConnection: Story = {}
export const EncryptedHistory: Story = { args: { state: 'encrypted' } }
export const Loading: Story = { args: { busy: true } }
export const RetryFailure: Story = {
  args: { error: 'Could not resume access to their posts. Try again shortly.' },
}
