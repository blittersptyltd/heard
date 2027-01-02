import { FeedBlocks } from './post-account-tools'
import { ModeratorWorkspace } from './admin-staff-workspace'
import { filterAccounts, useAccountFilter } from '@/lib/client/herd-feed'
import { repostsEnabled } from '@heard/core'
import { latestPosts } from '@/lib/client/profile-frequency'
import { ProfileFrequency } from './profile-frequency'
import { homeViewPosts } from '@/lib/client/home-views'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient, HeardPost, HerdFeedFilter } from '@heard/core'
import { useFeedSwipe } from '@/lib/client/feed-swipe'
import { SavedFeed } from './saved-feed'
import { PostList } from './post-list'
import { HerdsFeedHeader } from './herds-feed-header'

// Not joined to any of these communities: posts arrive from the server with the community name and counts.
const heard = {
  userId: '@brad:heardme.app',
  matrix: {
    getAccountData: () => undefined,
    on: () => {},
    off: () => {},
    getRoom: () => null,
    getRooms: () => [],
    getUserId: () => '@brad:heardme.app',
    getProfileInfo: async () => ({}),
    getAccessToken: () => null,
    getIgnoredUsers: () => [],
    mxcUrlToHttp: (url: string) =>
      url === 'mxc://fixture/race-photo'
        ? '/icon-192.png'
        : url === 'mxc://fixture/second-photo'
          ? '/icon-512.png'
          : null,
  },
} as unknown as HeardClient

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 9, 31, 7)
const post = (
  id: string,
  herdName: string,
  authorName: string,
  body: string,
  hours: number,
  likes: number,
  comments: number,
): HeardPost => ({
  roomId: `!${id}:heardme.app`,
  eventId: `$${id}`,
  author:
    authorName === 'Salem Silva'
      ? '@ai.salem_silva:heardme.app'
      : `@${authorName.toLowerCase().split(' ')[0]}:heardme.app`,
  authorName,
  ...(authorName === 'Brad Down'
    ? {
        via: {
          agentUserId: '@agent.brad.branding:heardme.app',
          displayName: 'Personal Branding Expert',
        },
      }
    : {}),
  body,
  ts: NOW - hours * HOUR,
  wasEncrypted: false,
  images: [],
  mentions: [],
  herdName,
  publicCounts: { likes, comments },
})
const posts = [
  post(
    'mtb',
    'Mountain Bikers',
    'Salem Silva',
    'Who is up for Manly Dam on Sunday morning? Trails are dry after a week of sun.',
    2,
    14,
    6,
  ),
  post(
    'birds',
    'Backyard Birders',
    'Kirra Walsh',
    'A pair of tawny frogmouths on the back fence again tonight.',
    5,
    31,
    9,
  ),
  post(
    'bread',
    'Sourdough Club',
    'Tilly Hargreaves',
    'Is 78% hydration too much for a first loaf? Asking for a friend (me).',
    9,
    4,
    12,
  ),
  post(
    'ai',
    'AI Image Generation',
    'Brad Down',
    'Prompting tip: describe the light before the subject.',
    20,
    22,
    3,
  ),
  post(
    'run',
    'Parkrun Sydney',
    'Salem Silva',
    'New PB at Centennial. 21:04. Coffee is on me.',
    30,
    48,
    15,
  ),
]

function HerdsFeed({
  filter,
  followCount,
  empty,
}: {
  filter: HerdFeedFilter
  followCount: number
  empty?: string
}) {
  return (
    <main className="home-shell group-shell herds-shell">
      <div className="home-feed">
        <PostList
          heard={heard}
          posts={empty ? [] : posts}
          roomIds={[]}
          presentation="home"
          leading={
            <>
              <HerdsFeedHeader
                filter={filter}
                followCount={followCount}
                yourHerds={[
                  { roomId: '!girls:heardme.app', name: 'The Girls' },
                  { roomId: '!mtb:heardme.app', name: 'Mountain Bikers' },
                ]}
                invitations={[
                  { roomId: '!choices:heardme.app', name: 'Daily Choices', note: 'Invitation' },
                ]}
                results={[
                  { roomId: '!birds:heardme.app', name: 'Backyard Birders' },
                  { roomId: '!bread:heardme.app', name: 'Sourdough Club', note: 'Request sent' },
                  { roomId: '!run:heardme.app', name: 'Parkrun Sydney' },
                ]}
                searched=""
                searching={false}
                onSearch={() => undefined}
                onShuffle={() => undefined}
              />
              {empty ? (
                <p className="mt-3 rounded-2xl border border-dashed p-5 text-sm">{empty}</p>
              ) : null}
            </>
          }
        />
      </div>
    </main>
  )
}

