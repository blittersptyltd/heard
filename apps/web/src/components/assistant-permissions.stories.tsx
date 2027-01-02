import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AssistantPermissions } from './assistant-permissions'
const meta = {
  title: 'Heard/Assistant permissions',
  component: AssistantPermissions,
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-5xl p-4">
        <h1 className="mb-5 text-2xl font-semibold">Assistant permissions</h1>
        <h2 className="font-medium">Personal Branding Expert</h2>
        <Story />
      </div>
    ),
  ],
  args: {
    value: {
      canPostAsOwner: false,
      canPostInAnyHerd: false,
      ownerHerdIds: [],
      canUpdateOwnerProfile: false,
    },
    herds: [
      { id: '!gardening:test', name: 'Gardening', canEditImage: true },
      { id: '!community:test', name: 'Local community and neighbourhood events' },
      { id: '!private:test', name: 'Private family community', unavailable: 'Encrypted community' },
    ],
    onSave: async (): Promise<void> => undefined,
  },
} satisfies Meta<typeof AssistantPermissions>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Empty: Story = { args: { herds: [] } }
export const Granted: Story = {
  args: {
    value: {
      canPostAsOwner: true,
      canPostInAnyHerd: false,
      ownerHerdIds: ['!gardening:test'],
      herdImageIds: ['!gardening:test', '!former:test'],
      canUpdateOwnerProfile: true,
    },
    usesSession: true,
  },
}
export const Saving: Story = { args: { onSave: () => new Promise(() => {}) } }
export const Error: Story = {
  args: {
    onSave: async () => {
      throw new globalThis.Error(
        'Open the community and accept its latest rules before granting access.',
      )
    },
  },
}

export const AnyHerd: Story = {
  name: 'Any Community',
  args: {
    value: {
      canPostAsOwner: false,
      canPostInAnyHerd: true,
      ownerHerdIds: [],
      canUpdateOwnerProfile: false,
    },
  },
}
