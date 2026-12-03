import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { LivenIntegrationCard } from './liven-integration'

const meta = {
  title: 'Heard/Settings/Integrations',
  component: LivenIntegrationCard,
  args: { status: 'available', busy: false, error: '', onRemove: () => {} },
} satisfies Meta<typeof LivenIntegrationCard>
export default meta
type Story = StoryObj<typeof meta>
export const Available: Story = {}
export const AwaitingSuggestion: Story = { args: { status: 'authorized' } }
export const PendingReview: Story = { args: { status: 'pending' } }
export const Inactive: Story = { args: { status: 'inactive' } }
