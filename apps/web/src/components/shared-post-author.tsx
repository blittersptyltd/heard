'use client'
import { useLocalAccountTypes } from '@/lib/client/account-types'
import type { HeardClient } from '@heard/core'
import { AccountBadge } from './account-badge'
import { useEffect, useState, type ReactNode } from 'react'
import { readableName, profileFor, profileHandle, type Profile } from '@/lib/client/remote-profile'
import { PostDisclosure, BlurredPhoto } from './post-disclosure'
import { firstLink } from '@heard/core/links'
import type { HeardPost } from '@heard/core'
import { PostLinkPreview } from './link-preview'
import { ImageCarousel } from './image-carousel'
import { Avatar } from './person'
import { handleOf, localpart } from '@/lib/client/profile'
import { PostIcon } from './post-icon'

interface OriginalAuthor {
  heard?: HeardClient
  author: string
  remoteRepostId?: string
  discussionProfile?: string
  displayName?: string
  avatarUrl?: string | null
}

export function SharedPostAuthor({
  heard,
  author,
  displayName,
  avatarUrl,
  remoteRepostId,
  discussionProfile,
}: OriginalAuthor) {
  const kinds = useLocalAccountTypes(heard ?? null, author)
  const [loaded, setLoaded] = useState<{ author: string; profile: Profile }>()
  const profile = loaded?.author === author ? loaded.profile : undefined
  useEffect(() => {
    if (!author.startsWith('https://') || (!remoteRepostId && !discussionProfile)) return
    const url = new URL(
      discussionProfile ??
        '/api/activitypub/reposts?profile=' + encodeURIComponent(remoteRepostId!),
      location.origin,
    )
    let active = true
    void profileFor(null, author, url.searchParams.toString(), url.pathname).then((profile) => {
      if (active) setLoaded({ author, profile })
    })
    return () => {
      active = false
    }
  }, [author, discussionProfile, remoteRepostId])
  displayName = readableName(profile?.name) || readableName(displayName)
  const loading =
    author.startsWith('https://') &&
    !profile &&
    !displayName &&
    (remoteRepostId || discussionProfile)
  avatarUrl = profile?.avatar || avatarUrl
  const remote = author.startsWith('https://') ? new URL(author) : null
  const handle = remote ? profileHandle(remote, profile) : handleOf(author)
  return (
    <a
      target={remote ? '_blank' : undefined}
      title={remote ? handle : undefined}
      href={profile?.profile ?? remote?.href ?? '/u/' + encodeURIComponent(localpart(author))}
      rel={remote ? 'external nofollow noreferrer' : undefined}
      className="pointer-events-auto inline-flex max-w-full items-center gap-2 align-middle text-sm hover:underline"
    >
      <Avatar
        heard={null}
        mxc={null}
        src={avatarUrl ?? undefined}
        size={24}
        name={displayName || handle}
      />
      <span className="min-w-0 truncate font-medium underline decoration-current/30 underline-offset-2">
        {loading ? (
          <span
            aria-label="Loading profile"
            className="inline-block h-3 w-24 max-w-full rounded bg-gray-500/20"
          />
        ) : (
          displayName || handle
        )}
      </span>
      <AccountBadge
        heard={heard}
        compact
        author={author}
        kind={profile?.accountType ?? kinds.get(author)}
      />
      {displayName && displayName !== handle && (
        <span className="min-w-0 truncate text-xs opacity-70">{handle}</span>
      )}
    </a>
  )
}

export function RepostContent({
  heard,
  original,
  body,
  credit,
}: {
  heard?: HeardClient
  original: NonNullable<HeardPost['repost']>
  body: string
  credit: ReactNode
}) {
  const photos = original.photos ?? []
  const caption = (
    <a
      className="mt-2 block text-left after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2"
      href={original.href}
      aria-label={
        original.author.startsWith('https://')
          ? 'Open original post'
          : 'Open original post by ' + (original.displayName || handleOf(original.author))
      }
    >
      <p className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</p>
    </a>
  )
  return (
    <>
      {typeof credit === 'string' ? (
        <p className="mb-2 flex items-center gap-1.5 text-xs opacity-70">
          <PostIcon name="repost" />
          {credit}
        </p>
      ) : (
        <div className="mb-2">{credit}</div>
      )}
      <div className="relative z-10 w-fit max-w-full">
        <SharedPostAuthor {...original} heard={heard} />
      </div>
      <PostDisclosure
        key={original.href}
        photoCount={photos.length}
        mediaWidth={photos[0]?.width}
        mediaHeight={photos[0]?.height}
        photoPreview={<BlurredPhoto src={photos[0]?.src} />}
        contentWarning={original.contentWarning}
        sensitive={
          original.sensitive && Boolean(photos.length || original.preview || firstLink(body))
        }
        caption={<p className="mt-2 line-clamp-4 whitespace-pre-wrap">{body}</p>}
      >
        {!original.sensitive && caption}
        {photos.length ? (
          <div className={photos.length > 1 ? 'relative' : undefined}>
            <ImageCarousel>
              {photos.map((photo, i) => {
                const image = (
                  <img
                    loading="lazy"
                    src={photo.src}
                    alt={photo.alt}
                    width={photo.width}
                    height={photo.height}
                    className="h-full max-h-96 w-full rounded-lg object-contain"
                  />
                )
                return photos.length === 1 ? (
                  <div key={i}>{image}</div>
                ) : (
                  <a
                    key={i}
                    className="block h-full"
                    aria-label={'Open original photo ' + (i + 1)}
                    href={original.href}
                  >
                    {image}
                  </a>
                )
              })}
            </ImageCarousel>
          </div>
        ) : null}
        {original.sensitive && caption}
        <div className="relative">
          <PostLinkPreview heard={null} body={body} preview={original.preview} />
        </div>
      </PostDisclosure>
    </>
  )
}
