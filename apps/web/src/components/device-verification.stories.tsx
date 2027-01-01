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
