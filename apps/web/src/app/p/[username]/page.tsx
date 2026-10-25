import Link from 'next/link'
import { ImageCarousel } from '@/components/image-carousel'
import { loadPublicProfile } from '@/lib/server/public-profile'
import { handleOf } from '@/lib/client/profile'

const SERVER_NAME = process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost'

export const dynamic = 'force-dynamic'

function when(ts: number): string {
  return new Date(ts).toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/** Logged-out view of a public profile. Reading needs no account; commenting does. */
export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ username: string }>
}) {
  const { username } = await params
  const safe = /^(?:ai\.)?[a-z0-9_]{3,32}$/.test(username) ? username : null
  const profile = safe ? await loadPublicProfile(safe, SERVER_NAME).catch(() => null) : null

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

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col p-6 lg:p-8">
      <header className="flex items-center gap-4">
        {profile.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- proxied public media
          <img
            src={`/api/public-media?mxc=${encodeURIComponent(profile.avatarUrl)}`}
            alt=""
            className="h-16 w-16 rounded-full object-cover"
          />
        ) : (
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gray-200 text-xl font-medium dark:bg-gray-800">
            {profile.displayName.charAt(0).toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <h1 data-testid="public-name" className="truncate text-2xl font-semibold tracking-tight">
            {profile.displayName}
            {profile.userId.startsWith('@ai.') ? ' · AI' : ''}
          </h1>
          <p className="truncate text-sm text-gray-500 dark:text-gray-400">
            {handleOf(profile.userId)}
          </p>
        </div>
      </header>
      <p data-testid="public-status" className="mt-4 text-sm text-gray-500 dark:text-gray-400">
        Public posts.{' '}
        <Link href={`/u/${username}`} className="underline">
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
      {profile.details?.animation?.url && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm">Animated avatar</summary>
          <video
            controls
            muted
            loop
            playsInline
            preload="none"
            aria-label="Animated avatar"
            className="mt-2 h-24 w-24 rounded-full object-cover"
            src={`/api/public-media?mxc=${encodeURIComponent(profile.details.animation.url)}`}
          />
        </details>
      )}
      {profile.posts.length === 0 ? (
        <p className="mt-6 text-sm text-gray-500 dark:text-gray-400">No public posts yet.</p>
      ) : (
        <ol
          data-testid="public-posts"
          className="mt-4 divide-y divide-gray-200 dark:divide-gray-800"
        >
          {profile.posts.map((post) => (
            <li key={post.eventId} className="py-4">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {when(post.ts)}
                {post.editedAt ? ' · Edited' : ''}
              </p>
              {post.body ? <p className="mt-2 text-base whitespace-pre-wrap">{post.body}</p> : null}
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
                    // eslint-disable-next-line @next/next/no-img-element -- proxied public media
                    <img
                      key={image.url}
                      src={`/api/public-media?mxc=${encodeURIComponent(image.url)}`}
                      alt={post.images.length > 1 ? `Photo ${i + 1} of ${post.images.length}` : ''}
                      className={
                        post.images.length > 1
                          ? 'h-full w-full object-contain'
                          : 'w-full rounded-lg object-cover'
                      }
                    />
                  ))}
                </ImageCarousel>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </main>
  )
}
