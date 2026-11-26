import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { AuthShell } from './auth-form'
import { InviteRequestForm } from './invite-request-form'
import { InviteRequestQueue } from './admin-invite-requests'
import type { InviteRequest } from '@/lib/invite-request-schema'
const meta = { title: 'Heard/Invite requests', component: InviteRequestForm } satisfies Meta<
  typeof InviteRequestForm
>
export default meta
type Story = StoryObj<typeof meta>
export const Request: Story = {
  render: () => (
    <AuthShell
      title="Request an invite"
      intro="Heard is growing by invitation. Tell us why you’d like to join."
    >
      <InviteRequestForm />
    </AuthShell>
  ),
}
const base: InviteRequest = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alex Morgan',
  email: 'alex@example.test',
  reason:
    'I’m a photographer looking for a thoughtful community to share work, learn from others and talk about local projects.',
  status: 'pending',
  created_at: '2026-11-26T07:00:00Z',
  reviewed_at: null,
  sent_at: null,
}
export const Review: Story = {
  render: function ReviewFixture() {
    const [requests, setRequests] = useState<InviteRequest[]>([
      base,
      { ...base, id: '2', name: 'Sam Taylor', email: 'sam@example.test', status: 'failed' },
    ])
    return (
      <main className="mx-auto max-w-4xl p-6">
        <h1 className="text-2xl font-semibold">Invite requests</h1>
        <p className="mt-2 text-sm text-gray-500">
          Approval emails a single-use invitation, valid for seven days.
        </p>
        <InviteRequestQueue
          data={{ requests, total: requests.length }}
          busy={false}
          onReview={(id, action) =>
            setRequests((rows) =>
              rows.map((row) =>
                row.id === id
                  ? { ...row, status: action === 'approve' ? 'invited' : 'declined' }
                  : row,
              ),
            )
          }
        />
      </main>
    )
  },
}
export const Empty: Story = {
  render: () => (
    <div className="p-6">
      <InviteRequestQueue data={{ requests: [], total: 0 }} busy={false} onReview={() => {}} />
    </div>
  ),
}
