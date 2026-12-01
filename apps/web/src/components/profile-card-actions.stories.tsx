import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ProfileCardActions } from './profile-card-actions'
import { ProfileSummary } from './profile-about'

const noop = () => {}

const meta = {
  title: 'Heard/Profile card actions',
  component: ProfileCardActions,
  decorators: [
    (Story, { parameters }) => (
      <div className="p-4" style={{ maxWidth: (parameters['cardWidth'] as number) ?? 390 }}>
        <div className="profile-tile !aspect-auto">
          <ProfileSummary
            name="Tilly Hargreaves"
            userId={parameters['agentProfile'] ? '@ai.tilly:heard.local' : '@tilly:heard.local'}
            avatar={<div aria-hidden className="h-20 w-20 shrink-0 rounded-full bg-gray-300" />}
          />
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    relation: 'connected',
    blocked: false,
    blockedBy: false,
    following: true,
    publicExists: true,
    busy: false,
    ready: true,
    onConnect: noop,
    onMessage: noop,
    onDisconnect: noop,
    onFollow: noop,
    onUnfollow: noop,
    onBlock: noop,
    onUnblock: noop,
    onReport: noop,
  },
} satisfies Meta<typeof ProfileCardActions>
export default meta
type Story = StoryObj<typeof meta>

/** Message is the only prominent button; Disconnect and Unfollow sit with Block and Report. */
export const ConnectedAndFollowing: Story = {
  args: {
    messageDescription: (
      <p className="text-sm text-gray-600 dark:text-gray-300">
        You are connected. You follow their public posts.
      </p>
    ),
  },
}
export const ManagedPersona: Story = {
  args: { agentSettingsHref: '/settings/agents/%40ai.tilly%3Aheard.local' },
  parameters: { agentProfile: true, cardWidth: 373 },
}
export const ConnectedAndFollowingPhone: Story = {
  parameters: { viewport: { defaultViewport: 'phone' } },
}
export const ConnectedAndFollowingNarrow: Story = {
  parameters: { cardWidth: 320, viewport: { defaultViewport: 'phone' } },
}
export const ConnectedNotFollowing: Story = { args: { following: false } }
export const NotConnected: Story = { args: { relation: 'none', following: false } }
export const NotConnectedFollowing: Story = { args: { relation: 'none' } }
export const ConnectBusy: Story = { args: { relation: 'none', busy: true } }
export const RequestSent: Story = { args: { relation: 'requested' } }
export const Blocked: Story = { args: { blocked: true, following: false } }
export const BlockedYou: Story = { args: { blockedBy: true, following: false } }
export const Busy: Story = { args: { busy: true } }
