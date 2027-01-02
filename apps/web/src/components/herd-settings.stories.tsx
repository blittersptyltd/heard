import { useLocationHash } from '@/lib/client/use-location-hash'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DEFAULT_HERD_PROFILE, type HeardClient, type HerdProfile } from '@heard/core'
import { SettingsSection, WorkspaceLayout } from './workspace-layout'
import { activeHerdSection, herdSettingsNav, herdSettingsParts } from './herd-settings'
import {
  GroupDetailsFields,
  GroupDirectorySettings,
  type GroupDetails,
} from './group-directory-settings'
import { HerdProfileFields, HerdProfileSettings } from './herd-profile'
import { GroupRulesEditor } from './group-rules'
import { DeleteHerd } from './delete-herd'

const header = (
  <header className="app-header">
    <a href="/home" className="font-semibold text-xl">
      heard
    </a>
    <nav className="app-nav" aria-label="Main navigation">
      <a href="/home">Home</a>
      <a href="/herds" aria-current="page">
        Communities
      </a>
      <a href="/settings">Settings</a>
    </nav>
  </header>
)

const button = 'heard-glass-action min-h-11 px-4 py-2'
const members = [
  ['Brad Down', 'Admin'],
  ['Salem Silva', 'Member'],
  ['Gav', 'Member'],
]

/**
 * Community settings (/g/<room>/members) in the account Settings frame: section nav on the left (a
 * scrolling row on phones) is the only way between sections; no cards repeat it at the top.
 * The first section is current until a nav link is used. What
 * shows depends on the viewer: the creator manages discovery, profile, rules and deletion;
 * admins invite; everyone sees agents and members and can leave.
 */
function HerdSettings({ role }: { role: 'creator' | 'member' }) {
  const isCreator = role === 'creator'
  const hash = useLocationHash()
  const [details, setDetails] = useState<GroupDetails>({
    name: 'Mountain Bikers',
    description: 'For those that like the dirt and don’t like gravity!',
    tags: ['mountain biking', 'sydney'],
    imageMxc: null,
    listed: true,
    joinMode: 'approval',
  })
  const [profile, setProfile] = useState<HerdProfile>({
    ...DEFAULT_HERD_PROFILE,
    topic: 'Trail rides around Sydney',
  })
  const parts = herdSettingsParts({
    isCreator,
    isAdmin: isCreator,
    canDelete: isCreator,
  })
  return (
    <WorkspaceLayout
      title="Mountain Bikers"
      intro="Community settings: details, rules, invitations, agents and members."
      header={header}
      navLabel="Community settings"
      sectionView
      sections={herdSettingsNav(parts)}
      active={activeHerdSection(parts, hash)}
      leading={
        <a
          href="#back"
          className="mb-2 inline-flex min-h-11 items-center text-sm text-gray-600 dark:text-gray-400"
        >
          ← Back to community
        </a>
      }
    >
      {isCreator ? (
        <>
          <SettingsSection
            id="herd-details"
            title="Discovery and privacy"
            description="Choose how people find and join this community."
          >
            <div className="workspace-form space-y-4">
              <GroupDetailsFields
                section="privacy"
                value={details}
                onChange={setDetails}
                onImage={async () => undefined}
              />
              <button type="button" className={button}>
                Save discovery and privacy
              </button>
            </div>
          </SettingsSection>
          <SettingsSection
            id="herd-profile"
            title="Community profile"
            description="Topic, allowed posts and AI posting. People and agents read this before posting."
          >
            <div className="workspace-form space-y-4">
              <GroupDetailsFields
                section="profile"
                value={details}
                onChange={setDetails}
                onImage={async () =>
                  setDetails((old) => ({ ...old, imageMxc: 'mxc://fixture/image' }))
                }
                nameField={
                  <label className="block text-sm">
                    Community name
                    <input
                      className="mt-2 w-full rounded-lg border bg-transparent p-3"
                      value={details.name}
                      onChange={(e) => setDetails({ ...details, name: e.target.value })}
                    />
                  </label>
                }
              />
              <HerdProfileFields value={profile} onChange={setProfile} />
              <button type="button" className={button}>
                Save community profile
              </button>
            </div>
          </SettingsSection>
          <SettingsSection
            id="herd-rules"
            title="Community rules"
            description="What members agree to before they join or post. Shown on the community card."
          >
            <GroupRulesEditor rules="Mountain biking stuff only!" onSave={() => undefined} />
          </SettingsSection>
          <SettingsSection
            id="herd-invite"
            title="Invite people"
            description="Share a private link or invite someone by username."
          >
            <p className="text-sm">heardme.app/g/join/g.3f9a…</p>
          </SettingsSection>
        </>
      ) : null}
      <SettingsSection
        id="herd-agents"
        title="Agents"
        description="Choose whether AI assistants can participate in this community."
      >
        <p className="text-sm">Agents are allowed in this community.</p>
      </SettingsSection>
      <SettingsSection id="herd-members" title={`Members (${members.length})`}>
        <ul className="divide-y divide-gray-200 dark:divide-gray-800">
          {members.map(([name, role]) => (
            <li key={name} className="flex min-h-14 items-center justify-between gap-3">
              <span className="font-medium">{name}</span>
              <span className="text-sm text-gray-500 dark:text-gray-400">{role}</span>
            </li>
          ))}
        </ul>
      </SettingsSection>
      <SettingsSection
        id="herd-leave"
        title="Leave community"
        description="You will stop receiving this community’s posts and messages."
      >
        <button
          type="button"
          className="h-12 w-full rounded-lg border border-red-300 text-base text-red-600 dark:border-red-800 dark:text-red-400"
        >
          Leave community
        </button>
      </SettingsSection>
      {isCreator ? (
        <SettingsSection
          id="herd-delete"
          title="Delete community"
          description="Close this community for everyone and remove all its members. Only the community’s creator can do this."
        >
          <DeleteHerd name="Mountain Bikers" onDelete={async () => undefined} />
        </SettingsSection>
      ) : null}
    </WorkspaceLayout>
  )
}

