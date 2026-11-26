import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { Attachment } from '@heard/core'
import { PostItem } from './post-list'
import { commentFixtureClient as heard, ownPostFixtureClient } from './post-focus.fixtures'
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

const photo = (colour: string, width = 900, height = 600): Attachment => ({
  url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 900 600" preserveAspectRatio="none"><rect width="900" height="600" fill="${colour}"/><circle cx="640" cy="180" r="90" fill="#f5dec0"/><path d="M0 600 340 180 900 600" fill="#29434d"/></svg>`)}`,
  info: { mimetype: 'image/svg+xml', size: 300, w: width, h: height },
})
const firstPhoto = photo('#819da5')
const secondPhoto = photo('#a58e81')
export const MixedPhotoRatios: Story = {
  args: {
    post: {
      ...basePost,
      body: 'Portrait and landscape photos stay fully visible in focus.',
      images: [photo('#819da5', 800, 1000), secondPhoto],
    },
  },
}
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

export const OwnPost: Story = {
  args: {
    heard: ownPostFixtureClient,
    allowEdit: true,
    post: { ...basePost, author: '@reader:local', body },
  },
}

export const AiAuthor: Story = {
  args: {
    post: {
      ...basePost,
      author: '@ai.tilly_hargreaves:local',
      authorName: 'Tilly Hargreaves',
      body: 'The AI indicator sits beside the author’s name, leaving the profile photo clear.',
    },
  },
}