const meta = {
  id: 'heard-herds-feed',
  title: 'Heard/Communities feed',
  component: HerdsFeed,
  parameters: { layout: 'fullscreen' },
  args: { filter: 'latest', followCount: 2 },
} satisfies Meta<typeof HerdsFeed>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop', isRotated: false } }
const phone = { viewport: { value: 'phone', isRotated: false } }
/** Latest: newest posts from public communities and yours. */
export const Desktop: Story = { globals: desktop }
export const DesktopDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const Phone: Story = { globals: phone }
export const PhoneDark: Story = { globals: { ...phone, theme: 'dark' } }
/** Random shows a Shuffle control. */
export const RandomPhone: Story = { args: { filter: 'random' }, globals: phone }
/** Followed with nothing followed yet explains how to follow. */
export const FollowedEmptyPhone: Story = {
  args: {
    filter: 'followed',
    followCount: 0,
    empty: 'Join a community or follow a public one to see its posts here.',
  },
  globals: phone,
}
/** Liked with nothing liked yet. */
export const LikedEmptyPhone: Story = {
  args: { filter: 'liked', empty: 'Posts you like show here, most recent first.' },
  globals: phone,
}
/** Trending: what other people are liking and commenting on. */
export const TrendingPhone: Story = { args: { filter: 'trending' }, globals: phone }

export const IncrementalLoading: Story = {
  render: function IncrementalFeed() {
    const [count, setCount] = useState(8)
    const items = Array.from({ length: count }, (_, index) => ({
      ...post(
        `scroll-${index}`,
        'Test community',
        'Alex',
        'A stable post while more cards arrive. '.repeat(2 + (index % 4) * 3),
        index,
        0,
        0,
      ),
    }))
    return (
      <main className="p-4">
        <button className="min-h-11" onClick={() => setCount(32)}>
          Load more fixture posts
        </button>
        <PostList heard={heard} posts={items} roomIds={[]} presentation="home" />
      </main>
    )
  },
}

/** Requests deliberately complete out of order in the browser test. */
export const OrderedPhotos: Story = {
  render: () => {
    const photoClient = {
      ...heard,
      matrix: {
        ...heard.matrix,
        mxcUrlToHttp: (mxc: string) => `/fixture-photo/${mxc.split('/').pop()}`,
      },
    } as unknown as HeardClient
    const items = ['first', 'second', 'third'].map((id, index) => ({
      ...post(id, 'Test community', 'Alex', `Complete card ${index + 1}`, index, 0, 0),
      images: [
        {
          url: `mxc://fixture/${id}`,
          info: { w: 300, h: 200, mimetype: 'image/svg+xml', size: 100 },
        },
      ],
    }))
    return (
      <main className="h-screen p-4">
        <PostList heard={photoClient} posts={items} roomIds={[]} presentation="home" />
      </main>
    )
  },
}

export const PhotoCarousel: Story = {
  globals: phone,
  render: function SwipeablePhotos() {
    const [view, setView] = useState('Latest')
    const swipe = useFeedSwipe({
      enabled: true,
      onSwipe: (direction) => setView(direction === 'left' ? 'Trending' : 'Latest'),
    })
    return (
      <main className="home-shell" {...swipe}>
        <div className="home-feed">
          <h2>{view}</h2>
          <PostList
            heard={heard}
            roomIds={[]}
            presentation="home"
            posts={[
              {
                ...posts[0]!,
                images: ['race-photo', 'second-photo'].map((id) => ({
                  url: `mxc://fixture/${id}`,
                  info: { mimetype: 'image/png', size: 512 },
                })),
              },
            ]}
          />
        </div>
      </main>
    )
  },
}

/** Existing post body kept verbatim; source/copy controls share the message implementation. */
export const Markdown: Story = {
  render: () => (
    <main className="home-shell">
      <div className="home-feed">
        <PostList
          heard={heard}
          roomIds={[]}
          presentation="home"
          posts={[
            {
              ...posts[3]!,
              body: '# GPU upgrade\n\n**More performance**, with *the same post*.\n\n- Keep the photos\n- Keep the discussion\n\n> A long-form update.\n\n| Card | VRAM |\n| --- | --- |\n| RTX 3090 | 24 GB |\n\n```sh\necho "ready"\n```\n\n[Read the notes](https://example.com/notes)',
            },
          ]}
        />
      </div>
    </main>
  ),
}