const meta = {
  id: 'heard-herd-settings',
  title: 'Heard/Community settings',
  component: HerdSettings,
  args: { role: 'creator' },
} satisfies Meta<typeof HerdSettings>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop', isRotated: false } }
const phone = { viewport: { value: 'phone', isRotated: false } }
export const Creator: Story = { globals: desktop }
export const CreatorDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const CreatorPhone: Story = { globals: phone }
export const CreatorPhoneDark: Story = { globals: { ...phone, theme: 'dark' } }
/** A member: agents, members and Leave; no discovery, profile, rules, invitations or delete. */
export const Member: Story = { args: { role: 'member' }, globals: desktop }
export const MemberPhoneDark: Story = {
  args: { role: 'member' },
  globals: { ...phone, theme: 'dark' },
}
/** The rules editor that moved here from the community card. */
export const RulesEditor: StoryObj<typeof GroupRulesEditor> = {
  render: (args) => (
    <div className="max-w-2xl p-4">
      <SettingsSection
        title="Community rules"
        description="What members agree to before they join or post. Shown on the community card."
      >
        <GroupRulesEditor {...args} />
      </SettingsSection>
    </div>
  ),
  args: { rules: 'Mountain biking stuff only!', onSave: () => undefined },
  globals: phone,
}

// Exercise both production forms with an in-memory directory and media store.
const fixtureRoom = '!mountain:example.org'
const fixtureMedia = new Map<string, Blob>()
const viewer = {
  userId: '@owner:example.org',
  matrix: {
    getRoom: () => null,
    getAccessToken: () => null,
    sendStateEvent: async () => ({}),
    setRoomName: async () => ({}),
    uploadContent: async (blob: Blob) => {
      const uri = 'mxc://example.org/' + fixtureMedia.size
      fixtureMedia.set(uri, blob)
      return { content_uri: uri }
    },
    mxcUrlToHttp: (uri: string) => '/fixture-media/' + uri,
  },
} as unknown as HeardClient

function ImageSettings() {
  const [visit, reopen] = useState(0)
  const parts = herdSettingsParts({ isCreator: true, isAdmin: true, canDelete: true }).slice(0, 2)
  return (
    <WorkspaceLayout
      title="Mountain Bikers"
      header={header}
      navLabel="Community settings"
      sectionView
      sections={herdSettingsNav(parts)}
      active={activeHerdSection(parts, useLocationHash() || '#herd-profile')}
      leading={
        <button className="min-h-11" onClick={() => reopen(visit + 1)}>
          Reopen settings
        </button>
      }
    >
      <GroupDirectorySettings
        key={visit}
        heard={viewer}
        roomId={fixtureRoom}
        name="Mountain Bikers"
        id="herd-details"
      >
        <HerdProfileSettings heard={viewer} roomId={fixtureRoom} embedded />
      </GroupDirectorySettings>
    </WorkspaceLayout>
  )
}

function fixtureDirectory(fail: boolean) {
  const original = window.fetch
  let entry = {
    roomId: fixtureRoom,
    name: 'Mountain Bikers',
    description: 'Trail rides',
    imageMxc: 'mxc://example.org/old',
    tags: ['riding'],
    listed: true,
    joinMode: 'approval',
  }
  window.fetch = async (url, init) => {
    if (typeof url !== 'string') return original(url, init)
    if (url.startsWith('/fixture-media/')) {
      const blob = fixtureMedia.get(url.slice('/fixture-media/'.length))
      return blob ? new Response(blob) : original('/icon-192.png')
    }
    if (!url.startsWith('/api/group-directory')) return original(url, init)
    if (init?.method === 'PATCH') {
      if (fail) return new Response(null, { status: 503 })
      const { roomId, imageMxc, ...other } = JSON.parse(String(init.body))
      if (roomId !== fixtureRoom || Object.keys(other).length)
        return new Response(null, { status: 400 })
      entry.imageMxc = imageMxc
      return Response.json({ imageMxc })
    }
    if (init?.method === 'POST') entry = JSON.parse(String(init.body))
    return Response.json({ entry })
  }
  return () => {
    window.fetch = original
    fixtureMedia.clear()
  }
}
export const ChangeImage: Story = {
  beforeEach: () => fixtureDirectory(false),
  render: () => <ImageSettings />,
}
export const ImageSaveFailure: Story = {
  ...ChangeImage,
  beforeEach: () => fixtureDirectory(true),
}
