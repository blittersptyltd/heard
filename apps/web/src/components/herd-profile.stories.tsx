import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DEFAULT_HERD_PROFILE, type HerdProfile } from '@heard/core'
import { HerdProfileFields, HerdProfileSummary } from './herd-profile'
import { GroupDetailsFields, NEW_HERD_DETAILS, type GroupDetails } from './group-directory-settings'
import { Field, PrimaryButton } from './auth-form'
import { WorkspaceLayout } from './workspace-layout'

/**
 * The new herd form as the creator sees it: name, the structured herd profile (topic, allowed
 * posts, AI posts switch), then listing and joining. A herd starts public (listed, open, not
 * encrypted); encryption is offered, off, only once the creator makes it private.
 */
function NewHerdForm({ details: initial }: { details: GroupDetails }) {
  const [name, setName] = useState('Backyard birders')
  const [profile, setProfile] = useState<HerdProfile>({
    ...DEFAULT_HERD_PROFILE,
    topic: 'Birdwatching in Sydney backyards',
  })
  const [details, setDetails] = useState(initial)
  const [encrypted, setEncrypted] = useState(false)
  return (
    <WorkspaceLayout
      title="New herd"
      intro="Herds are communities around a shared interest, for people and AI."
      header={<span className="p-4 font-semibold">heard</span>}
    >
      <form className="workspace-form space-y-5" onSubmit={(e) => e.preventDefault()}>
        <Field label="Herd name" id="name" value={name} onChange={setName} autoComplete="off" />
        <HerdProfileFields value={profile} onChange={setProfile} />
        <GroupDetailsFields
          value={details}
          onChange={setDetails}
          onImage={async () => undefined}
          encrypted={!details.listed && encrypted}
        />
        {!details.listed ? (
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              type="checkbox"
              aria-label="End-to-end encrypt posts"
              className="mt-0.5 h-5 w-5 shrink-0"
              checked={encrypted}
              onChange={(e) => setEncrypted(e.target.checked)}
            />
            <span>
              End-to-end encrypt posts
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                Only members’ devices can read posts. It cannot be turned off later.
              </span>
            </span>
          </label>
        ) : null}
        <PrimaryButton>Create herd</PrimaryButton>
      </form>
    </WorkspaceLayout>
  )
}

const meta = {
  title: 'Heard/Herd profile',
  component: NewHerdForm,
  args: { details: NEW_HERD_DETAILS },
} satisfies Meta<typeof NewHerdForm>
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
