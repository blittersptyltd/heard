import { Suspense } from 'react'
import { PostDisclosure, BlurredPhoto } from './post-disclosure'
import { RepostContent } from './shared-post-author'
import { QuotedPost } from './quoted-post'
import { publicBoosts } from '@/lib/server/activitypub/boosts'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { HeardMark } from './heard-mark'
import { PublicFederatedDiscussion } from '@/components/federated-discussion'
import Link from 'next/link'
import { ImageCarousel } from '@/components/image-carousel'
import {
  matrixGet,
  loadProfileAvatar,
  profileMessages,
  publicDisplayName,
  resolvePublicPosts,
  type PublicEvent,
  type PublicProfile,
} from '@/lib/server/public-profile'
import { username as pilotUsername, domain } from '@/lib/server/activitypub/protocol'
import {
  readProfileActor,
  resolveProfileRoom,
  type ActorRoom,
} from '@/lib/server/activitypub/actors'
import { historicallyPublic, publicPhoto } from '@/lib/server/activitypub/source'
import { actorForPost } from '@/lib/server/activitypub/store'
import { POST_AUDIENCE_POINTER } from '@heard/core/post-identity'
import { FediverseHandle } from './fediverse-handle'
import { Avatar } from '@/components/person'

async function checkedPosts(posts: PublicProfile['posts'], scope: ActorRoom) {
  const base = '/_matrix/client/v3/rooms/' + encodeURIComponent(scope.room_id)
  const allowed = await Promise.all(
    posts.map((post) => historicallyPublic(base, post.eventId, scope)),
  )
  return posts.filter((_, index) => allowed[index])
}

