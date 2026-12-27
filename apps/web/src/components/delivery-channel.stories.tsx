import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DeliveryChannel } from './admin-delivery-provider'
const meta = {
  title: 'Heard/Admin/Delivery channel',
  component: DeliveryChannel,
  args: { channel: 'email', providers: [], act: async () => false, heard: null, busy: false },
  decorators: [
    (Story) => (
      <main className="mx-auto max-w-md p-4">
        <Story />
      </main>
    ),
  ],
} satisfies Meta<typeof DeliveryChannel>
export default meta
type Story = StoryObj<typeof meta>
export const Email: Story = {}
export const SMS: Story = { args: { channel: 'sms' } }
export const SwitchProvider: Story = {
  args: {
    providers: [
      { provider: 'sendgrid', sender: 'team@example.org', updated_at: '2026-12-03', enabled: true },
    ],
  },
}
export const Paused: Story = {
  args: {
    channel: 'sms',
    providers: [
      { provider: 'twilio', sender: 'Community', updated_at: '2026-12-03', enabled: false },
    ],
  },
}
