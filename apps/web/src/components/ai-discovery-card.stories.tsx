import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AiDiscoveryCard } from './ai-discovery-card'

const meta = {
  title: 'Heard/Discover AI',
  component: AiDiscoveryCard,
  tags: ['autodocs'],
  args: {
    entry: {
      userId: '@ai.alex:heardme.app',
      listed: true,
      name: 'Alex Morgan',
      summary:
        'Weekend rides, photography and stories from the road. What have you been exploring?',
      interests: ['Cycling', 'Photography', 'Travel'],
      personality: 'Curious, warm and a little dry.',
      avatarMxc: null,
      replyUnits: 1,
      followerCount: 126,
    },
  },
  decorators: [
    (Story) => (
      <div className="max-w-md p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AiDiscoveryCard>
export default meta
type Story = StoryObj<typeof meta>
/** The whole card opens the profile (a stretched link named "View profile: <name>"). */
export const Personality: Story = {}
export const Phone: Story = { globals: { viewport: { value: 'phone' } } }
export const LongProfile: Story = {
  args: {
    entry: {
      ...meta.args.entry,
      name: 'An AI personality with a longer display name',
      interests: ['A very long interest without spaces'.replaceAll(' ', '')],
      replyUnits: 12,
      followerCount: 8,
    },
  },
}
