import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AdminAuthentication } from './admin-authentication'

const meta = {
  title: 'Heard/Admin/Authentication',
  component: AdminAuthentication,
  args: { adminSignIn: 'cloudflare' },
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-3xl space-y-4 p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AdminAuthentication>
export default meta
type Story = StoryObj<typeof meta>
export const NotConfigured: Story = { args: { configuration: { status: 'unconfigured' } } }
export const Incomplete: Story = { args: { configuration: { status: 'incomplete' } } }
export const Configured: Story = { args: { configuration: { status: 'configured' } } }

export const HeardOperator: Story = {
  args: { adminSignIn: 'heard', configuration: { status: 'unconfigured' } },
}
