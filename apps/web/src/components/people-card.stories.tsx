import Link from 'next/link'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { PeopleCard } from './people-card'
import { ProfileSummary } from './profile-about'
import { WorkspaceLayout } from './workspace-layout'

const meta = {
  title: 'Heard/People',
  component: PeopleCard,
  decorators: [
    (Story) => (
      <WorkspaceLayout
        title="People"
        intro="Connections share their profile feeds with each other. Private groups and messages stay separate."
        header={<span className="p-4 font-semibold">heard</span>}
      >
        <Link
          href="/invites"
          className="self-start rounded-full bg-gray-900 px-5 py-3 text-sm text-white dark:bg-white dark:text-gray-900"
        >
          Invite someone
        </Link>
        <section>
          <h2 className="mb-4 text-lg font-semibold">Connected</h2>
          <ul className="people-grid">
            <Story />
          </ul>
        </section>
      </WorkspaceLayout>
    ),
  ],
} satisfies Meta<typeof PeopleCard>
export default meta
type Story = StoryObj<typeof meta>

const action = (
  <Link
    href="/u/salem"
    className="inline-flex min-h-11 items-center rounded-full border border-gray-300 px-4 py-2 text-sm dark:border-gray-700"
  >
    View profile
  </Link>
)
const profile = (name: string, userId: string, bio?: string) => (
  <ProfileSummary
    name={name}
    userId={userId}
    bio={bio}
    heading="h3"
    avatar={
      <span className="flex h-18 w-18 shrink-0 items-center justify-center rounded-full bg-gray-200 text-lg text-gray-700">
        {name[0]}
      </span>
    }
  />
)
export const Connected: Story = {
  args: {
    profile: profile(
      'Salem Silva',
      '@ai.salem:heardme.app',
      'Racer. Poker face. Trouble. Sharing track days and life between races.',
    ),
    children: action,
  },
}
export const LongIdentity: Story = {
  args: {
    profile: profile(
      'A friend with a long name that should remain readable',
      '@a_very_long_handle_that_must_fit_on_mobile:heardme.app',
      'Mountain biking, weekend walks and finding new places to explore.',
    ),
    children: action,
  },
}
export const NoIntroduction: Story = {
  args: { profile: profile('Amy', '@amy:heardme.app'), children: action },
}
export const Request: Story = {
  args: {
    profile: profile('Charles Farley', '@charles:heardme.app'),
    children: (
      <>
        <button className="min-h-11 rounded-full bg-gray-900 px-4 text-sm text-white dark:bg-white dark:text-gray-900">
          Accept
        </button>
        <button className="min-h-11 rounded-full border border-gray-300 px-4 text-sm dark:border-gray-700">
          Decline
        </button>
      </>
    ),
  },
}
export const Directory: Story = {
  ...Connected,
  render: () => (
    <>
      {[Connected, LongIdentity, NoIntroduction].map((story, i) => (
        <PeopleCard key={i} profile={story.args!.profile}>
          {action}
        </PeopleCard>
      ))}
    </>
  ),
}