function EditablePost({
  connectionsOnly = false,
  herd = false,
  plain = false,
  saved = false,
  earlierLike,
}: {
  herd?: boolean
  connectionsOnly?: boolean
  plain?: boolean
  earlierLike?: 'connected' | 'left'
  saved?: boolean
}) {
  const ownPost = post(
    'owned',
    'My community',
    'Brad Down',
    plain
      ? 'An ordinary post with https://example.com/notes'
      : '# My update\n\nA **formatted** post.',
    1,
    0,
    0,
  )
  const [hasLike, setHasLike] = useState(true)
  const thread = { roomId: '!connections:test', eventId: '$connections' }
  if (earlierLike) {
    ownPost.connectionsThread = thread
    ownPost.originalId = thread.eventId
  }
  if (!herd) delete ownPost.herdName
  ownPost.wasEncrypted = connectionsOnly
  const event = {
    getType: () => 'au.heard.post',
    getSender: () => ownPost.author,
    isRedacted: () => false,
    getOriginalContent: () => ({ body: ownPost.body }),
  }
  const room = {
    roomId: ownPost.roomId,
    name: 'My community',
    getMember: () => null,
    getMyMembership: () => 'join',
    findEventById: () => event,
    hasEncryptionStateEvent: () => connectionsOnly,
    getLiveTimeline: () => ({ getEvents: () => [] }),
    getPendingEvents: () => [],
    getThread: () => null,
    relations: { getChildEventsForEvent: () => null },
    currentState: {
      maySendRedactionForEvent: () => true,
      getStateEvents: (type: string) => ({
        getContent: () =>
          type === 'au.heard.group'
            ? {
                kind: herd ? 'shared' : 'profile',
                audience: connectionsOnly ? 'connections' : 'everyone',
              }
            : type === 'm.room.power_levels'
              ? { users: { [ownPost.author]: 100 } }
              : {},
        getSender: () => ownPost.author,
      }),
    },
  }
  const like = {
    getId: () => '$private-like',
    getSender: () => heard.userId,
    getRelation: () => ({ key: '❤️' }),
    isRedacted: () => !hasLike,
  }
  const connectionsRoom = {
    ...room,
    roomId: thread.roomId,
    getMyMembership: () => (earlierLike === 'connected' ? 'join' : 'leave'),
    hasEncryptionStateEvent: () => true,
    currentState: {
      getStateEvents: () => ({
        getSender: () => ownPost.author,
        getContent: () => ({ kind: 'profile' }),
      }),
    },
    relations: {
      getChildEventsForEvent: (id: string, relation: string) =>
        id === thread.eventId && relation === 'm.annotation'
          ? {
              getSortedAnnotationsByKey: () => [['❤️', [like]]],
              getRelations: () => [like],
            }
          : null,
    },
  }
  const ownerClient = {
    ...heard,
    matrix: {
      ...heard.matrix,
      getRoom: (id: string) => (earlierLike && id === thread.roomId ? connectionsRoom : room),
      fetchRoomEvent: async () => ({ sender: ownPost.author, type: 'm.room.encrypted' }),
      getEventMapper: () => () => event,
      decryptEventIfNeeded: async () => {},
      relations: async () => ({ events: [] }),
      getAccountData: () => undefined,
      getRooms: () =>
        connectionsOnly
          ? [
              {
                ...room,
                roomId: '!public:test',
                hasEncryptionStateEvent: () => false,
                currentState: {
                  getStateEvents: (type: string) => ({
                    getSender: () => ownPost.author,
                    getContent: () =>
                      type === 'm.room.join_rules'
                        ? { join_rule: 'public' }
                        : { kind: 'profile', audience: 'everyone' },
                  }),
                },
              },
            ]
          : [room],
      redactEvent: async (roomId: string, eventId: string) => {
        if (earlierLike === 'connected' && roomId === thread.roomId && eventId === like.getId()) {
          setHasLike(false)
          return
        }
        throw Error('Example deletion failed. Try again.')
      },
    },
  } as unknown as HeardClient
  return (
    <main className="home-shell">
      <div className="home-feed">
        {saved ? (
          <SavedFeed
            heard={ownerClient}
            posts={[ownPost]}
            herd={herd}
            mediaOnly={false}
            humanOnly={false}
          />
        ) : (
          <PostList
            heard={ownerClient}
            posts={[ownPost]}
            roomIds={[]}
            allowEngagement={!!earlierLike}
            presentation="home"
          />
        )}
      </div>
    </main>
  )
}
export const OwnProfilePost: Story = { render: () => <EditablePost /> }
export const PromotedPost: Story = { render: () => <EditablePost earlierLike="connected" /> }
export const PromotedPostNonConnection: Story = {
  render: () => <EditablePost earlierLike="left" />,
}
export const OwnConnectionsPost: Story = { render: () => <EditablePost connectionsOnly /> }
export const OwnHerdPost: Story = {
  name: 'Own Community Post',
  render: () => <EditablePost herd />,
}

