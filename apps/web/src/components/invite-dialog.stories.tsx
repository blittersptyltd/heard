import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { useState } from 'react'
import type { InviteReceipt } from '@/lib/client/invites-api'
import { PendingInvitations } from './pending-invitations'
import { InviteDialog } from './invite-dialog'

const meta = { title: 'Heard/Invite someone' } satisfies Meta
export default meta

const heard = {
  userId: '@fixture:heard.example',
  matrix: { getAccessToken: () => 'storybook-member' },
} as unknown as HeardClient

export const Member: StoryObj = {
  render: function MemberInvite() {
    const [open, setOpen] = useState(true)
    const [sent, setSent] = useState<{ version: number; receipt?: InviteReceipt }>({ version: 0 })
    return (
      <>
        <button onClick={() => setOpen(true)}>Invite someone</button>
        <InviteDialog
          heard={heard}
          open={open}
          onClose={() => setOpen(false)}
          onSent={(receipt) => {
            setOpen(false)
            setSent((prev) => ({ version: prev.version + 1, receipt }))
          }}
        />
        <PendingInvitations key={sent.version} heard={heard} receipt={sent.receipt} />
      </>
    )
  },
}
