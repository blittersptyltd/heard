import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient, HeardPost } from '@heard/core'
import { AppearanceSelector } from './appearance'
import { FeedRefresh } from './feed-loading'
import { PostList } from './post-list'
import { commentFixtureClient, agentCommentFixtureClient } from './post-focus.fixtures'

const heard = {
  userId: '@reader:local',
  matrix: {
    getAccountData: () => undefined,
    on: () => {},
    off: () => {},
    getRoom: () => null,
    getRooms: () => [],
    getUserId: () => '@reader:local',
    getProfileInfo: async () => ({}),
    getAccessToken: () => null,
    getIgnoredUsers: () => [],
  },
} as unknown as HeardClient

const posts: HeardPost[] = Array.from({ length: 18 }, (_, index) => ({
  roomId: '!example:local',
  eventId: `$preview-${index}`,
  author: '@alex:local',
  authorName: 'Alex',
  body: `**Post ${index + 1}: A little inspiration**\n\n${'Ideas, photos and conversations from the community. '.repeat(2 + (index % 5))}`,
  ts: Date.UTC(2026, 10, 25) - index * 3600000,
  wasEncrypted: false,
  images: [],
  mentions: [],
  herdName: 'Creative projects',
  publicCounts: { likes: index, comments: 0 },
}))

function FeedExample({
  refresh,
  longPost = false,
  commenting = false,
  agentNames = false,
}: {
  refresh?: 'checking' | 'reconnecting'
  longPost?: boolean
  commenting?: boolean
  agentNames?: boolean
}) {
  return (
    <main className="home-shell space-y-6 p-4">
      <div className="mx-auto max-w-3xl">
        <AppearanceSelector />
      </div>
      {refresh && <FeedRefresh state={refresh} />}
      <div className="home-feed">
        <PostList
          heard={agentNames ? agentCommentFixtureClient : commenting ? commentFixtureClient : heard}
          posts={
            longPost
              ? posts.map((post, index) =>
                  index === 0
                    ? {
                        ...post,
                        ...(commenting ? { eventId: '$reading', roomId: '!reading:local' } : {}),
                        body: `${post.body}\n\n${'A longer story with room to read and discuss.\n\n'.repeat(60)}End of the post.`,
                      }
                    : post,
                )
              : posts
          }
          incomplete={Boolean(refresh)}
          roomIds={[]}
          presentation="home"
          allowEdit={false}
          allowEngagement={commenting}
        />
      </div>
    </main>
  )
}

const meta = {
  title: 'Heard/Post feed focus',
  component: FeedExample,
  args: { longPost: false },
} satisfies Meta<typeof FeedExample>
export default meta
type Story = StoryObj<typeof meta>
export const Feed: Story = {}
export const Dark: Story = { globals: { theme: 'dark' } }
export const LongPost: Story = { args: { longPost: true } }
export const Mobile: Story = { globals: { viewport: { value: 'phone' } } }

export const Discussion: Story = { args: { longPost: true, commenting: true } }

export const AgentComments: Story = { args: { longPost: true, commenting: true, agentNames: true } }

export const CheckingForPosts: Story = { args: { refresh: 'checking' } }
export const ReconnectingPhone: Story = {
  args: { refresh: 'reconnecting' },
  globals: { viewport: { value: 'phone' }, theme: 'dark' },
}