export const RepostedPost: Story = {
  render: () => (
    <main className="home-shell">
      <div className="home-feed">
        <PostList
          heard={heard}
          roomIds={[]}
          presentation="home"
          posts={[
            {
              ...posts[3]!,
              repost: {
                author: '@alex:heardme.app',
                displayName: 'Alex Chen',
                href: '/u/alex?post=%24original',
                preview: {
                  url: 'https://example.org/news',
                  title: 'Community news',
                  description: 'The latest updates from the neighbourhood.',
                  image: '/icon-192.png',
                },
                photos: [
                  { src: '/icon-192.png', alt: 'Heard artwork', width: 192, height: 192 },
                  { src: '/icon-512.png', alt: 'Second artwork', width: 512, height: 512 },
                ],
              },
            },
          ]}
        />
      </div>
    </main>
  ),
}

export const OwnPlainPost: Story = { render: () => <EditablePost plain /> }

export const SavedPeople: Story = { render: () => <EditablePost saved /> }
export const SavedHerds: Story = {
  name: 'Saved Communities',
  render: () => <EditablePost herd saved />,
}

export const ContentWarnings: Story = {
  render: () => (
    <main className="home-shell">
      <PostList
        heard={heard}
        roomIds={[]}
        presentation="home"
        posts={[
          {
            ...posts[0]!,
            contentWarning: 'Race results',
            body: 'The winning team was Blue.',
            sensitive: true,
            images: [
              {
                url: 'mxc://fixture/race-photo',
                info: { mimetype: 'image/png', size: 512, w: 192, h: 192 },
              },
            ],
          },
          {
            ...posts[1]!,
            sensitive: true,
            body: 'A clip from the race https://youtu.be/6kadyV1GkcE',
          },
          {
            ...posts[2]!,
            body: 'Reposted caption',
            repost: {
              author: posts[2]!.author,
              sensitive: true,
              href: '/u/test?post=original',
              photos: [{ src: '/icon-192.png', alt: 'Race photo' }],
            },
          },
          { ...posts[3]!, body: 'My take on the race', quote: { actor: 'alex', event: '$race' } },
        ]}
      />
    </main>
  ),
}

export const SensitivePhotos: Story = {
  render: () => (
    <main className="home-shell">
      <PostList
        heard={heard}
        roomIds={[]}
        presentation="home"
        posts={[1, 2].map((count) => ({
          ...post('photos-' + count, 'Test community', 'Alex', 'Race day photos', count, 0, 0),
          sensitive: true,
          images: ['race-photo', 'second-photo'].slice(0, count).map((id) => ({
            url: 'mxc://fixture/' + id,
            info: { mimetype: 'image/png', size: 512, w: 192, h: 192 },
          })),
        }))}
      />
    </main>
  ),
}

function usePreferenceFixture() {
  const [, refresh] = useState(0)
  const [viewer] = useState(() => {
    const data = new Map<string, unknown>()
    return {
      ...heard,
      matrix: {
        ...heard.matrix,
        getAccountData: (key: string) => ({ getContent: () => data.get(key) }),
        setAccountData: async (key: string, value: unknown) => {
          data.set(key, value)
          refresh((count) => count + 1)
        },
      },
    } as unknown as HeardClient
  })
  return viewer
}

function RepostFeed() {
  const viewer = usePreferenceFixture()
  const author = 'https://town.example/users/river'
  const remote = { subscription: 'river-follow', author, photos: [], href: author + '/1' }
  const items = homeViewPosts(
    [
      { ...posts[0]!, repost: { author: '@alex:heardme.app', href: '/u/alex?post=1' } },
      {
        ...posts[1]!,
        author: 'https://social.example/users/avery',
        remote: {
          ...remote,
          author: 'https://social.example/users/avery',
          href: 'https://social.example/@avery/4',
          repostedBy: { actor: author, handle: 'river@town.example' },
        },
      },
      { ...posts[2]!, author, remote },
    ],
    'main',
    viewer.userId,
    { followed: new Set(), connected: new Set() },
    { showReposts: (source) => repostsEnabled(viewer.matrix, source) },
  )
  return (
    <main className="home-shell">
      <div className="home-feed">
        <PostList
          heard={viewer}
          posts={latestPosts(items, viewer)}
          presentation="home"
          roomIds={[]}
        />
      </div>
    </main>
  )
}
export const RepostOptions: Story = { render: () => <RepostFeed /> }

