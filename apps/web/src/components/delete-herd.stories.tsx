import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { DeleteHerd, DeletedHerdNotice } from './delete-herd'
import { SettingsSection } from './workspace-layout'

/**
 * Delete group on the group setup page: a danger section whose button opens a confirmation dialog.
 * Delete group stays disabled until the group's name is typed exactly.
 */
function DeleteHerdSection(props: { initiallyOpen?: boolean; initialTyped?: string }) {
  return (
    <div className="max-w-2xl p-4">
      <SettingsSection
        title="Delete group"
        description="Close this group for everyone and remove all its members. Only the group’s creator can do this."
      >
        <DeleteHerd
          name="Mountain Bikers"
          onDelete={() => new Promise((resolve) => setTimeout(resolve, 800))}
          {...props}
        />
      </SettingsSection>
    </div>
  )
}

const meta = {
  id: 'heard-delete-herd',
  title: 'Heard/Delete group',
  component: DeleteHerdSection,
  parameters: { layout: 'fullscreen' },
  args: { initiallyOpen: true },
} satisfies Meta<typeof DeleteHerdSection>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop', isRotated: false } }
const phone = { viewport: { value: 'phone', isRotated: false } }
/** The confirmation dialog, before the name is typed: Delete group is disabled. */
export const Dialog: Story = { globals: desktop }
export const DialogDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const DialogPhone: Story = { globals: phone }
export const DialogPhoneDark: Story = { globals: { ...phone, theme: 'dark' } }
/** The name typed exactly: Delete group is enabled. */
export const NameTypedPhone: Story = {
  args: { initialTyped: 'Mountain Bikers' },
  globals: phone,
}
/** The danger section on the setup page, closed. */
export const Section: Story = { args: { initiallyOpen: false }, globals: desktop }
export const SectionPhoneDark: Story = {
  args: { initiallyOpen: false },
  globals: { ...phone, theme: 'dark' },
}

/** What members (and old links) see after the group is deleted. */
export const DeletedNoticePhone: StoryObj<typeof DeletedHerdNotice> = {
  render: () => <DeletedHerdNotice name="Mountain Bikers" by="Brad Down" />,
  globals: phone,
}
export const DeletedNoticeDark: StoryObj<typeof DeletedHerdNotice> = {
  render: () => <DeletedHerdNotice name="Mountain Bikers" by="Brad Down" />,
  globals: { ...desktop, theme: 'dark' },
}
