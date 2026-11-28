import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { PersonaSettingsOverview } from './persona-agent-settings'
import { ManagementConnectionBadge } from './management-commands'
import { Avatar } from './person'
import { ProfileSummary } from './profile-about'
import { SettingsShell } from './settings-shell'

const direct = '@ai.hm_0123456789abcdef0123:heard.test'
const name = 'Summer Hamilton'
const room = {
  userId: direct,
  name,
  roomId: '!summer:heard.test',
  feed: 'Off',
  computer: 'Office Mac Studio',
  profile: 'summer',
}
const social = { userId: '@ai.summer:heard.test', name, runtime: 'Hermes' }
const meta = {
  title: 'Heard/Persona agent settings',
  component: PersonaSettingsOverview,
  args: {
    group: { id: direct, name, rooms: [room], social },
    connection: () => <ManagementConnectionBadge status="online" direct />,
    socialPresence: 'online',
    renderProfile: (target) => (
      <ProfileSummary
        name={target.name}
        userId={target.userId}
        heading="h3"
        bio={target.userId === direct ? 'Private agent bio.' : 'Photographer living by the ocean.'}
        avatar={<Avatar heard={null} mxc={null} size={72} name={target.name} />}
      />
    ),
    owner: '@owner:heard.test',
  },
  decorators: [
    (Story) => (
      <SettingsShell
        heard={null}
        title="Summer Hamilton settings"
        active="/agents"
        closeHref="/agents"
      >
        <Story />
      </SettingsShell>
    ),
  ],
} satisfies Meta<typeof PersonaSettingsOverview>
export default meta
type Story = StoryObj<typeof meta>
export const Linked: Story = {
  args: { grouping: <button className="settings-button">Unlink accounts</button> },
}
export const PrivateOnly: Story = {
  args: { group: { id: direct, name, rooms: [room], social: undefined } },
}
export const SocialOnly: Story = { args: { group: { id: social.userId, name, rooms: [], social } } }
