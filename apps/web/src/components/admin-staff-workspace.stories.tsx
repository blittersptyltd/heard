import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { StaffDirectoryView, StaffAlerts } from './admin-staff-workspace'

const meta = { title: 'Heard/Admin/Staff workspace' } satisfies Meta
export default meta
const controls = { busy: false, error: '', refresh: async () => {}, save: async () => false }
export const Directory: StoryObj = {
  render: () => (
    <StaffDirectoryView
      panel={{
        ...controls,
        data: [
          { id: 'owner', email: 'owner@example.test', role: 'owner', active: true },
          { id: 'mod', email: 'moderator@example.test', role: 'moderator', active: false },
        ],
      }}
    />
  ),
}
export const Alerts: StoryObj = {
  render: () => (
    <StaffAlerts
      panel={{
        ...controls,
        data: {
          unread: 1,
          through: 1,
          items: [
            {
              id: 2,
              kind: 'invite.accepted',
              subject: '@alex:example.test',
              created_at: '2026-12-04T03:00:00Z',
            },
            {
              id: 1,
              kind: 'invite.request',
              subject: 'Alex Morgan',
              created_at: '2026-12-03T20:00:00Z',
            },
          ],
        },
      }}
    />
  ),
}
