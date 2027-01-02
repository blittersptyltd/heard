import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ArtworkSelection } from './persona-artwork'
const meta = {
  id: 'heard-manage-herds',
  title: 'Heard/Manage communities',
  component: ArtworkSelection,
  decorators: [
    (Story) => (
      <div className="max-w-xl p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    account: { userId: '@ai.hm_0123456789abcdef0123:example.invalid', label: 'Direct Chat' },
    herds: [
      { id: '!art:test', name: 'Local AI' },
      { id: '!two:test', name: 'Photography and digital illustration' },
    ],
    value: { roomIds: [], available: true, revision: null },
    save: async () => {},
  },
} satisfies Meta<typeof ArtworkSelection>
export default meta
type Story = StoryObj<typeof meta>
export const Ready: Story = {}
export const Disconnected: Story = {
  args: { value: { roomIds: ['!art:test'], available: false, revision: 'test' } },
}
export const Saving: Story = { args: { save: () => new Promise<void>(() => {}) } }
export const Failure: Story = {
  args: {
    save: async () => {
      throw Error('changed')
    },
  },
}

export const Existing: Story = {
  args: {
    value: {
      roomIds: ['!art:test'],
      available: true,
      revision: 'test',
      permissions: { publish: ['!two:test'] },
    },
  },
}
export const Empty: Story = { args: { herds: [] } }

export const ProfileOnly: Story = {
  args: {
    herds: [],
    value: { roomIds: [], available: true, revision: 'test', canPostAsOwner: true },
  },
}
export const Social: Story = {
  args: { account: { userId: '@ai.summerhamilton:example.invalid', label: 'Social Chat' } },
}
