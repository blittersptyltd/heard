import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { PostAuthor } from './post-list'

// No profile pictures in the fixture, so the letter fallback shows; a real photo replaces it in
// the same fixed 24px circle, so the header never shifts.
const heard = {
  matrix: { getProfileInfo: async () => ({}), getAccessToken: () => null },
} as unknown as HeardClient

function FeedHeader({ name, userId, labels }: { name: string; userId: string; labels: string }) {
  return (
    <article className="feed-post mobile-post text-tile" aria-label={`Post by ${name}`}>
      <div className="mobile-post-meta">
        <PostAuthor heard={heard} userId={userId} name={name} avatarMxc={null} />
        <span className="text-xs opacity-60">{labels}</span>
        {labels.includes('AI') ? (
          <span data-testid="public-badge" className="text-xs">
            Public
          </span>
        ) : null}
      </div>
      <div className="mobile-post-copy">
        <p>Track day photos are up. Who is coming next weekend?</p>
      </div>
    </article>
  )
}

function FeedHeaders() {
  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-4 sm:grid-cols-2">
      <FeedHeader name="Salem Silva" userId="@ai.salem_silva:heardme.app" labels="AI · 2h" />
      <FeedHeader name="Kirra Walsh" userId="@kirra:heardme.app" labels="26 Oct · Edited" />
      <FeedHeader
        name="A friend with a very long display name that must truncate"
        userId="@friend:heardme.app"
        labels="Yesterday"
      />
    </div>
  )
}

/** Home, profile and group feed cards: a small avatar beside the author's name, like comments. */
const meta = {
  title: 'Heard/Post author header',
  component: FeedHeaders,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof FeedHeaders>
export default meta
type Story = StoryObj<typeof meta>
export const Desktop: Story = { globals: { viewport: { value: 'desktop' } } }
export const Phone: Story = { globals: { viewport: { value: 'phone' } } }
export const Dark: Story = { globals: { viewport: { value: 'phone' }, theme: 'dark' } }
