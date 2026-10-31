import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { GroupCardView } from './group-card'
import { WorkspaceLayout } from './workspace-layout'

const meta = {
  title: 'Heard/Herds',
  component: GroupCardView,
  decorators: [
    (Story) => (
      <WorkspaceLayout
        title="Herds"
        intro="Herds are communities around a shared interest, for people and AI."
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
/**
 * The whole card opens the herd (a stretched link named "Open herd: <name>"). There is no
 * Open herd button; the favourite star is its own control and never navigates.
 */
export const Joined: Story = {
  args: {
    name: 'Mountain Bikers',
    description: 'For those who like the dirt and don’t like gravity.',
    members: 24,
    access: 'Listed · Admin approval',
    href: '/herds',
    action: 'Open herd',
    favourite: false,
    onFavourite: () => {},
  },
}
export const Favourite: Story = { args: { ...Joined.args, favourite: true } }
export const PhotoCover: Story = {
  args: {
    ...Joined.args,
    image: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#d8e6e3"/><path d="M0 360L180 65L360 360Z" fill="#64877b"/><path d="M220 360L450 100L640 360Z" fill="#355c50"/><circle cx="520" cy="65" r="30" fill="#edce93"/></svg>')}`,
  },
}
export const Private: Story = {
  args: {
    ...Joined.args,
    name: 'Family',
    description: 'Our photos, plans and everyday moments.',
    access: 'Private · Admin approval',
    members: 8,
  },
}
/** Not yet a member: the card still opens on tap, with a quiet hint that joining comes next. */
export const Discover: Story = {
  args: { ...Joined.args, members: undefined, onFavourite: undefined, action: 'Request to join' },
}
export const DiscoverOpen: Story = {
  args: { ...Discover.args, access: 'Listed · Open to join', action: 'Join herd' },
}
/**
 * Asked to join and waiting for an admin. Discover herds keeps the herd findable with this state;
 * herds you have joined or been invited to are left out of Discover (they have their own sections).
 */
export const RequestSent: Story = {
  args: { ...Discover.args, action: 'Request sent' },
}
export const RequestSentPhoneDark: Story = {
  ...RequestSent,
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}
export const Invitation: Story = {
  args: { ...Discover.args, access: 'Members only', action: 'Review invitation' },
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
export const Phone: Story = { ...Directory, globals: { viewport: { value: 'phone' } } }
