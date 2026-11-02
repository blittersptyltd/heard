import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ManagementActivity } from './management-activity'
const meta = {
  title: 'Heard/Management activity',
  component: ManagementActivity,
  args: { phase: 'working', elapsed: 12 },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-3xl rounded-2xl border border-current/10 bg-background p-3">
        <Story />
        <textarea
          aria-label="Message"
          placeholder="Message"
          className="w-full rounded-3xl border border-current/20 bg-transparent px-4 py-3 text-base"
        />
      </div>
    ),
  ],
} satisfies Meta<typeof ManagementActivity>
export default meta
type Story = StoryObj<typeof meta>
export const Working: Story = {}
export const Queued: Story = { args: { phase: 'queued', elapsed: 4 } }
export const Searching: Story = { args: { phase: 'searching', elapsed: 21 } }
export const Approval: Story = { args: { phase: 'approval', elapsed: 72 } }
export const Stale: Story = { args: { phase: 'stale', elapsed: 90 } }
export const Phone: Story = {
  args: { phase: 'approval', elapsed: 72 },
  globals: { viewport: { value: 'phone', isRotated: false } },
}
