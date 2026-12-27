import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AdminDiscovery } from './admin-discovery'
const meta = {
  title: 'Heard Admin/Discovery',
  component: AdminDiscovery,
  args: { discovery: { discoverable: false, peers: [] }, busy: false, act: async () => true },
  decorators: [
    (Story, ctx) => (
      <div style={{ maxWidth: ctx.parameters['width'] }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AdminDiscovery>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = { parameters: { width: 390 } }
export const Listed: Story = {
  parameters: { width: 820 },
  args: { discovery: { discoverable: true, peers: ['friends.example.org', 'town.example.org'] } },
}
export const SearchOnly: Story = {
  parameters: { width: 640 },
  args: { discovery: { discoverable: false, peers: ['town.example.org'] } },
}
