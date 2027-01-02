import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DeviceVerification } from './device-verification'

const meta = {
  title: 'Heard/Device verification',
  component: DeviceVerification,
  args: { notice: null, onSkip: () => {}, onRetry: () => {} },
} satisfies Meta<typeof DeviceVerification>
export default meta
type Story = StoryObj<typeof meta>
export const OnlyDevice: Story = { args: { step: 'none' } }
export const Inactive: Story = { args: { step: 'inactive' } }
export const Offline: Story = { args: { step: 'unknown' } }
export const Waiting: Story = { args: { step: 'waiting', notice: 'A sign-in alert was sent.' } }
export const TimedOut: Story = { args: { step: 'timeout' } }

export const OnePhone: Story = { args: { step: 'none', onUnlock: () => {} } }
export const ChooseMethod: Story = { args: { step: 'available', onUnlock: () => {} } }
export const Cancelled: Story = {
  args: {
    step: 'available',
    onUnlock: () => {},
    error:
      'Couldn’t unlock your messages. Try the passkey you set up for Heard or choose another method.',
  },
}
