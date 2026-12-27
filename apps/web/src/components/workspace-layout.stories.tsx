import { userEvent, within } from 'storybook/test'
import { HostYourOwn, hostingIntro } from './host-your-own'
import { AccountSecuritySettings } from './account-security-settings'
import { SessionConnectionError } from './session-connection-error'
import { AppHeader } from './app-header'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { WorkspaceLayout, SettingsSection } from './workspace-layout'
import { Field, PrimaryButton, FormError } from './auth-form'
import { DeveloperResources } from './developer-resources'
import { AppearanceSelector } from './appearance'
import { ShareLink } from './share-link'
import { NotificationSettings } from './notifications-toggle'
import { DEFAULT_PUSH_PREFERENCES } from '@/lib/push-preferences'

const header = <AppHeader heard={null} profile={null} operator={false} />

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

/**
 * The Settings overview. The left nav (a scrolling row on phones) is the only navigation between
 * Settings pages; the overview holds preferences that have no page of their own, with no cards
 * repeating the nav.
 */
export const Overview: Story = {
  args: {
    children: (
      <div className="space-y-6">
        <SettingsSection
          title="Appearance"
          layout="split"
          description="Choose how Heard looks on this device."
        >
          <AppearanceSelector compact hideLegend />
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Auto follows your device. Your choice is saved in this browser.
          </p>
        </SettingsSection>
        <SettingsSection
          title="Profile visibility"
          layout="split"
          description="Choose who can discover your public posts."
        >
          <label className="flex min-h-11 items-start gap-3">
            <input type="checkbox" className="mt-1 h-5 w-5" />
            <span>
              <span className="block font-medium">Public profile</span>
              <span className="block text-sm text-gray-500 dark:text-gray-400">
                Off. Only connections can read your posts.
              </span>
            </span>
          </label>
        </SettingsSection>
        <SettingsSection
          title="Your account"
          layout="split"
          description="Signed in as @alex. Share your profile link so people can connect with you."
        >
          <ShareLink url="https://heardme.app/u/alex" />
          <button type="button" className="settings-button self-start">
            Sign out
          </button>
        </SettingsSection>
        <DeveloperResources />
      </div>
    ),
  },
}
export const ConnectionFailed: Story = {
  args: { children: <SessionConnectionError message="Could not connect. Try again shortly." /> },
}

export const Profile: Story = {
  args: {
    title: 'Profile',
    active: '/settings/profile',
    children: (
      <SettingsSection
        title="Your introduction"
        layout="split"
        description="Tell your people a little about yourself."
      >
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
                <span className="settings-status">Verified</span>
                {index > 0 && <button className="settings-button settings-danger">Sign out</button>}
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
export const PhoneDark: Story = {
  ...Overview,
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}

export const Security: Story = {
  args: {
    title: 'Account security',
    active: '/security',
    intro: 'Manage how you sign in and recover your account.',
    children: (
      <AccountSecuritySettings
        summary={{
          email: 'alex@example.org',
          phone: null,
          smsEnabled: false,
          totpEnabled: false,
          backupCodesRemaining: 0,
        }}
        refresh={() => undefined}
      />
    ),
  },
}
export const SecurityWithSms: Story = {
  ...Security,
  args: {
    ...Security.args,
    children: (
      <AccountSecuritySettings
        summary={{
          email: 'alex@example.org',
          phone: '+15550100123',
          smsEnabled: true,
          totpEnabled: false,
          backupCodesRemaining: 10,
        }}
        refresh={() => undefined}
      />
    ),
  },
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}
export const SecurityAfterTwoFactorLogin: Story = {
  ...Security,
  render: (args) => (
    <WorkspaceLayout {...args}>
      <AccountSecuritySettings
        summary={{
          confirmedUntil: Date.now() + 300_000,
          usualMethod: 'email',
          emailEnabled: true,
          email: 'alex@example.org',
          phone: '+15550100123',
          smsEnabled: true,
          totpEnabled: true,
          backupCodesRemaining: 10,
        }}
        refresh={() => undefined}
      />
    </WorkspaceLayout>
  ),
}
export const YourData: Story = {
  args: {
    title: 'Your data',
    active: '/settings/data',
    intro: 'Everything you can read, you can take with you. Everything about you, you can remove.',
    children: (
      <div className="settings-card-grid items-start">
        <SettingsSection
          title="Export your data"
          layout="split"
          description="Take your messages, posts, comments and photos with you."
        >
          <PrimaryButton>Export everything</PrimaryButton>
        </SettingsSection>
        <SettingsSection
          title="Delete account"
          layout="split"
          tone="danger"
          description="Export first if you want a copy. Deleting your account cannot be undone."
        >
          <Field
            label="Password"
            id="delete-password"
            type="password"
            value=""
            onChange={() => undefined}
          />
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" />I understand this cannot be undone.
          </label>
          <button className="rounded-lg border p-3">Delete my account</button>
        </SettingsSection>
      </div>
    ),
  },
}

export const NotificationPreferences: Story = {
  args: {
    title: 'Notifications',
    active: '/notifications',
    children: (
      <SettingsSection
        title="Push notifications"
        description="Choose which updates reach you and manage alerts on this device."
        layout="split"
      >
        <NotificationSettings
          state="off"
          preferences={DEFAULT_PUSH_PREFERENCES}
          loading={false}
          onToggle={() => undefined}
          onChange={() => undefined}
        />
      </SettingsSection>
    ),
  },
}

export const HostYourOwnDesktop: Story = {
  globals: { viewport: { value: 'desktop' }, theme: 'dark' },
  args: {
    title: 'Host your own',
    intro: hostingIntro,
    active: '/settings/host-your-own',
    children: <HostYourOwn />,
  },
}
export const HostYourOwnTablet: Story = {
  args: HostYourOwnDesktop.args,
  globals: { viewport: { value: 'tablet' } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('radio', { name: 'VPS' }))
  },
}
export const HostYourOwnPhone: Story = {
  args: HostYourOwnDesktop.args,
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('radio', { name: 'Local' }))
  },
}
