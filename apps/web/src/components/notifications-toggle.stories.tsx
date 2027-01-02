import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { NotificationSettings } from './notifications-toggle'
import { DEFAULT_PUSH_PREFERENCES } from '@/lib/push-preferences'

const meta = {
  title: 'Settings/Notifications',
  component: NotificationSettings,
  args: {
    state: 'on',
    preferences: DEFAULT_PUSH_PREFERENCES,
    onToggle: () => {},
    onChange: () => {},
  },
} satisfies Meta<typeof NotificationSettings>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Phone: Story = { parameters: { viewport: { defaultViewport: 'mobile1' } } }
export const ReactionsOnly: Story = {
  args: { preferences: { dms: false, comments: false, likes: true } },
}
export const AllCategories: Story = {
  args: { preferences: { dms: true, comments: true, likes: true } },
}
export const Disabled: Story = { args: { state: 'off' } }
export const Loading: Story = { args: { loading: true } }
export const Saving: Story = { args: { busy: true } }
export const Blocked: Story = { args: { state: 'denied' } }
export const InstallOnPhone: Story = { args: { state: 'unsupported' } }
export const Error: Story = {
  args: { error: 'Could not save notification preferences. Try again.' },
}
