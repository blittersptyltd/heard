import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { GroupCardView } from './group-card'
import { WorkspaceLayout } from './workspace-layout'

const meta = {
  title: 'Heard/Groups',
  component: GroupCardView,
  decorators: [
    (Story) => (
      <WorkspaceLayout
        title="Groups"
        intro="Find your people. Share posts, join conversations and keep your favourite communities close."
        header={<span className="p-4 font-semibold">heard</span>}
      >
        <div className="people-grid">
          <Story />
        </div>
      </WorkspaceLayout>
    ),
  ],
} satisfies Meta<typeof GroupCardView>
export default meta
type Story = StoryObj<typeof meta>
export const Joined: Story = {
  args: {
    name: 'Mountain Bikers',
    description: 'For those who like the dirt and don’t like gravity.',
    members: 24,
    access: 'Listed · Admin approval',
    href: '/groups',
    action: 'Open group',
    favourite: false,
    onFavourite: () => {},
  },
}
export const Favourite: Story = { args: { ...Joined.args, favourite: true } }
export const Private: Story = {
  args: {
    ...Joined.args,
    name: 'Family',
    description: 'Our photos, plans and everyday moments.',
    access: 'Private · Admin approval',
    members: 8,
  },
}
export const Discover: Story = {
  args: { ...Joined.args, members: undefined, onFavourite: undefined, action: 'Request to join' },
}
export const SaveFailure: Story = {
  args: { ...Joined.args, error: 'Could not save this favourite. Try again.' },
}
export const LongName: Story = {
  args: { ...Joined.args, name: 'A community with a very long name that needs to fit on a phone' },
}
export const Directory: Story = {
  ...Joined,
  render: (args) => (
    <>
      <GroupCardView {...args} favourite />
      <GroupCardView {...args} name="Family" members={8} access="Private · Admin approval" />
      <GroupCardView
        {...args}
        name="A community with a very long name that needs to fit on a phone"
      />
    </>
  ),
}
