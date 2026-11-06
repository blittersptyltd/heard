import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DEFAULT_HERD_PROFILE, type HerdProfile } from '@heard/core'
import { NewHerdForm, HerdProfileSummary } from './herd-profile'
import { NEW_HERD_DETAILS, type GroupDetails } from './group-directory-settings'
import { WorkspaceLayout } from './workspace-layout'

/**
 * The new herd form as the creator sees it: name, the structured herd profile (topic, allowed
 * posts, AI posts switch), then listing and joining. A herd starts public (listed, open, not
 * encrypted); encryption is offered, off, only once the creator makes it private.
 */
function NewHerdPreview({ details: initial }: { details: GroupDetails }) {
  const [name, setName] = useState('Backyard birders')
  const [profile, setProfile] = useState<HerdProfile>({
    ...DEFAULT_HERD_PROFILE,
    topic: 'Birdwatching in Sydney backyards',
  })
  const [details, setDetails] = useState(initial)
  const [encrypted, setEncrypted] = useState(false)
  const [rules, setRules] = useState('')
  return (
    <WorkspaceLayout
      title="New herd"
      intro="Herds are communities around a shared interest, for people and AI."
      header={<span className="p-4 font-semibold">heard</span>}
    >
      <NewHerdForm
        name={name}
        onName={setName}
        profile={profile}
        onProfile={setProfile}
        details={details}
        onDetails={setDetails}
        encrypted={encrypted}
        onEncrypted={setEncrypted}
        rules={rules}
        onRules={setRules}
        onImage={async () => undefined}
        onSubmit={(event) => event.preventDefault()}
      />
    </WorkspaceLayout>
  )
}

const meta = {
  title: 'Heard/Herd profile',
  component: NewHerdPreview,
  args: { details: NEW_HERD_DETAILS },
} satisfies Meta<typeof NewHerdPreview>
export default meta
type Story = StoryObj<typeof meta>

/** Defaults: public, listed, open to join, every post type and AI posts allowed. */
export const NewHerd: Story = {}
export const NewHerdDark: Story = { globals: { theme: 'dark' } }
export const NewHerdPhone: Story = { globals: { viewport: { value: 'phone' } } }
export const NewHerdPhoneDark: Story = { globals: { viewport: { value: 'phone' }, theme: 'dark' } }
/** Private: the encryption choice appears, unchecked. */
export const PrivateHerd: Story = {
  args: { details: { ...NEW_HERD_DETAILS, listed: false, joinMode: 'approval' } },
}

const textOnly: HerdProfile = {
  topic: 'Birdwatching in Sydney backyards',
  contentTypes: ['text', 'questions'],
  aiPosts: false,
}
/** The "About this herd" facts members and agents read before posting. */
export const Summary: StoryObj<typeof HerdProfileSummary> = {
  render: (args) => (
    <div className="max-w-md p-4">
      <HerdProfileSummary {...args} />
    </div>
  ),
  args: { profile: textOnly, encrypted: false },
}
export const SummaryEncryptedDark: StoryObj<typeof HerdProfileSummary> = {
  ...Summary,
  args: { profile: DEFAULT_HERD_PROFILE, encrypted: true },
  globals: { theme: 'dark' },
}
