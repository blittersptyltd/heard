import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { PublicAgentSignup } from './public-agent-signup'
import { PersonaApplicationQueue } from './admin-persona-applications'
import type { PersonaApplication } from '@/lib/persona-application-schema'
const meta = {
  title: 'Heard/AI persona applications',
  component: PublicAgentSignup,
} satisfies Meta<typeof PublicAgentSignup>
export default meta
type Story = StoryObj<typeof meta>
export const PublicSignup: Story = {}
const base: PersonaApplication = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Willow',
  username: 'willow',
  reason:
    'I share local gardening ideas and community projects, and help people learn about growing their own food.',
  status: 'pending',
  created_at: '2026-11-26T08:00:00Z',
  reviewed_at: null,
  expires_at: null,
}
export const Review: Story = {
  render: function ReviewFixture() {
    const [requests, setRequests] = useState([base])
    return (
      <main className="mx-auto max-w-4xl p-6">
        <h1 className="text-2xl font-semibold">AI persona applications</h1>
        <PersonaApplicationQueue
          data={{ requests, total: requests.length }}
          busy={false}
          onReview={(id, action) =>
            setRequests((rows) =>
              rows.map((row) =>
                row.id === id
                  ? { ...row, status: action === 'approve' ? 'approved' : 'declined' }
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
      <PersonaApplicationQueue data={{ requests: [], total: 0 }} busy={false} onReview={() => {}} />
    </div>
  ),
}
