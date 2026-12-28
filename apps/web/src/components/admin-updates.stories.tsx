import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AdminUpdates, OwnerSignIn, UpdateCard, type UpdateState } from './admin-updates'
const now = new Date().toISOString()
const report = {
  channel: 'preview',
  phase: 'idle',
  checked: now,
  installed: '0.1.0',
  offer: {
    version: '0.1.1',
    digest: 'f'.repeat(64),
    summary: 'See which release is running and check for web updates.',
    expires: new Date(Date.now() + 86400000).toISOString(),
  },
} as const
const data: UpdateState = {
  now: Date.now(),
  installed: '0.1.0',
  heartbeat: now,
  request: null,
  report,
}
const meta = {
  title: 'Heard/Admin/Updates',
  component: UpdateCard,
  args: { data, busy: false, error: '', onRequest: () => {} },
} satisfies Meta<typeof UpdateCard>
export default meta
type Story = StoryObj<typeof meta>
export const Available: Story = {}
const update = {
  action: 'update',
  at: new Date(Date.now() - 23000).toISOString(),
  version: '0.1.1',
} as const
export const Checking: Story = {
  args: { data: { ...data, request: { action: 'check', at: now } } },
}
export const Queued: Story = {
  args: { data: { ...data, request: update } },
}
export const Installing: Story = {
  args: {
    data: { ...data, request: update, report: { ...report, offer: null, phase: 'building' } },
  },
}
export const WaitingForReport: Story = {
  args: {
    data: {
      ...data,
      request: update,
      now: data.now + 180000,
      report: { ...report, offer: null, phase: 'building' },
    },
  },
}
export const Switching: Story = {
  args: {
    data: { ...data, request: update, report: { ...report, offer: null, phase: 'switching' } },
  },
}
export const Installed: Story = {
  args: { data: { ...data, report: { ...report, offer: null, phase: 'verified' } } },
}
export const Offline: Story = { args: { data: { ...data, heartbeat: null } } }
export const Restored: Story = {
  args: { data: { ...data, report: { ...report, offer: null, phase: 'recovered' } } },
}
export const Phone: Story = { ...Available, globals: { viewport: { value: 'mobile1' } } }

// Only used with intercepted same-origin requests in the browser test.
export const OwnerFlow: Story = { render: () => <AdminUpdates localOwner={false} /> }

export const SignInRequired: Story = { render: () => <OwnerSignIn localOwner={false} /> }
export const LocalOwnerFlow: Story = { render: () => <AdminUpdates localOwner /> }
