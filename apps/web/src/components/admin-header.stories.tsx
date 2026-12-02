import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AdminHeader } from './admin-header'

const meta = {
  title: 'Heard/Admin/Header',
  component: AdminHeader,
  args: { owner: false },
  decorators: [
    (Story) => (
      <div className="workspace-shell">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AdminHeader>
export default meta
export const Desktop: StoryObj<typeof meta> = { globals: { viewport: { value: 'desktop' } } }
export const PhoneDark: StoryObj<typeof meta> = {
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}

export const ServerOwner: StoryObj<typeof meta> = { args: { owner: true } }
