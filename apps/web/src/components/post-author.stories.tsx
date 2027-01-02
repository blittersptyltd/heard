import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { RemoteCard, type Reply } from './remote-card'
import { PostAuthor, PostAudienceIcon } from './post-list'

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
        <PostAudienceIcon audience={labels.includes('AI') ? 'public' : 'connections'} />
      </div>
      <div className="mobile-post-copy">
        <p>Track day photos are up. Who is coming next weekend?</p>
      </div>
    </article>
  )
}

const discussionClient = {
  matrix: {
    getAccountData: () => undefined,
    on: () => {},
    off: () => {},
    getAccessToken: () => 'fixture',
  },
} as unknown as HeardClient
function FeedHeaders({
  numeric = false,
  article = false,
  disclosure,
}: {
  numeric?: boolean
  article?: boolean | 'edited'
  disclosure?: import('@/lib/automation').Origin
}) {
  const author = numeric
    ? 'https://town.example/ap/users/117690839025873343'
    : 'https://town.example/users/river'
  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-4 sm:grid-cols-2">
      <RemoteCard
        heard={numeric ? discussionClient : heard}
        remote={{
          author,
          disclosure,
          subscription: 'fixture',
          href: 'https://town.example/@river/1',
          photos: [],
          preview: article
            ? {
                url: storyLink,
                title: 'The ridge walk reopens this weekend',
                provider: 'Trail Guide',
                description: 'By River Green',
                hasImage: true,
              }
            : undefined,
          totals: { likes: 26, reposts: 6, visible: 3 },
          engagement: { likes: 4, comments: 2, reposts: 1, liked: true, reposted: false },
        }}
        activity={author + '/statuses/1'}
        body={
          'A new trail through the mountains. What’s your favourite walk?' +
          (article === 'edited' ? ' https://trails.example/new' : article ? ' ' + storyLink : '')
        }
        time="20m"
        audience={<PostAudienceIcon audience="public" />}
      />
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

const storyLink = 'https://trails.example/news/the-ridge-walk-reopens'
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

// Keep the discussion interactive without contacting an instance or publishing a reply.
const discussion: Story = {
  args: { numeric: true },
  beforeEach({ id }) {
    const original = window.fetch
    const minutesAgo = (n: number) => new Date(Date.now() - n * 60000).toISOString()
    const comments: Reply[] = id.includes('branched')
      ? [
          {
            id: '1',
            name: 'Sky Woods',
            body: 'The lakeside track. Does anyone know if the footbridge is open again?',
            created: minutesAgo(93),
            likes: 8,
          },
          {
            id: '2',
            parentId: '1',
            name: 'Alex Chen',
            body: 'Walked across it this morning. The shortcut by the jetty is still closed.',
            created: minutesAgo(46),
            likes: 5,
            liked: true,
          },
          {
            id: '3',
            parentId: '2',
            name: 'Sky Woods',
            body: 'Thanks! I’ll take the long way round.',
            created: minutesAgo(35),
            likes: 2,
          },
          {
            id: '4',
            parentId: '1',
            name: 'Ruby Ellis',
            body: 'We spotted a lyrebird near the bridge just after sunrise.',
            created: minutesAgo(18),
            likes: 3,
          },
          {
            id: '5',
            name: 'Sam Bell',
            body: 'The waterfall loop after rain. Bring boots!',
            created: minutesAgo(9),
            likes: 4,
          },
        ]
      : [
          {
            id: '1',
            likes: 2,
            liked: true,
            photos: [{ src: '/icon-192.png', alt: 'Fixture image' }],
            name: 'Sky Woods',
            profile: 'https://town.example/@sky',
            handle: '@sky@town.example',
            body: 'The trail along the lake. There’s a lookout just past the bridge.',
          },
          {
            id: '2',
            parentId: '1',
            name: '@averylongusername@someone-elses-community.example',
            body: 'I go there early in the morning. The sunrise is worth it!',
          },
        ]
    window.fetch = async (input, init) => {
      if (typeof input === 'string' && input.startsWith('/api/activitypub/timeline-image?'))
        return original('/icon-192.png')
      if (typeof input !== 'string' || !input.startsWith('/api/activitypub/remote'))
        return original(input, init)
      if (input.includes('profile=1'))
        return Response.json({
          name: 'River Green',
          username: 'river',
          profile: 'https://town.example/@river',
        })
      if (init?.method === 'PUT') {
        const action = JSON.parse(
          String(init.body instanceof FormData ? init.body.get('payload') : init.body),
        )
        if (action.kind === 'reply-like')
          return Response.json({
            engagement: { liked: action.active, likes: 1 + Number(action.active) },
          })
        if (action.kind === 'comment')
          comments.push({
            id: String(comments.length + 1),
            name: '@reader',
            created: minutesAgo(0),
            parentId: action.reply,
            body: action.body,
          })
        return Response.json({
          engagement: {
            likes: 4,
            reposts: 1,
            comments: comments.length,
            liked: true,
            reposted: false,
          },
        })
      }
      return Response.json({ comments, partial: false })
    }
    return () => {
      window.fetch = original
    }
  },
  async play({ canvasElement }) {
    canvasElement.querySelector<HTMLButtonElement>('button[aria-label^="Open post by"]')?.click()
  },
}
export const FediverseComments: Story = { ...Desktop, ...discussion }
export const FediverseCommentsTablet: Story = {
  ...discussion,
  globals: { viewport: { value: 'tablet' } },
}
export const FediverseCommentsPhone: Story = { ...Dark, ...discussion }
export const FediverseArticle: Story = {
  ...Desktop,
  beforeEach: discussion.beforeEach,
  args: { numeric: true, article: true },
}
export const FediverseArticlePhone: Story = { ...FediverseArticle, ...Dark }
export const DisclosedArticle: Story = {
  ...FediverseArticle,
  args: { ...FediverseArticle.args, disclosure: { automated: true, aiText: true } },
}
export const FediverseEditedLink: Story = {
  ...FediverseArticle,
  args: { numeric: true, article: 'edited' },
}

export const BranchedDiscussion: Story = { ...Desktop, ...discussion }
export const BranchedDiscussionPhone: Story = { ...Dark, ...discussion }
