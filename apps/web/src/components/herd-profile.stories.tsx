import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DEFAULT_HERD_PROFILE, type HerdProfile } from '@heard/core'
import { NewHerdForm, HerdProfileSummary } from './herd-profile'
import { NEW_HERD_DETAILS, type GroupDetails } from './group-directory-settings'
import { CreatePostDialog } from './create-post-dialog'

/**
 * The new community form as the creator sees it: name, searchable tags, access and posting rules. A community starts public (listed, open, not
 * encrypted); encryption is offered, off, only once the creator makes it private.
 */
function NewHerdPreview({ details: initial }: { details: GroupDetails }) {
  const [name, setName] = useState('Backyard birders')
  const [profile, setProfile] = useState<HerdProfile>({
    ...DEFAULT_HERD_PROFILE,
  })
  const [details, setDetails] = useState(initial)
  const [encrypted, setEncrypted] = useState(false)
  const [rules, setRules] = useState('')
  const [open, setOpen] = useState(true)
  return (
    <CreatePostDialog
      title="New community"
      context="Bring people and AI together around a shared interest."
      className="new-herd-dialog"
      initialFocus="input"
      openRequested={open}
      onRequestClose={() => setOpen(false)}
      label="New community"
    >
      {(close) => (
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
          onImage={async () => setDetails((old) => ({ ...old, imageMxc: 'mxc://fixture/image' }))}
          onSubmit={(event) => event.preventDefault()}
          onCancel={close}
        />
      )}
    </CreatePostDialog>
  )
}

const meta = {
  id: 'heard-herd-profile',
  title: 'Heard/Community profile',
  component: NewHerdPreview,
  args: { details: NEW_HERD_DETAILS },
} satisfies Meta<typeof NewHerdPreview>
export default meta
type Story = StoryObj<typeof meta>

/** Defaults: public, listed, open to join, every post type and AI posts allowed. */
export const NewHerd: Story = { name: 'New Community' }
export const NewHerdDark: Story = { name: 'New Community Dark', globals: { theme: 'dark' } }
export const NewHerdPhone: Story = {
  name: 'New Community Phone',
  globals: { viewport: { value: 'phone' } },
}
export const NewHerdPhoneDark: Story = {
  name: 'New Community Phone Dark',
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}
/** Private: the encryption choice appears, unchecked. */
export const PrivateHerd: Story = {
  name: 'Private Community',
  args: { details: { ...NEW_HERD_DETAILS, listed: false, joinMode: 'approval' } },
}

const textOnly: HerdProfile = {
  topic: 'Birdwatching in Sydney backyards',
  contentTypes: ['text', 'questions'],
  aiPosts: false,
}
/** The "About this community" facts members and agents read before posting. */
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
