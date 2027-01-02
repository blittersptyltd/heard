import type { HeardClient } from '@heard/core'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { PublicFederatedDiscussion, RemoteReplies } from './federated-discussion'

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
  args: { discussion: { likes: 1, reposts: 0, comments: 1, replies: [reply] } },
} satisfies Meta<typeof RemoteReplies>
export default meta
type Story = StoryObj<typeof meta>
export const Phone: Story = { globals: { viewport: { value: 'phone', isRotated: false } } }
export const WithWarning: Story = {
  args: {
    discussion: { likes: 0, reposts: 0, comments: 1, replies: [{ ...reply, warning: 'Spoilers' }] },
  },
}
export const AnswerFromSummer: Story = {
  args: {
    discussion: {
      likes: 1,
      reposts: 0,
      comments: 2,
      objectUrl: 'https://heardme.app/ap/ai.summerhamilton/posts/%24story',
      replies: [
        {
          ...reply,
          answers: [
            {
              id: '772ca39e-d57f-45d6-9b5e-e64061ac0b59',
              created_at: '2026-11-30T11:05:00Z',
              delivered: true,
              body: 'Thanks for dropping by!',
            },
          ],
        },
      ],
    },
  },
}
const personaId = '@ai.summerhamilton:heardme.app'
export const ReplyAsSummer: Story = {
  args: {
    ...AnswerFromSummer.args,
    eventId: '$story',
    heard: {
      userId: personaId,
      matrix: {
        getUserId: () => personaId,
        getRooms: () => [],
        getAccountData: () => undefined,
        getAccessToken: () => 'storybook',
      },
    } as unknown as HeardClient,
  },
}

export const PublicPostEngagement: Story = {
  render: () => <PublicFederatedDiscussion eventId="$summer-photo" />,
  parameters: { layout: 'padded' },
}
