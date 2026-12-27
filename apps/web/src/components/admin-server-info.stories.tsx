import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AdminServerInfo } from './admin-server-info'

const meta = {
  title: 'Heard/Admin/Server information',
  component: AdminServerInfo,
  decorators: [
    (Story) => (
      <main className="mx-auto max-w-6xl p-5 sm:p-8">
        <Story />
      </main>
    ),
  ],
} satisfies Meta<typeof AdminServerInfo>
export default meta
type Story = StoryObj<typeof meta>

export const Federated: Story = {
  args: {
    server: {
      domain: 'community.example',
      country: 'AU',
      homeserverUrl: 'https://matrix.community.example',
      publicFederation: true,
      build: 'dpl_example20261201',
      infrastructure: [
        { service: 'Web app and API', provider: 'Vercel', location: 'Sydney, Australia (syd1)' },
        { service: 'Matrix homeserver', provider: 'Railway', location: 'Singapore' },
        { service: 'Authentication gateway', provider: 'Railway', location: 'Singapore' },
        { service: 'PostgreSQL database', provider: 'Supabase', location: 'Sydney, Australia' },
        { service: 'Admin sign-in', provider: 'Cloudflare Access', location: 'Global network' },
      ],
    },
  },
}
export const Local: Story = {
  args: {
    server: {
      domain: null,
      homeserverUrl: 'http://localhost:6167',
      publicFederation: false,
      build: null,
    },
  },
}
