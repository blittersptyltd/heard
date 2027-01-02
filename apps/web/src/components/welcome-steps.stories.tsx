import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { InstallGuide, WelcomeFrame } from './welcome-steps'
import { NotificationSettings } from './notifications-toggle'
import { DEFAULT_PUSH_PREFERENCES } from '@/lib/push-preferences'

export default { title: 'Welcome/Setup guide' } satisfies Meta

export const Safari: StoryObj = {
  parameters: { viewport: { defaultViewport: 'mobile1' } },
  render: () => (
    <WelcomeFrame step="install">
      <InstallGuide ios installed={false} />
    </WelcomeFrame>
  ),
}
export const Tablet: StoryObj = {
  parameters: { viewport: { defaultViewport: 'tablet' } },
  render: () => (
    <WelcomeFrame step="install">
      <InstallGuide ios={false} installed={false} />
    </WelcomeFrame>
  ),
}
export const Notifications: StoryObj = {
  render: () => (
    <WelcomeFrame step="notifications">
      <NotificationSettings
        state="off"
        preferences={DEFAULT_PUSH_PREFERENCES}
        onChange={() => {}}
        onToggle={() => {}}
      />
    </WelcomeFrame>
  ),
}
