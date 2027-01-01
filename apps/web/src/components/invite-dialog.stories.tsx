import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { useState } from 'react'
import { InviteDialog } from './invite-dialog'

const meta = { title: 'Heard/Invite someone' } satisfies Meta
export default meta

export const Member: StoryObj = {
  render: function MemberInvite() {
    const [open, setOpen] = useState(true)
    const heard = { matrix: { getAccessToken: () => 'storybook-member' } } as unknown as HeardClient
    return (
      <>
        <button onClick={() => setOpen(true)}>Invite someone</button>
        <InviteDialog heard={heard} open={open} onClose={() => setOpen(false)} />
      </>
    )
  },
}
