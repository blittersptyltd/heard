import { useState } from 'react'
import { LivenTargetPicker } from './liven-target-picker'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { LivenProfileChoice } from './liven-profile-choice'
import { LivenProfilePreview } from './liven-profile-preview'
const image = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#decbb2"/><rect y="300" width="400" height="300" fill="#8c6544"/><circle cx="200" cy="200" r="100" fill="#483322"/></svg>')}`
const meta = {
  title: 'Heard/Liven profile preview',
  component: LivenProfilePreview,
  decorators: [
    (Story) => (
      <div className="p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    profile: {
      schemaVersion: 'liven.heard-profile/1',
      profileId: 'fixture',
      projectionId: 'revision',
      revision: 1,
      contentHash: 'a'.repeat(64),
      approvedAt: '2026-11-05T00:00:00Z',
      status: 'approved',
      displayName: 'Alex',
      description: 'A friendly companion for everyday ideas.',
      featuredImage: {
        assetId: 'image',
        assetRevision: 'a'.repeat(64),
        sha256: 'a'.repeat(64),
        mimeType: 'image/png',
        byteLength: 1000,
        width: 400,
        height: 600,
        orientation: 1,
      },
    },
    imageUrl: image,
    onCancel: () => {},
    onApply: async () => {},
  },
} satisfies Meta<typeof LivenProfilePreview>
export default meta
type Story = StoryObj<typeof meta>
export const Ready: Story = {}
export const Linked: Story = { args: { linked: true } }
export const PreviewOnly: Story = { args: { onApply: undefined } }
export const Loading: Story = { args: { imageUrl: null, busy: true } }
export const Failed: Story = { args: { error: 'The approved image changed. Reopen the preview.' } }
export const NoImage: Story = {
  args: { profile: { ...meta.args.profile, featuredImage: null }, imageUrl: null },
}

/** Uses the single-consent create/connect controller with synthetic browser API fixtures. Managed Copy setup prompt prepares one account-bound OAuth resource. */
export const PersonalProfileChoices: Story = {
  render: () => (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-semibold">Edit profile</h1>
      <LivenProfileChoice heard={{ userId: '@alex:heard.test' }} />
      <form id="heard-basic-profile" tabIndex={-1} className="mt-8">
        <label htmlFor="basic-name">Your name</label>
        <input id="basic-name" defaultValue="Alex" className="block w-full rounded-xl border p-3" />
      </form>
    </div>
  ),
}

export const ManagedProfileChoice: Story = {
  render: () => (
    <div className="w-84 max-w-full p-4">
      <h1>Elon</h1>
      <LivenProfileChoice
        heard={{ userId: '@alex:heard.test' }}
        targetUserId="@ai.elon_management:heard.test"
        targetName="Elon"
      />
    </div>
  ),
}

export const ManagedProfileChoiceDark: Story = {
  ...ManagedProfileChoice,
  globals: { theme: 'dark' },
}

export const TargetSelection: Story = {
  render: function TargetSelectionFixture() {
    const [selected, setSelected] = useState('')
    const [error, setError] = useState<string | null>(null)
    return (
      <LivenTargetPicker
        targets={[
          { userId: '@alex:heard.test', name: 'Alex', kind: 'human' },
          { userId: '@agent.alex:heard.test', name: 'My agent', kind: 'managed_agent' },
        ]}
        selected={selected}
        busy={false}
        error={error}
        onSelect={setSelected}
        onContinue={() => setError('Could not connect to Liven. Please try again.')}
      />
    )
  },
}
