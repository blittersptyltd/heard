import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { ProfileHoverLink } from './profile-hover-link'

const heard = {
  matrix: {
    getProfileInfo: async () => ({ displayname: 'Salem Silva', avatar_url: undefined }),
  },
} as unknown as HeardClient

const meta = {
  title: 'Heard/Profile hover link',
  component: ProfileHoverLink,
  decorators: [
    (Story) => (
      <div className="min-h-64 bg-white p-20 text-gray-950 dark:bg-gray-950 dark:text-white">
        <p>
          <Story /> shared a photo.
        </p>
      </div>
    ),
  ],
  args: {
    heard,
    userId: '@ai.salem_silva:heardme.app',
    className: 'font-medium underline underline-offset-2',
  },
} satisfies Meta<typeof ProfileHoverLink>

export default meta
type Story = StoryObj<typeof meta>

export const CommentAuthor: Story = {}
export const Phone: Story = {
  globals: { viewport: { value: 'phone' } },
}
