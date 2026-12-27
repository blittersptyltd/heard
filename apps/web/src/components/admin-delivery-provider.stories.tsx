import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AdminDeliveryProvider } from './admin-delivery-provider'

const meta = {
  title: 'Heard/Admin/Delivery provider',
  component: AdminDeliveryProvider,
  args: { provider: 'resend', busy: false, heard: null, act: async () => false },
  decorators: [
    (Story) => (
      <main className="mx-auto max-w-md p-4">
        <Story />
      </main>
    ),
  ],
} satisfies Meta<typeof AdminDeliveryProvider>
export default meta
type Story = StoryObj<typeof meta>
export const Connected: Story = {
  args: {
    saved: {
      provider: 'resend',
      sender: 'hello@example.org',
      enabled: true,
      account_label: 'Community',
      updated_at: '2026-12-03',
    },
  },
}
export const SmsPaused: Story = {
  args: {
    provider: 'kudosity',
    saved: { provider: 'kudosity', sender: '', enabled: false, updated_at: '2026-12-03' },
  },
}
export const FirstSetup: Story = {}

export const OwnMailServer: Story = { args: { provider: 'smtp' } }
