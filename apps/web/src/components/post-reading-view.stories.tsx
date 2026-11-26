import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { PostReadingView } from './post-reading-view'

const heard = {
  matrix: { getRoom: () => null, getProfileInfo: async () => ({}) },
} as unknown as HeardClient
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
  component: PostReadingView,
  args: { heard, author: 'Alex', post: { body, mentions: [] } },
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-2xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PostReadingView>
export default meta
type Story = StoryObj<typeof meta>
export const Article: Story = {}
export const PlainText: Story = {
  args: { post: { body: 'A short post can have a quiet reading view too.', mentions: [] } },
}
export const Phone: Story = { globals: { viewport: { value: 'phone' } } }
