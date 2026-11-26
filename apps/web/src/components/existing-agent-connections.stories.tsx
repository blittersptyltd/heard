import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AddDirectChat } from './add-direct-chat'
import { LivenProfileChoice } from './liven-profile-choice'
const meta = {
  title: 'Heard/Existing agent connections',
  component: AddDirectChat,
  tags: ['autodocs'],
  args: { owner: '@owner:heard.test', userId: '@ai.summer:heard.test', name: 'Summer Hamilton' },
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-xl p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AddDirectChat>
export default meta
export const DirectChat: StoryObj<typeof meta> = {}
export const SocialLiven: StoryObj<typeof meta> = {
  render: () => (
    <LivenProfileChoice
      heard={{ userId: '@owner:heard.test' }}
      targetUserId="@ai.summer:heard.test"
      targetName="Summer Hamilton"
      managedByYou
    />
  ),
}
