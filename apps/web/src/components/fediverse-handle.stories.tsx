import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { FediverseHandle } from './fediverse-handle'
const meta = {
  title: 'Heard/Fediverse handle',
  component: FediverseHandle,
  args: { userId: '@alex:community.example.org', visibility: true },
  decorators: [
    (Story, context) => (
      <div className="p-4" style={{ maxWidth: context.parameters['width'] }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof FediverseHandle>
export default meta
type Story = StoryObj<typeof meta>
export const Public: Story = { parameters: { width: 720 } }
export const Private: Story = { args: { visibility: false }, parameters: { width: 390 } }
export const LongHandle: Story = {
  args: { userId: '@alexandra_ross:neighbourhood.community.example.org' },
  parameters: { width: 320 },
}
export const Visitor: Story = { args: { visibility: undefined }, parameters: { width: 440 } }
