import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DeviceApprovalDialog } from './device-approval-banner'

const meta = {
  title: 'Heard/Login approval',
  component: DeviceApprovalDialog,
  args: {
    request: {
      deviceId: 'YbYVPZoXaU',
      displayName: 'Heard web on a new laptop',
      ts: Date.now(),
      expiresAt: Date.now() + 600_000,
    },
    onApprove: () => undefined,
    onIgnore: () => undefined,
  },
} satisfies Meta<typeof DeviceApprovalDialog>
export default meta
type Story = StoryObj<typeof meta>
export const Phone: Story = { globals: { viewport: { value: 'phone', isRotated: false } } }
export const Desktop: Story = {}
export const Approving: Story = { args: { busy: true } }
export const Failure: Story = {
  args: { error: 'Could not approve. Check your connection and try again.' },
}
export const Dark: Story = { globals: { theme: 'dark' } }
export const LongName: Story = {
  args: {
    request: {
      ...meta.args.request,
      displayName: 'A very long device name '.repeat(10),
      deviceId: 'A'.repeat(200),
    },
  },
  ...Phone,
}