function when(ts: number): string {
  return new Date(ts).toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export async function loadVisitorProfile(username: string, requested?: string | string[]) {
  const scope = await resolveProfileRoom(username)
  if (!scope) return null
  const userId = '@' + username + ':' + domain
  const [found, events, avatarUrl] = await Promise.all([
    readProfileActor(scope),
    profileMessages(scope.room_id, userId).then(async (response) =>
      response.ok ? ((await response.json()) as { chunk: PublicEvent[] }).chunk : null,
    ),
    username === pilotUsername ? loadProfileAvatar(userId).catch(() => null) : null,
  ])
  if (!found || !events) return null
  const { profile } = found
  const base = '/_matrix/client/v3/rooms/' + encodeURIComponent(profile.roomId)
  const candidates = resolvePublicPosts(events, userId)
  // Permalinks need an exact match. For normal visits, check the first
  // screen first. Never hand unchecked events to a client component.
  const limit = requested ? candidates.length : 4
  const [first, displayName] = await Promise.all([
    checkedPosts(candidates.slice(0, limit), scope),
    publicDisplayName(userId, profile.displayName),
  ])
  let posts = first
  const rest = candidates.slice(limit)
  if (!posts.length && rest.length) posts = await checkedPosts(rest, scope)
  if (
    typeof requested === 'string' &&
    requested.startsWith('$') &&
    !posts.some((post) => post.eventId === requested || post.originalId === requested)
  ) {
    if (requested.length <= 255) {
      const mapping = await matrixGet(
        base + '/state/' + POST_AUDIENCE_POINTER + '/' + encodeURIComponent(requested),
      )
      const pointer = mapping.ok ? await mapping.json() : null
      const id =
        typeof pointer?.event_id === 'string' && !pointer.withdrawn ? pointer.event_id : requested
      const mapped = id !== requested
      const enrolled = mapped ? null : await actorForPost(profile.roomId, profile.userId)
      const older =
        mapped || (enrolled?.enabled && enrolled.room_id === profile.roomId)
          ? await publicPhoto(profile.roomId, id, 0, scope)
          : null
      if (older && (older.eventId === requested || older.originalId === requested))
        posts = [older, ...posts]
    }
  }

  const selected =
    typeof requested === 'string' &&
    posts.find((p) => p.eventId === requested || p.originalId === requested)
  if (selected) posts = [selected, ...posts.filter((p) => p.eventId !== selected.eventId)]

  return {
    ...profile,
    displayName,
    avatarUrl: avatarUrl ?? profile.avatarUrl,
    posts,
    more: first.length && rest.length ? () => checkedPosts(rest, scope) : undefined,
  }
}

async function VisitorReposts({
  username,
  name,
  empty,
}: {
  username: string
  name: string
  empty: boolean
}) {
  const boosts = federationEnabled() ? await publicBoosts([username]).catch(() => null) : []
  if (!boosts) return <p role="status">Reposts are temporarily unavailable.</p>
  if (!boosts.length && empty)
    return <p className="mt-6 text-sm text-gray-500 dark:text-gray-400">No public posts yet.</p>
  return boosts.map((boost) => (
    <article
      key={boost.id}
      className="visitor-post relative isolate rounded-2xl border border-gray-500/20 p-5"
    >
      <RepostContent original={boost} body={boost.body} credit={name + ' reposted'} />
    </article>
  ))
}

export function VisitorProfile({
  profile,
  username,
  cards = false,
  herd = false,
}: {
  profile:
    | (PublicProfile & {
        more?: () => Promise<PublicProfile['posts']>
      })
    | null
  username: string
  herd?: boolean
  cards?: boolean
}) {
  if (!profile) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6 lg:p-8">
        <h1 className="text-2xl font-semibold tracking-tight">Not public</h1>
        <p data-testid="public-status" className="mt-2 text-gray-600 dark:text-gray-300">
          This profile is not public. If you know them, ask for their heard link to connect.
        </p>
        <Link href="/" className="mt-8 text-sm underline">
          heard
        </Link>
      </main>
    )
  }

  const posts = profile.posts
  return (
    <main
      className={
        cards ? 'visitor-profile-cards' : 'mx-auto flex min-h-dvh max-w-md flex-col p-6 lg:p-8'
      }
    >
      {cards && (
        <Link href="/" className="mb-5 inline-flex min-h-11 items-center gap-2 text-xl font-bold">
          <HeardMark size={24} />
          heard
        </Link>
      )}
      <div className={cards ? 'visitor-profile-grid' : undefined}>
        <section className={cards ? 'profile-tile !aspect-auto' : undefined}>
          <header className="flex items-center gap-4">
            <Avatar
              heard={null}
              mxc={null}
              name={profile.displayName}
              userId={profile.userId}
              aiIndicator={!herd}
              size={64}
              enlarge
              src={
                profile.avatarUrl
                  ? `/api/public-media?mxc=${encodeURIComponent(profile.avatarUrl)}`
                  : undefined
              }
            />
            <div className="min-w-0">
              <h1
                data-testid="public-name"
                className="truncate text-2xl font-semibold tracking-tight"
              >
                {profile.displayName}
              </h1>
              {herd ? (
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {profile.userId.replace(':', '@')}
                </p>
              ) : (
                <FediverseHandle userId={profile.userId} />
              )}
            </div>
          </header>
          <p data-testid="public-status" className="mt-4 text-sm text-gray-500 dark:text-gray-400">
            Public posts.{' '}
            <Link href={cards ? '/login' : `/u/${username}`} className="underline">
              Log in
            </Link>{' '}
            to follow and comment.
          </p>
          {profile.details?.bio && (
            <p data-testid="public-bio" className="mt-4 text-sm whitespace-pre-wrap break-words">
              {profile.details.bio}
            </p>
          )}
          {profile.details?.intro?.url && (
            <video
              controls
              playsInline
              preload="none"
              aria-label="Profile introduction"
              className="mt-4 max-h-80 w-full rounded-lg"
              src={`/api/public-media?mxc=${encodeURIComponent(profile.details.intro.url)}`}
              poster={
                profile.details.intro.thumbnail?.url
                  ? `/api/public-media?mxc=${encodeURIComponent(profile.details.intro.thumbnail.url)}`
                  : undefined
              }
            />
          )}
        </section>
        {posts.length > 0 && (
          <ol
            data-testid="public-posts"
            className={cards ? 'contents' : 'mt-4 divide-y divide-gray-200 dark:divide-gray-800'}
          >
            <VisitorItems posts={posts} profile={profile} cards={cards} herd={herd} />
            {profile.more && (
              <Suspense fallback={null}>
                <OlderItems more={profile.more} profile={profile} cards={cards} herd={herd} />
              </Suspense>
            )}
          </ol>
        )}
        {herd ? (
          !posts.length && <p>No public posts yet.</p>
        ) : (
          <Suspense
            fallback={
              <p role="status" className="text-sm text-muted-foreground">
                Loading reposts…
              </p>
            }
          >
            <VisitorReposts username={username} name={profile.displayName} empty={!posts.length} />
          </Suspense>
        )}
      </div>
    </main>
  )
}

