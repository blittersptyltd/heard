import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { Attachment, HeardClient } from '@heard/core'
import { PostItem } from './post-list'
const commentContent = {
  msgtype: 'm.text',
  body: 'Thanks for sharing the details.',
  'm.relates_to': { rel_type: 'm.thread', event_id: '$reading' },
}
const commentEvent = {
  getId: () => '$comment',
  getSender: () => '@sam:local',
  getType: () => 'm.room.message',
  getTs: () => Date.UTC(2026, 10, 26),
  getOriginalContent: () => commentContent,
  getContent: () => commentContent,
  isRedacted: () => false,
  isDecryptionFailure: () => false,
  isEncrypted: () => false,
  replacingEvent: () => null,
  getRelation: () => commentContent['m.relates_to'],
}
const room = {
  roomId: '!reading:local',
  name: 'Alex',
  currentState: { getStateEvents: () => null, maySendRedactionForEvent: () => false },
  getMember: (id: string) => ({
    name: id === '@sam:local' ? 'Sam' : 'Alex',
    getMxcAvatarUrl: () => null,
  }),
  getMyMembership: () => 'join',
  findEventById: () => null,
  getLiveTimeline: () => ({ getEvents: () => [commentEvent] }),
  getPendingEvents: () => [],
  getThread: () => null,
  hasEncryptionStateEvent: () => false,
  getMembers: () => [],
  relations: {
    getChildEventsForEvent: (id: string, type: string) =>
      id === '$reading' && type === 'm.thread' ? { getRelations: () => [commentEvent] } : null,
  },
}
const heard = {
  userId: '@reader:local',
  matrix: {
    getRoom: () => room,
    getRooms: () => [room],
    getUserId: () => '@reader:local',
    getProfileInfo: async () => ({}),
    mxcUrlToHttp: (url: string) => url,
    getAccessToken: () => '',
    getIgnoredUsers: () => [],
    on: () => {},
    off: () => {},
  },
} as unknown as HeardClient
const basePost = {
  roomId: '!reading:local',
  eventId: '$reading',
  author: '@alex:local',
  authorName: 'Alex',
  ts: Date.UTC(2026, 10, 26),
  wasEncrypted: false,
  images: [],
  mentions: [],
}
const body = `# A quieter place to read

Click this paragraph to open a focused reading view. You can also use the expand button with the keyboard.

## Keep the details

Long posts deserve space. Paragraphs, **bold text**, lists and links should remain easy to read.

- Keep your place in the feed.
- Close the reader to return to the same preview.
- Select text normally when you want to copy an excerpt.

[Read the reference](https://example.com/reference)

${'A longer paragraph with a little breathing room. Reading should feel calm, with enough space to follow the thought from beginning to end.\n\n'.repeat(12)}
The final paragraph.`

const meta = {
  title: 'Heard/Post reading view',
  component: PostItem,
  args: {
    heard,
    showAuthor: true,
    allowEdit: false,
    allowEngagement: true,
    post: { ...basePost, body },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-2xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PostItem>
export default meta
type Story = StoryObj<typeof meta>
export const Article: Story = {}
export const PlainText: Story = {
  args: {
    post: { ...basePost, body: 'A short post can have a quiet reading view too.', mentions: [] },
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone' } } }

const photo = (colour: string): Attachment => ({
  url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="${colour}"/><circle cx="640" cy="180" r="90" fill="#f5dec0"/><path d="M0 600 340 180 900 600" fill="#29434d"/></svg>`)}`,
  info: { mimetype: 'image/svg+xml', size: 300, w: 900, h: 600 },
})
const firstPhoto = photo('#819da5')
const secondPhoto = photo('#a58e81')
const video = {
  url: new URL('../../e2e/fixtures/video-preview.mp4', import.meta.url).href,
  info: { mimetype: 'video/mp4', size: 1000, w: 160, h: 100, duration: 2000 },
  thumbnail: firstPhoto,
}
export const WithMedia: Story = {
  args: {
    post: {
      ...basePost,
      body: '## A weekend outdoors\n\nTwo photos, a short video and a useful reference.\n\nhttps://example.com/reference',
      mentions: [],
      images: [firstPhoto, secondPhoto],
      videos: [video],
      preview: {
        url: 'https://example.com/reference',
        title: 'Planning a weekend outdoors',
        description: 'A saved link preview with its original image.',
        image: firstPhoto,
      },
    },
  },
}
export const MediaOnly: Story = {
  args: { post: { ...basePost, body: '', mentions: [], images: [firstPhoto] } },
}
