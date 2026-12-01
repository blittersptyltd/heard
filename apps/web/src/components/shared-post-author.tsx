import { Avatar } from './person'
import { handleOf, localpart } from '@/lib/client/profile'
import { PostIcon } from './post-icon'

interface OriginalAuthor {
  author: string
  displayName?: string
  avatarUrl?: string | null
}

export function SharedPostAuthor({ author, displayName, avatarUrl }: OriginalAuthor) {
  const handle = handleOf(author)
  return (
    <a
      href={'/u/' + encodeURIComponent(localpart(author))}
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
        {displayName || handle}
      </span>
      {displayName && displayName !== handle && (
        <span className="min-w-0 truncate text-xs opacity-70">{handle}</span>
      )}
    </a>
  )
}

export function RepostContent({
  original,
  body,
  credit,
}: {
  original: OriginalAuthor & { href: string }
  body: string
  credit: string
}) {
  return (
    <>
      <p className="mb-2 flex items-center gap-1.5 text-xs opacity-70">
        <PostIcon name="repost" />
        {credit}
      </p>
      <SharedPostAuthor {...original} />
      <a className="mt-2 block text-left" href={original.href}>
        <p className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</p>
        <span className="mt-2 inline-flex min-h-11 items-center text-sm underline">
          Open original post
        </span>
      </a>
    </>
  )
}
