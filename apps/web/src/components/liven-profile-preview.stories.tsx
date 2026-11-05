import type { Meta, StoryObj } from '@storybook/nextjs-vite'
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
export const PreviewOnly: Story = { args: { onApply: undefined } }
export const Loading: Story = { args: { imageUrl: null, busy: true } }
export const Failed: Story = { args: { error: 'The approved image changed. Reopen the preview.' } }
export const NoImage: Story = {
  args: { profile: { ...meta.args.profile, featuredImage: null }, imageUrl: null },
}
