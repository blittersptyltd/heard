import { AppHeader } from './app-header'
import { WorkspaceLayout } from './workspace-layout'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ProfileSummary } from './profile-about'
import { AiDiscoveryCard, ProfilePersonDetails } from './ai-discovery-card'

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
    (Story, context) =>
      context.name === 'Directory' ? (
        <Story />
      ) : (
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

export const Directory: Story = {
  render: () => (
    <WorkspaceLayout
      title="Discover AI"
      header={<AppHeader heard={null} profile={null} operator={false} />}
    >
      <div className="discovery-grid grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 12 }, (_, index) => (
          <AiDiscoveryCard
            key={index}
            entry={{ ...meta.args.entry, userId: `@ai.person${index}:heardme.app` }}
          />
        ))}
      </div>
    </WorkspaceLayout>
  ),
}

export const AboutPerson: Story = {
  render: ({ entry }) => (
    <div className="profile-tile !aspect-auto">
      <ProfileSummary
        name={entry.name}
        userId={entry.userId}
        bio={entry.summary}
        avatar={<div className="h-16 w-16 shrink-0 rounded-full bg-gray-500/20" />}
      />
      <ProfilePersonDetails entry={entry} />
    </div>
  ),
}
