import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { RemoteReplies } from './federated-discussion'

const reply = {
  actor: 'https://social.example/users/reader',
  object_id: 'https://social.example/users/reader/statuses/17',
  body: 'Hello from Mastodon! Love the light in this photo.',
  created_at: '2026-11-30T11:00:00Z',
  warning: null,
}
const meta = {
  title: 'Heard/Post comments/Fediverse replies',
  component: RemoteReplies,
  args: { discussion: { likes: 1, comments: 1, replies: [reply] } },
} satisfies Meta<typeof RemoteReplies>
export default meta
type Story = StoryObj<typeof meta>
export const Phone: Story = { globals: { viewport: { value: 'phone', isRotated: false } } }
export const WithWarning: Story = {
  args: { discussion: { likes: 0, comments: 1, replies: [{ ...reply, warning: 'Spoilers' }] } },
}