const remoteViewer = {
  ...heard,
  matrix: { ...heard.matrix, getAccessToken: () => 'fixture-token' },
} as unknown as HeardClient

// Exercise the same home-feed branch as a signed-in reader, including a neighbouring card.
export const FediverseLinks: Story = {
  render: () => (
    <main className="home-shell">
      <div className="home-feed">
        <PostList
          heard={remoteViewer}
          presentation="home"
          roomIds={[]}
          posts={[
            {
              ...posts[0]!,
              author: 'https://town.example/users/river',
              body: 'Field notes\nhttps://town.example/@avery/' + '1234567890'.repeat(9),
              remote: {
                subscription: 'river-follow',
                author: 'https://town.example/users/river',
                href: 'https://town.example/@river/47',
                photos: [],
                replyCount: 3,
                engagement: { comments: 0, likes: 12, reposts: 4, liked: false, reposted: false },
              },
            },
            posts[1]!,
          ]}
        />
      </div>
    </main>
  ),
}

function ProfileFrequencyFeed() {
  const viewer = usePreferenceFixture()
  const [view, setView] = useState<'main' | 'following'>('main')
  const author = 'https://town.example/users/river'
  const subscription = 'river-follow'
  const local = '@avery:heardme.app'
  const remotePosts = [1, 2, 3, 4].map((i) => ({
    author,
    subscription,
    photos: [],
    href: author + '/' + i,
    activity_id: author + '/' + i,
    object_id: author + '/' + i,
    published: new Date(2026, 9, i <= 2 ? 31 : 30, 16 - i).toISOString(),
    totals: { likes: i },
    body: 'River update ' + i,
  }))
  const localPosts = [1, 2].map((i) => ({
    ...posts[1]!,
    herdName: undefined,
    author: local,
    authorName: 'Avery',
    eventId: '$local' + i,
    ts: NOW - i * HOUR,
    body: 'Avery update ' + i,
  }))
  const items = homeViewPosts(
    localPosts,
    view,
    viewer.userId,
    { followed: new Set([local]), connected: new Set() },
    { remotePosts },
  )
  return (
    <main className="home-shell">
      <div className="flex flex-wrap gap-4">
        <button onClick={() => setView('main')}>Latest</button>
        <button onClick={() => setView('following')}>Followed</button>
        <ProfileFrequency heard={viewer} source={subscription} label="@river@town.example" />
      </div>
      <div className="home-feed">
        <PostList
          heard={viewer}
          posts={
            view === 'main'
              ? latestPosts(items, viewer, new Date(2026, 9, 31, 16).getTime())
              : items
          }
          presentation="home"
          roomIds={[]}
        />
      </div>
    </main>
  )
}
export const ProfileFrequencyOptions: Story = { render: () => <ProfileFrequencyFeed /> }

function AccountToolsExample() {
  const fixture = usePreferenceFixture()
  const [viewer] = useState(
    () =>
      ({
        ...fixture,
        relationTo: () => 'connected',
        matrix: {
          ...fixture.matrix,
          getAccessToken: () => 'storybook',
          isUserIgnored: () => false,
        },
      }) as unknown as HeardClient,
  )
  const [human, toggle] = useState(false)
  const excluded = useAccountFilter(viewer, human)
  const author = 'https://town.example/users/observatory'
  const items = homeViewPosts(
    [post('shore', 'Coastal walks', 'River', 'The path along the shore is open again.', 2, 0, 0)],
    'main',
    viewer.userId,
    { followed: new Set(), connected: new Set() },
    {
      remotePosts: [
        {
          author,
          subscription: 'sky',
          activity_id: author + '/1',
          object_id: author + '/1',
          href: author + '/1',
          photos: [],
          body: 'Sunrise tomorrow is at 6.15 am.',
          published: new Date(NOW).toISOString(),
        },
      ],
    },
  )
  return (
    <main className="home-shell">
      <div className="px-4">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={human} onChange={() => toggle(!human)} />
          Human
        </label>
        <FeedBlocks heard={viewer} />
      </div>
      <div className="home-feed">
        <PostList
          heard={viewer}
          presentation="home"
          posts={filterAccounts(items, excluded, human)}
          humanOnly={human}
          roomIds={[]}
        />
      </div>
    </main>
  )
}
export const AccountTools: Story = { render: () => <AccountToolsExample /> }
export const LabelReviews: Story = {
  render: () => (
    <main className="mx-auto max-w-3xl p-4">
      <ModeratorWorkspace />
    </main>
  ),
}