type ItemProps = { profile: PublicProfile; cards: boolean; herd: boolean }

async function OlderItems({
  more,
  ...props
}: ItemProps & { more: () => Promise<PublicProfile['posts']> }) {
  const posts = await more().catch(() => null)
  if (!posts) return <li role="status">Older posts are temporarily unavailable.</li>
  return <VisitorItems {...props} posts={posts} older />
}

function VisitorItems({
  posts,
  profile,
  cards,
  herd,
  older = false,
}: ItemProps & { posts: PublicProfile['posts']; older?: boolean }) {
  return posts.map((post, index) => (
    <li
      id={`post-${post.originalId ?? post.eventId}`}
      key={post.eventId}
      className={
        cards
          ? 'visitor-post' + (post.images.length || post.videos?.length ? '' : ' text-tile')
          : 'py-4'
      }
    >
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {cards && (
          <span className="me-2 font-medium">
            {herd && 'author' in post ? String(post.author) : profile.displayName}
          </span>
        )}
        {when(post.ts)}
        {post.editedAt ? ' · Edited' : ''}
      </p>
      <PostDisclosure
        contentWarning={post.contentWarning}
        photoCount={post.images.length}
        hasVideo={!!post.videos?.length}
        photoPreview={
          <BlurredPhoto
            src={
              post.images[0] && '/api/public-media?mxc=' + encodeURIComponent(post.images[0].url)
            }
          />
        }
        sensitive={
          post.sensitive && Boolean(post.images.length || post.videos?.length || post.quote)
        }
        caption={post.body && <p className="mt-2 text-base whitespace-pre-wrap">{post.body}</p>}
      >
        {!cards && !post.sensitive && post.body ? (
          <p className="mt-2 text-base whitespace-pre-wrap">{post.body}</p>
        ) : null}
        {post.videos?.map((video) => (
          <video
            key={video.url}
            controls
            playsInline
            preload="none"
            aria-label="Video player"
            className="mt-3 max-h-[65dvh] w-full rounded-lg bg-black"
            src={`/api/public-media?mxc=${encodeURIComponent(video.url)}`}
            poster={
              video.thumbnailUrl
                ? `/api/public-media?mxc=${encodeURIComponent(video.thumbnailUrl)}`
                : undefined
            }
          />
        ))}
        {post.images.length ? (
          <ImageCarousel>
            {post.images.map((image, i) => (
              <picture key={image.url} className="contents">
                {image.mimetype !== 'image/gif' &&
                  (image.thumbnailUrl || Math.max(image.w ?? 0, image.h ?? 0) > 1200) && (
                    <source
                      media="(max-width: 767px)"
                      srcSet={
                        image.thumbnailUrl
                          ? '/api/public-media?mxc=' + encodeURIComponent(image.thumbnailUrl)
                          : '/api/public-media?preview=mobile&mxc=' + encodeURIComponent(image.url)
                      }
                    />
                  )}
                <img
                  loading={!older && index < 4 && i === 0 ? 'eager' : 'lazy'}
                  fetchPriority={!older && index < 4 && i === 0 ? 'high' : 'auto'}
                  width={image.w}
                  height={image.h}
                  src={`/api/public-media?mxc=${encodeURIComponent(image.url)}`}
                  alt={
                    image.description ??
                    (post.images.length > 1 ? `Photo ${i + 1} of ${post.images.length}` : '')
                  }
                  className={
                    post.images.length > 1
                      ? 'h-full w-full object-contain'
                      : 'w-full rounded-lg object-cover'
                  }
                />
              </picture>
            ))}
          </ImageCarousel>
        ) : null}
        {(cards || post.sensitive) && post.body ? (
          <p className="mt-2 text-base whitespace-pre-wrap">{post.body}</p>
        ) : null}
        {post.quote && (
          <QuotedPost
            original={post.quote}
            writer={herd && 'author' in post ? String(post.author) : profile.userId}
          />
        )}
      </PostDisclosure>
      <PublicFederatedDiscussion
        eventId={post.eventId}
        roomId={profile.roomId}
        author={profile.userId}
      />
    </li>
  ))
}
