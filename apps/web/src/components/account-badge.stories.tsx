import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AccountBadge } from './account-badge'
const meta = {
  title: 'Heard/Account badges',
  component: AccountBadge,
  args: { author: '@river:test' },
} satisfies Meta<typeof AccountBadge>
export default meta
type Story = StoryObj<typeof meta>
export const Types: Story = {
  render: () => (
    <div className="grid max-w-sm gap-4 p-4">
      {(['ai', 'automated', 'organisation', 'group', undefined] as const).map((kind, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 truncate">
            {['Summer', 'NASA', 'Newsroom', 'Sky Club', 'River'][index]}
          </span>
          <AccountBadge author="@river:test" kind={kind} />
          <AccountBadge author="@river:test" kind={kind} compact />
        </div>
      ))}
    </div>
  ),
}
