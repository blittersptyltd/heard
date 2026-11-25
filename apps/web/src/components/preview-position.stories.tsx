import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient, HeardPost } from '@heard/core'
import { setPreviewPosition, type PreviewPosition } from '@/lib/client/preview-position'
import { AppearanceSelector } from './appearance'
import { PostList } from './post-list'

const heard = {
  userId: '@reader:local',
  matrix: {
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

function PreviewExample({
  position,
  longPost = false,
}: {
  position: PreviewPosition
  longPost?: boolean
}) {
  useEffect(() => setPreviewPosition(position), [position])
  return (
    <div className="space-y-6 p-4">
      <div className="mx-auto max-w-3xl">
        <AppearanceSelector />
      </div>
      <PostList
        heard={heard}
        posts={
          longPost
            ? posts.map((post, index) =>
                index === 0
                  ? {
                      ...post,
                      body: `${post.body}\n\n${'A longer story with room to read and discuss.\n\n'.repeat(60)}End of the post.`,
                    }
                  : post,
              )
            : posts
        }
        roomIds={[]}
        presentation="home"
        allowEdit={false}
        allowEngagement={false}
      />
    </div>
  )
}

const meta = {
  title: 'Heard/Post preview position',
  component: PreviewExample,
  args: { position: 'right' },
} satisfies Meta<typeof PreviewExample>
export default meta
type Story = StoryObj<typeof meta>
export const Right: Story = {}
export const Left: Story = { args: { position: 'left' } }
export const Centre: Story = { args: { position: 'center' } }
export const CentreDark: Story = { args: { position: 'center' }, globals: { theme: 'dark' } }
export const LongPost: Story = { args: { position: 'left', longPost: true } }
export const Mobile: Story = {
  args: { position: 'center' },
  globals: { viewport: { value: 'phone' } },
}
