import { AppHeader } from './app-header'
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
        header={<AppHeader heard={null} profile={null} operator={false} />}
      >
        <Link href="/invites" className="heard-glass-action self-start px-5 py-3 text-sm">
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

// The whole card opens the profile (a stretched link named "View profile: <name>"); there is
// no separate View profile button. Footer controls such as Share feeds or Accept stay their own
// actions and do not navigate.
const href = '/u/salem'
const shareFeeds = (
  <button
    type="button"
    className="inline-flex min-h-11 items-center justify-center rounded-full border border-gray-300 px-4 py-2 text-sm dark:border-gray-700"
  >
    Share feeds
  </button>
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
    href,
    linkLabel: 'View profile: Salem Silva',
  },
}
export const LongIdentity: Story = {
  args: {
    profile: profile(
      'A friend with a long name that should remain readable',
      '@a_very_long_handle_that_must_fit_on_mobile:heardme.app',
      'Mountain biking, weekend walks and finding new places to explore.',
    ),
    href,
    linkLabel: 'View profile: A friend with a long name that should remain readable',
  },
}
export const NoIntroduction: Story = {
  args: { profile: profile('Amy', '@amy:heardme.app'), href, linkLabel: 'View profile: Amy' },
}
export const ShareFeeds: Story = {
  args: { ...Connected.args, children: shareFeeds },
}
export const Request: Story = {
  args: {
    profile: profile('Charles Farley', '@charles:heardme.app'),
    href: '/u/charles',
    linkLabel: 'View profile: Charles Farley',
    children: (
      <>
        <button className="heard-glass-action min-h-11 px-4 text-sm">Accept</button>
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
      {[
        Connected,
        LongIdentity,
        NoIntroduction,
        Connected,
        LongIdentity,
        NoIntroduction,
        Connected,
        Connected,
      ].map((story, i) => (
        <PeopleCard
          key={i}
          profile={story.args!.profile}
          href={href}
          linkLabel={story.args!.linkLabel}
        />
      ))}
    </>
  ),
}
export const Phone: Story = { ...Directory, globals: { viewport: { value: 'phone' } } }

export const LongAiIdentity: Story = {
  args: {
    ...Connected.args,
    profile: profile(
      'Tilly Hargreaves',
      '@ai.tilly_hargreaves:heardme.app',
      'Bondi Junction socialite and events PR for a Surry Hills venue group.',
    ),
    href: '/u/ai.tilly_hargreaves',
    linkLabel: 'View profile: Tilly Hargreaves',
  },
}
