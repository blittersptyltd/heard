import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import {
  ADMIN_SECTION,
  SETTINGS_SECTIONS,
  WorkspaceLayout,
  SettingsSection,
} from './workspace-layout'
import { Field, PrimaryButton, FormError } from './auth-form'
import { AppearanceSelector } from './appearance'
import { NotificationSettings } from './notifications-toggle'
import { DEFAULT_PUSH_PREFERENCES } from '@/lib/push-preferences'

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

/**
 * The Settings overview. The left nav (a scrolling row on phones) is the only navigation between
 * Settings pages; the overview holds preferences that have no page of their own, with no cards
 * repeating the nav.
 */
export const Overview: Story = {
  args: {
    children: (
      <div className="space-y-6">
        <AppearanceSelector />
        <label className="flex items-start gap-3 rounded-2xl border border-gray-200 p-5 dark:border-gray-800">
          <input type="checkbox" className="mt-1 h-5 w-5" />
          <span>
            <span className="block font-medium">Public profile</span>
            <span className="block text-sm text-gray-500 dark:text-gray-400">
              Off. Only connections can read your posts.
            </span>
          </span>
        </label>
        <NotificationSettings
          state="off"
          preferences={DEFAULT_PUSH_PREFERENCES}
          loading={false}
          onToggle={() => undefined}
          onChange={() => undefined}
        />
        <SettingsSection
          title="Your account"
          description="Signed in as @alex:heardme.app. Share your profile link so people can connect with you."
        >
          <button
            type="button"
            className="min-h-11 rounded-full border border-gray-300 px-4 py-2 dark:border-gray-700"
          >
            Sign out
          </button>
        </SettingsSection>
      </div>
    ),
  },
}
/** heard operators also get heard admin in the Settings nav. */
export const OverviewOperator: Story = {
  args: {
    sections: [...SETTINGS_SECTIONS, ADMIN_SECTION],
    children: (
      <div className="space-y-6">
        <AppearanceSelector />
        <label className="flex items-start gap-3 rounded-2xl border border-gray-200 p-5 dark:border-gray-800">
          <input type="checkbox" className="mt-1 h-5 w-5" />
          <span>
            <span className="block font-medium">Public profile</span>
            <span className="block text-sm text-gray-500 dark:text-gray-400">
              Off. Only connections can read your posts.
            </span>
          </span>
        </label>
        <NotificationSettings
          state="off"
          preferences={DEFAULT_PUSH_PREFERENCES}
          loading={false}
          onToggle={() => undefined}
          onChange={() => undefined}
        />
        <SettingsSection
          title="Your account"
          description="Signed in as @alex:heardme.app. Share your profile link so people can connect with you."
        >
          <button
            type="button"
            className="min-h-11 rounded-full border border-gray-300 px-4 py-2 dark:border-gray-700"
          >
            Sign out
          </button>
        </SettingsSection>
      </div>
    ),
  },
}
export const Profile: Story = {
  args: {
    title: 'Edit profile',
    active: '/settings/profile',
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
export const PhoneDark: Story = {
  ...Overview,
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}

export const Security: Story = {
  args: {
    title: 'Account security',
    active: '/security',
    intro:
      'Verify a recovery email and choose how to protect new logins. Your message recovery key stays separate.',
    children: (
      <div className="workspace-form space-y-6">
        <SettingsSection title="Confirm it’s you">
          <Field
            label="Current password"
            id="security-password"
            type="password"
            value=""
            onChange={() => undefined}
          />
          <p className="text-sm">
            Changing security settings requires your password and, when enabled, a fresh
            verification code.
          </p>
        </SettingsSection>
        <SettingsSection title="Recovery email">
          <Field
            label="Recovery email"
            id="recovery-email"
            type="email"
            value="alex@example.com"
            onChange={() => undefined}
          />
          <PrimaryButton disabled>Verify email</PrimaryButton>
        </SettingsSection>
      </div>
    ),
  },
}
export const YourData: Story = {
  args: {
    title: 'Your data',
    active: '/settings/data',
    intro: 'Everything you can read, you can take with you. Everything about you, you can remove.',
    children: (
      <div className="settings-card-grid items-start">
        <SettingsSection
          title="Export"
          description="Take your messages, posts, comments and photos with you."
        >
          <PrimaryButton>Export everything</PrimaryButton>
        </SettingsSection>
        <SettingsSection
          title="Delete account"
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
