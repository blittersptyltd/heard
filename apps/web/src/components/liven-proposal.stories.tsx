import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { LivenAccessPanel } from './liven-proposal'
const meta = {
  title: 'Heard/Settings/Liven access',
  component: LivenAccessPanel,
  args: {
    connected: true,
    pending: true,
    ready: true,
    busy: false,
    error: '',
    onReview: () => {},
    onRemove: () => {},
  },
} satisfies Meta<typeof LivenAccessPanel>
export default meta
type Story = StoryObj<typeof meta>
export const PendingReview: Story = {}
export const NoSuggestion: Story = { args: { pending: false } }
export const Unavailable: Story = {
  args: { connected: false, error: 'Could not load connected apps.' },
}
