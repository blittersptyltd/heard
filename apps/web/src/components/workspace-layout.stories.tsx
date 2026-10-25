import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { WorkspaceLayout, SettingsSection } from './workspace-layout'
import { Field, PrimaryButton, FormError } from './auth-form'

const header = (
  <header className="app-header">
    <a href="/home" className="font-semibold text-xl">
      heard
    </a>
    <nav className="app-nav" aria-label="Main navigation">
      <a href="/home">Home</a>
      <a href="/notifications">Activity</a>
      <a href="/settings" aria-current="page">
        Settings
      </a>
    </nav>
  </header>
)
const meta = {
  title: 'Heard/Account workspace',
  component: WorkspaceLayout,
  tags: ['autodocs'],
  args: {
    title: 'Settings',
    intro: 'Your profile, preferences and account.',
    active: '/settings',
    header,
  },
} satisfies Meta<typeof WorkspaceLayout>
export default meta
type Story = StoryObj<typeof meta>

export const Overview: Story = {
  args: {
    children: (
      <div className="settings-card-grid">
        <SettingsSection title="Your profile" description="How your people see you.">
          <a href="/welcome" className="underline">
            Edit profile
          </a>
        </SettingsSection>
        <SettingsSection
          title="Devices"
          description="Manage the devices that can read your history."
        >
          <a href="/settings/devices" className="underline">
            View devices
          </a>
        </SettingsSection>
      </div>
    ),
  },
}
export const Profile: Story = {
  args: {
    title: 'Edit profile',
    active: '/welcome',
    children: (
      <SettingsSection title="Your introduction">
        <div className="workspace-form space-y-5">
          <Field label="Your name" id="name" value="Alex Morgan" onChange={() => undefined} />
          <label className="block">
            About me
            <textarea
              className="block w-full rounded-xl border p-3 mt-2"
              defaultValue="Weekend cyclist, photographer and coffee enthusiast."
            />
          </label>
          <PrimaryButton>Save profile</PrimaryButton>
        </div>
      </SettingsSection>
    ),
  },
}
export const Devices: Story = {
  args: {
    title: 'Your devices',
    active: '/settings/devices',
    children: (
      <SettingsSection title="Signed-in devices">
        <ul>
          {['iPhone · This device', 'iPad', 'Home computer with a longer device name'].map(
            (name, index) => (
              <li className="workspace-device-row" key={name}>
                <div>
                  <strong>{name}</strong>
                  <p className="text-sm opacity-70">Last active today</p>
                </div>
                <span>Verified</span>
                {index > 0 && <button className="underline">Sign out</button>}
              </li>
            ),
          )}
        </ul>
      </SettingsSection>
    ),
  },
}
export const Loading: Story = {
  args: {
    title: 'Your devices',
    active: '/settings/devices',
    children: <p role="status">Loading your devices…</p>,
  },
}
export const Empty: Story = {
  args: {
    title: 'Activity',
    active: undefined,
    children: (
      <SettingsSection
        title="You’re up to date"
        description="Comments, reactions and mentions will appear here."
      >
        <a href="/home" className="underline">
          Go to your feed
        </a>
      </SettingsSection>
    ),
  },
}
export const Error: Story = {
  args: {
    title: 'Your devices',
    active: '/settings/devices',
    children: <FormError message="Could not load devices. Please try again." />,
  },
}
export const Phone: Story = { ...Overview, globals: { viewport: { value: 'phone' } } }
export const Tablet: Story = { ...Devices, globals: { viewport: { value: 'tablet' } } }
export const DesktopDark: Story = {
  ...Overview,
  globals: { viewport: { value: 'desktop' }, theme: 'dark' },
}
