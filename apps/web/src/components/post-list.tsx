'use client'

import { RemotePostPhoto } from './remote-post-photos'
import { MessagePresentation, MessageActions, FormattedMessage } from './message-markdown'
import { ComposerSubmitButton } from './composer-submit-button'
import { PlayIcon } from './play-icon'
import { PostMarkdown } from './post-markdown'
import { QuotedPost } from './quoted-post'
import { PostFocusView, PostReadingView } from './post-reading-view'
import { hasMarkdownFormatting } from '@/lib/markdown-formatting'
import { createPortal } from 'react-dom'

import { isPersonaUserId, previewText, truncateGraphemes } from '@heard/core'

import Link from 'next/link'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type FormEvent,
} from 'react'
import {
  profilePostEditions,
  isProfileRoomOf,
  loadConnectionsActivity,
  unreact,
  POST_AUDIENCE_POINTER,
  QUICK_REACTIONS,
  canDeletePost,
  deletePost,
  feedRooms,
  loadOlder,
  UploadTooLargeError,
  comment,
  commentImage,
  editComment,
  commentCount,
  comments,
  heardGroupState,
  localpart,
  memberDisplayName,
  isAgentUserId,
  reactions,
  toggleReaction,
  type HeardClient,
  type HeardComment,
  type HeardPost,
} from '@heard/core'
import { checkGroupRules } from '@/lib/client/group-rules'
import { Avatar } from '@/components/person'
import { AiPersonaIcon } from '@/components/ai-persona-icon'
import {
  AttachmentImage,
  AttachmentReadyContext,
  attachmentPreviewKey,
  isAttachmentPreviewCached,
} from '@/components/attachment-image'
import {
  attachLinkPreview,
  ComposerLinkPreview,
  MessageLinkPreview,
  PostLinkPreview,
  useLinkPreviewDraft,
} from '@/components/link-preview'
import { PostComposer } from '@/components/post-composer'
import { AttachmentVideo } from '@/components/attachment-video'
import { PostImages } from '@/components/post-images'
import { PostIcon } from './post-icon'
import { MentionText, CommentMentionInput, activeMentionIds } from '@/components/mention-text'
import {
  useFederatedDiscussion,
  RemoteReplies,
  RepostAction,
  type RemoteDiscussion,
} from './federated-discussion'
import { HeartAction, CommentAction } from './post-engagement'
import { PostPersonalActions } from './post-personal-actions'
import { LikePeople } from '@/components/like-people'
import { ProfileHoverLink } from '@/components/profile-hover-link'
import { EmojiPicker } from '@/components/emoji-picker'
import { DropHint } from '@/components/drop-hint'
import { PhotoPicker } from '@/components/photo-picker'
import { prepareImage } from '@/lib/client/images'
import { FeedSkeleton, Spinner } from '@/components/feed-loading'
import { FEED_PAGE, FEED_PREFETCH, feedWindow, scrollRoot } from '@/lib/client/feed-window'
import {
  pastedImages,
  rejectedFilesMessage,
  splitAttachable,
  useFileDrop,
} from '@/lib/client/file-drop'

/** Photos one comment can carry; each is sent as its own threaded image. */
export const MAX_COMMENT_PHOTOS = 4

export function when(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/**
 * Where a post's herd name goes. By default it links to the herd page; the Herds feed provides
 * a handler so it opens the herd's details panel instead (the tap equivalent of a swipe right).
 */
export const HerdLinkContext = createContext<((roomId: string, name: string) => void) | null>(null)

function HerdLink({ post, name, className }: { post: HeardPost; name: string; className: string }) {
  const openDetails = useContext(HerdLinkContext)
  if (openDetails)
    return (
      <button
        type="button"
        data-testid="post-group-link"
        aria-haspopup="dialog"
        aria-label={`${name}: herd details`}
        className={className}
        onClick={() => openDetails(post.roomId, name)}
      >
        {name}
      </button>
    )
  return (
    <Link
      href={`/g/${encodeURIComponent(post.roomId)}`}
      data-testid="post-group-link"
      className={className}
    >
      {name}
    </Link>
  )
}

const MOBILE_QUERY = '(max-width: 1023px)'
function subscribeMobile(callback: () => void) {
  const query = window.matchMedia(MOBILE_QUERY)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}
const mobileSnapshot = () => window.matchMedia(MOBILE_QUERY).matches
const serverMobileSnapshot = () => false

type PostAudience = 'public' | 'connections' | 'group'

function postAudience(post: HeardPost, group: ReturnType<typeof heardGroupState>): PostAudience {
  if (group?.kind === 'profile') return group.audience === 'everyone' ? 'public' : 'connections'
  if (!post.wasEncrypted) return 'public'
  return group?.kind === 'shared' || post.herdName ? 'group' : 'connections'
}

function PostAiIcon({ author }: { author: string }) {
  return isPersonaUserId(author) ? (
    <AiPersonaIcon className="inline-block h-4 w-4 shrink-0 align-middle text-violet-700 dark:text-violet-300" />
  ) : null
}

export function PostAudienceIcon({ audience }: { audience: PostAudience }) {
  const label =
    audience === 'public' ? 'Public' : audience === 'group' ? 'Group members' : 'Connections'
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid={audience === 'public' ? 'public-badge' : 'post-audience'}
      className="inline-flex shrink-0 items-center align-middle text-muted-foreground"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {audience === 'public' ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <ellipse cx="12" cy="12" rx="4" ry="9" />
            <path d="M3 12h18" />
          </>
        ) : (
          <>
            <circle cx={audience === 'group' ? '9' : '12'} cy="8" r="3.5" />
            <path
              d={audience === 'group' ? 'M2 21v-2a7 7 0 0 1 14 0v2' : 'M5 21v-2a7 7 0 0 1 14 0v2'}
            />
            {audience === 'group' ? (
              <path d="M17 4.5a3.5 3.5 0 0 1 0 7M19 14a6 6 0 0 1 3 5v2" />
            ) : null}
          </>
        )}
      </svg>
    </span>
  )
}

export function PostList({
  heard,
  posts: incomingPosts,
  showAuthor = true,
  roomIds,
  leading,
  presentation = 'profile',
  allowEdit = true,
  allowEngagement = true,
  loading = false,
  incomplete = false,
}: {
  heard: HeardClient
  posts: HeardPost[]
  showAuthor?: boolean
  roomIds?: string[]
  leading?: ReactNode
  presentation?: 'home' | 'profile' | 'stream'
  allowEdit?: boolean
  allowEngagement?: boolean
  /** The caller is still fetching posts (Herds: public herds from the server). */
  loading?: boolean
  /** Access or decryption is incomplete; do not claim the feed is empty or caught up. */
  incomplete?: boolean
}) {
  const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, serverMobileSnapshot)
  // Sync can briefly include an acknowledged send in both pending and live events.
  const posts = profilePostEditions(incomingPosts)
  const scope = JSON.stringify(
    (roomIds ?? feedRooms(heard.matrix).map((room) => room.roomId)).toSorted(),
  )
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('post'),
  )
  const [commentIntent, setCommentIntent] = useState(false)
  const selected = posts.find(
    (post) => post.eventId === selectedId || post.originalId === selectedId,
  )
  // Progressive rendering: a page of cards at first, more as the end nears the screen.
  const [limit, setLimit] = useState(FEED_PAGE)
  const shownCount = feedWindow(
    posts.length,
    limit,
    posts.findIndex((post) => post.eventId === selectedId || post.originalId === selectedId),
  )
  const shown = shownCount < posts.length ? posts.slice(0, shownCount) : posts
  const [readyCards, setReadyCards] = useState<Set<string>>(() => new Set())
  const markReady = useCallback((key: string) => {
    setReadyCards((previous) => (previous.has(key) ? previous : new Set(previous).add(key)))
  }, [])
  // Downloads may finish in any order; reveal only the contiguous ready prefix.
  const [alreadyRevealed, setAlreadyRevealed] = useState<Set<string>>(() => new Set())
  let blocked = false
  const revealed = shown.map((post) => {
    const photo = post.images[0] ?? post.videos?.[0]?.thumbnail
    const key = `${post.eventId}:${photo ? attachmentPreviewKey(photo) : ''}`
    if (photo && !isAttachmentPreviewCached(photo) && !readyCards.has(key)) blocked = true
    return alreadyRevealed.has(post.eventId) || !blocked
  })
  const newlyRevealed = shown.filter(
    (post, index) => revealed[index] && !alreadyRevealed.has(post.eventId),
  )
  if (newlyRevealed.length > 0) {
    setAlreadyRevealed(new Set([...alreadyRevealed, ...newlyRevealed.map((post) => post.eventId)]))
  }
  const more = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = more.current
    if (!element || shownCount >= posts.length) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit((l) => l + FEED_PAGE)
      },
      { root: scrollRoot(element), rootMargin: FEED_PREFETCH },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [shownCount, posts.length])
  const [history, setHistory] = useState<HistoryState | 'starting'>('starting')
  const waiting =
    posts.length === 0 &&
    (loading || (scope !== '[]' && (history === 'starting' || history === 'loading')))
  const trigger = useRef<HTMLButtonElement | null>(null)
  const close = useCallback(() => {
    setSelectedId(null)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }, [])
  const grid = useRef<HTMLOListElement>(null)
  const hasLeading = Boolean(leading)
  const postKeys = shown.map((post) => post.eventId).join(',')
  useLayoutEffect(() => {
    if (presentation !== 'home' || !grid.current) return
    const desktop = window.matchMedia('(min-width: 1024px)')
    const elements = Array.from(grid.current.children) as HTMLLIElement[]
    const resizeItems = (items: HTMLLIElement[]) => {
      // Read all changed sizes before writing, and leave unchanged cards alone.
      const spans = items.map((item) => {
        const content = item.firstElementChild as HTMLElement | null
        return desktop.matches && content
          ? `span ${Math.ceil((content.getBoundingClientRect().height + 16) / 24)}`
          : ''
      })
      items.forEach((item, index) => {
        const span = spans[index] ?? ''
        if (item.style.gridRowEnd !== span) item.style.gridRowEnd = span
      })
    }
    const resize = () => resizeItems(elements)
    const owners = new Map<Element, HTMLLIElement>()
    const observer = new ResizeObserver((entries) => {
      resizeItems(
        entries.flatMap((entry) => {
          const item = owners.get(entry.target)
          return item ? [item] : []
        }),
      )
    })
    for (const item of elements) {
      if (item.firstElementChild) {
        owners.set(item.firstElementChild, item)
        observer.observe(item.firstElementChild)
      }
    }
    desktop.addEventListener('change', resize)
    resize()
    return () => {
      observer.disconnect()
      desktop.removeEventListener('change', resize)
    }
  }, [presentation, postKeys, mobile, hasLeading])
  return (
    <div
      className={`post-layout ${presentation === 'home' ? 'home-presentation' : presentation === 'stream' ? 'stream-presentation' : ''}`}
    >
      <div
        className="feed-scroll min-w-0"
        tabIndex={presentation === 'home' ? 0 : undefined}
        aria-label={presentation === 'home' ? 'Post feed' : undefined}
        // Tracks how the feed got focus, so taps never draw a ring but keyboard focus does.
        onPointerDown={(event) => {
          event.currentTarget.dataset.pointerFocus = ''
        }}
        onKeyDown={(event) => {
          delete event.currentTarget.dataset.pointerFocus
        }}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return
          delete event.currentTarget.dataset.pointerFocus
        }}
      >
        <ol ref={grid} data-testid="posts" className="post-grid" aria-busy={waiting || undefined}>
          {leading ? (
            <li className="min-w-0 leading-tile">
              <div className="masonry-content">{leading}</div>
            </li>
          ) : null}
          {shown.map((post, index) =>
            post.remote ? (
              <li key={post.eventId} className="min-w-0">
                <article className="rounded-2xl border border-gray-500/20 p-5">
                  <a
                    className="block break-words font-medium"
                    href={post.remote.author}
                    rel="external nofollow"
                  >
                    {new URL(post.remote.author).pathname.split('/').filter(Boolean).at(-1)}@
                    {new URL(post.remote.author).host}
                  </a>
                  <p className="my-3 whitespace-pre-wrap">{post.body}</p>
                  {post.remote.photos.map((photo) => (
                    <RemotePostPhoto key={photo.src} heard={heard} {...photo} />
                  ))}
                  <a
                    className="inline-flex min-h-11 items-center text-sm underline"
                    href={post.remote.href}
                    rel="external nofollow"
                  >
                    Open original post
                  </a>
                </article>
              </li>
            ) : post.repost ? (
              <li key={post.eventId} className="min-w-0">
                <article className="rounded-2xl border border-gray-500/20 p-5">
                  <p className="mb-2 text-xs">{localpart(post.author)} reposted</p>
                  <a className="block min-h-11" href={post.repost.href}>
                    <strong>{localpart(post.repost.author)}</strong>
                    <p className="mt-2 line-clamp-4 whitespace-pre-wrap">{post.body}</p>
                    <span className="mt-3 block text-sm underline">Open original post</span>
                  </a>
                </article>
              </li>
            ) : (
              <PostTile
                key={post.eventId}
                revealed={revealed[index] ?? false}
                onReady={markReady}
                heard={heard}
                post={post}
                showAuthor={showAuthor}
                home={presentation !== 'profile'}
                mobile={mobile}
                selected={post.eventId === selectedId || post.originalId === selectedId}
                allowEngagement={allowEngagement}
                onOpen={(button, intent) => {
                  setCommentIntent(intent === 'comment')
                  trigger.current = button
                  setSelectedId(post.originalId ?? post.eventId)
                }}
              />
            ),
          )}
        </ol>
        {waiting ? (
          <FeedSkeleton />
        ) : posts.length === 0 && !incomplete ? (
          <p className="mt-4 text-sm text-gray-500">Nothing here yet.</p>
        ) : null}
        {shownCount < posts.length ? (
          <div ref={more} data-testid="feed-more" aria-hidden="true" className="h-px" />
        ) : (
          // Older posts from the server only once every post we have is on the page.
          <PostHistory
            key={scope}
            heard={heard}
            scope={scope}
            onState={setHistory}
            incomplete={incomplete}
          />
        )}
      </div>
      {selected
        ? createPortal(
            <PostItem
              key={selected.eventId}
              heard={heard}
              post={selected}
              showAuthor
              allowEdit={allowEdit}
              allowEngagement={
                allowEngagement &&
                heard.matrix.getRoom(selected.roomId)?.getMyMembership() === 'join'
              }
              focusComment={commentIntent}
              onCloseFocus={close}
            />,
            document.body,
          )
        : null}
    </div>
  )
}

function usePostDiscussion(post: HeardPost) {
  return useFederatedDiscussion(
    !post.wasEncrypted && !post.legacyMessage ? post.eventId : null,
    post.roomId,
    post.author,
  )
}

function PostTile({
  revealed,
  onReady,
  heard,
  post,
  showAuthor,
  selected,
  home,
  mobile,
  allowEngagement,
  onOpen,
}: {
  revealed: boolean
  onReady: (key: string) => void
  heard: HeardClient
  post: HeardPost
  showAuthor: boolean
  selected: boolean
  home: boolean
  mobile: boolean
  allowEngagement: boolean
  onOpen: (button: HTMLButtonElement, intent?: 'comment') => void
}) {
  const remote = usePostDiscussion(post)
  const room = heard.matrix.getRoom(post.roomId)
  // A herd this device has not joined: the server's counts, read-only.
  const count =
    (room ? commentCount(room, post.eventId) : (post.publicCounts?.comments ?? 0)) + remote.comments
  const tallies = room ? reactions(room, post.eventId, heard.userId) : []
  const photo = post.images[0] ?? post.videos?.[0]?.thumbnail
  const canEngage = allowEngagement && room?.getMyMembership() === 'join'
  const tile = useRef<HTMLLIElement>(null)
  const photoKey = photo ? attachmentPreviewKey(photo) : ''
  useEffect(() => {
    const element = tile.current
    if (revealed || !element) return
    let timeout: number | undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          // Bound the wait even for unavailable images or video previews.
          timeout = window.setTimeout(() => onReady(`${post.eventId}:${photoKey}`), 2500)
        }
      },
      { root: scrollRoot(element), rootMargin: FEED_PREFETCH },
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
      window.clearTimeout(timeout)
    }
  }, [revealed, onReady, post.eventId, photoKey])
  const ready = useCallback(
    (key: string) => {
      if (key === photoKey) onReady(`${post.eventId}:${key}`)
    },
    [photoKey, post.eventId, onReady],
  )
  return (
    <AttachmentReadyContext.Provider value={ready}>
      <li
        ref={tile}
        data-testid="post"
        data-event-id={post.eventId}
        data-revealed={revealed}
        inert={!revealed}
        aria-hidden={!revealed || undefined}
        className="min-w-0 feed-card-reveal"
        onPointerDownCapture={(event) => {
          if (mobile) event.currentTarget.dataset.pointerFocus = ''
        }}
        onKeyDownCapture={(event) => {
          delete event.currentTarget.dataset.pointerFocus
        }}
      >
        <div className="masonry-content">
          {home ? (
            <FeedPost
              remote={remote}
              heard={heard}
              post={post}
              mobile={mobile}
              selected={selected}
              allowEngagement={canEngage}
              onOpen={onOpen}
            />
          ) : (
            <div
              data-selected={selected}
              className={photo ? 'post-tile photo-tile' : 'post-tile text-tile'}
            >
              <button
                type="button"
                className="absolute inset-0 z-10 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-[-3px]"
                aria-label={`Open post: ${truncateGraphemes(post.body, 80) || 'Photo'}`}
                aria-haspopup="dialog"
                aria-expanded={selected}
                aria-controls={selected ? 'post-focus' : undefined}
                onClick={(event) => onOpen(event.currentTarget)}
              />
              {photo ? (
                <div className="tile-photo" data-testid="post-images">
                  <AttachmentImage heard={heard} attachment={photo} gifControls />
                </div>
              ) : null}
              <span className="tile-meta">
                {showAuthor ? (
                  <span className="truncate">
                    {room?.getMember(post.author)?.name ?? localpart(post.author)}
                  </span>
                ) : null}
                <PostAiIcon author={post.author} />
                <span>
                  {when(post.ts)}
                  {post.editedAt ? ' · Edited' : ''}
                </span>
                <PostAudienceIcon
                  audience={postAudience(post, room ? heardGroupState(room) : null)}
                />
                {post.question ? (
                  <span
                    data-testid="question-badge"
                    className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                  >
                    Question
                  </span>
                ) : null}
                {post.videos?.length ? (
                  <span className="inline-flex items-center gap-1">
                    <PlayIcon className="size-3" /> Video
                  </span>
                ) : null}
                {post.images.length > 1 ? <span>{post.images.length} photos</span> : null}
              </span>
              <div
                className={`tile-copy pointer-events-none ${!post.quote && post.body.length < 80 ? 'short-copy' : ''}`}
              >
                <FormattedMessage text={previewText(post.body, 800)} />
              </div>
              {post.quote && <QuotedPost original={post.quote} writer={post.author} />}
              <div
                className="tile-footer post-engagement-row pointer-events-none"
                style={{ zIndex: 20 }}
              >
                <CommentAction count={count} onClick={(button) => onOpen(button, 'comment')} />
                <RepostAction discussion={remote} heard={heard} />
                <span className="post-like-actions pointer-events-auto">
                  <HeartAction
                    heard={heard}
                    post={post}
                    enabled={canEngage}
                    pressed={tallies.find((t) => t.key === '❤️')?.mine ?? false}
                  />
                  <LikePeople
                    heard={heard}
                    roomId={post.roomId}
                    showZero
                    remoteLikes={remote.likes}
                    userIds={tallies.find((t) => t.key === '❤️')?.userIds ?? []}
                  />
                </span>
                <PostPersonalActions heard={heard} post={post} />
              </div>
            </div>
          )}
        </div>
      </li>
    </AttachmentReadyContext.Provider>
  )
}

function FeedPost({
  remote,
  heard,
  post,
  mobile,
  selected,
  allowEngagement,
  onOpen,
}: {
  remote: RemoteDiscussion
  mobile: boolean
  selected: boolean
  allowEngagement: boolean
  heard: HeardClient
  post: HeardPost
  onOpen: (button: HTMLButtonElement, intent?: 'comment') => void
}) {
  const openButton = useRef<HTMLButtonElement>(null)
  const gesture = useRef({ x: 0, y: 0, moved: false })
  const room = heard.matrix.getRoom(post.roomId)
  const member = room?.getMember(post.author)
  const name = member?.name ?? post.authorName ?? localpart(post.author)
  // A herd this device has not joined: the server's counts, read-only.
  const count =
    (room ? commentCount(room, post.eventId) : (post.publicCounts?.comments ?? 0)) + remote.comments
  const heart = room
    ? reactions(room, post.eventId, heard.userId).find((t) => t.key === '❤️')
    : undefined
  return (
    <MessagePresentation text={post.body} markdown>
      <article
        data-selected={selected}
        onPointerDownCapture={(event) => {
          gesture.current = { x: event.clientX, y: event.clientY, moved: false }
        }}
        onPointerMoveCapture={(event) => {
          if (Math.hypot(event.clientX - gesture.current.x, event.clientY - gesture.current.y) > 8)
            gesture.current.moved = true
        }}
        onPointerCancelCapture={() => {
          gesture.current.moved = true
        }}
        onClickCapture={(event) => {
          if (
            (event.target as HTMLElement).closest(
              'a, button, input, textarea, select, summary, video, dialog',
            )
          )
            return
          // Don't let image zoom handlers run in a feed preview, or interpret a swipe as a tap.
          event.stopPropagation()
          if (gesture.current.moved || window.getSelection()?.toString()) return
          if (openButton.current) onOpen(openButton.current)
        }}
        className={`feed-post mobile-post ${post.images.length || post.videos?.length ? 'mobile-photo-post' : 'text-tile'}`}
        aria-label={`Post by ${name}`}
      >
        <button
          ref={openButton}
          type="button"
          className="feed-open sr-only"
          aria-label={
            mobile ? 'Read post' : `Open post: ${truncateGraphemes(post.body, 80) || 'Photo'}`
          }
          aria-haspopup="dialog"
          aria-expanded={selected}
          aria-controls={selected ? 'post-focus' : undefined}
          onClick={(event) => onOpen(event.currentTarget)}
        />
        <div className="mobile-post-meta">
          <PostAuthor
            heard={heard}
            userId={post.author}
            name={name}
            avatarMxc={member?.getMxcAvatarUrl() ?? post.authorAvatarUrl ?? null}
          />
          <PostAiIcon author={post.author} />
          <span className="text-xs opacity-60">
            {when(post.ts)}
            {post.editedAt ? ' · Edited' : ''}
          </span>
          <PostAudienceIcon audience={postAudience(post, room ? heardGroupState(room) : null)} />
          {post.question ? (
            <span
              data-testid="question-badge"
              className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
            >
              Question
            </span>
          ) : null}
        </div>
        {((room && heardGroupState(room)?.kind === 'shared') || (!room && post.herdName)) && (
          <HerdLink
            post={post}
            name={room?.name || post.herdName || 'Herd'}
            className="block px-4 pb-3 text-xs text-gray-600 underline dark:text-gray-400"
          />
        )}
        {post.images.length > 0 && (
          <div className="mobile-post-media">
            <PostImages heard={heard} images={post.images} />
          </div>
        )}
        {!!post.videos?.length && (
          <div className="mobile-post-media mobile-post-videos">
            {post.videos.map((video) => (
              <AttachmentVideo
                key={video.file?.url ?? video.url}
                heard={heard}
                attachment={video}
              />
            ))}
          </div>
        )}
        <PostLinkPreview
          key={`${post.eventId}:${post.editedAt ?? 0}`}
          heard={heard}
          body={post.body}
          preview={post.preview}
        >
          {() =>
            post.body ? (
              <div
                className={`mobile-post-copy ${!post.quote && post.body.length < 80 ? 'short-copy' : ''}`}
              >
                <PostMarkdown
                  heard={heard}
                  text={previewText(post.body, post.images.length ? 300 : 800)}
                  mentions={post.mentions}
                />
              </div>
            ) : null
          }
        </PostLinkPreview>
        {post.quote && <QuotedPost original={post.quote} writer={post.author} />}
        <div className="mobile-post-actions post-engagement-row">
          <CommentAction count={count} onClick={(button) => onOpen(button, 'comment')} />
          <RepostAction discussion={remote} heard={heard} />
          <span className="post-like-actions">
            <HeartAction
              heard={heard}
              post={post}
              enabled={allowEngagement}
              pressed={heart?.mine ?? false}
            />
            <LikePeople
              heard={heard}
              roomId={post.roomId}
              showZero={!!room || !post.publicCounts?.likes}
              remoteLikes={remote.likes}
              userIds={heart?.userIds ?? []}
            />
            <PublicLikes room={room} post={post} />
          </span>
          <PostPersonalActions heard={heard} post={post} />
        </div>
      </article>
    </MessagePresentation>
  )
}

/** Like count from the server for a herd this device has not joined (names stay private). */
function PublicLikes({ room, post }: { room: unknown; post: HeardPost }) {
  if (room || !post.publicCounts?.likes) return null
  return (
    <span
      data-testid="public-likes"
      className="text-sm"
      aria-label={`${post.publicCounts.likes} likes`}
    >
      {post.publicCounts.likes}
    </span>
  )
}

type HistoryState = 'idle' | 'loading' | 'error' | 'done'

/** One loader per room set. Errors pause automatic loading until an explicit retry. */
function PostHistory({
  heard,
  scope,
  onState,
  incomplete = false,
}: {
  heard: HeardClient
  scope: string
  onState?: (state: HistoryState) => void
  incomplete?: boolean
}) {
  const sentinel = useRef<HTMLDivElement>(null)
  const loading = useRef(false)
  const initialized = useRef(new Set<string>())
  const [state, setState] = useState<HistoryState>('idle')
  useEffect(() => {
    onState?.(state)
  }, [state, onState])

  const next = useCallback(async () => {
    if (loading.current) return
    loading.current = true
    setState('loading')
    try {
      const ids: string[] = JSON.parse(scope)
      let more = false
      for (const id of ids) {
        const room = heard.matrix.getRoom(id)
        if (!room) continue
        if (initialized.current.has(id) && room.oldState.paginationToken === null) continue
        await loadOlder(heard.matrix, room, 30)
        initialized.current.add(id)
        if (room.oldState.paginationToken !== null) more = true
      }
      setState(more ? 'idle' : 'done')
    } catch {
      setState('error')
    } finally {
      loading.current = false
    }
  }, [heard, scope])

  useEffect(() => {
    if (state !== 'idle' || !sentinel.current) return
    // Fetch the first page even when navigation or existing cards put the sentinel offscreen.
    if (initialized.current.size === 0 && scope !== '[]') {
      void next()
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void next()
      },
      { root: scrollRoot(sentinel.current), rootMargin: FEED_PREFETCH },
    )
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [next, state, scope])

  return (
    <div ref={sentinel} data-testid="post-history" className="py-6 text-center text-sm">
      {state === 'loading' ? (
        <Spinner label="Loading older posts…" testId="history-spinner" />
      ) : (
        <p role="status">
          {state === 'done' && !incomplete ? 'You’re up to date.' : ''}
          {state === 'error' ? 'Could not load older posts.' : ''}
        </p>
      )}
      {state === 'idle' || state === 'error' ? (
        <button type="button" onClick={() => void next()} className="mt-2 underline">
          {state === 'error' ? 'Try again' : 'Load older'}
        </button>
      ) : null}
    </div>
  )
}

export function PostItem({
  heard,
  post,
  showAuthor,
  allowEdit,
  allowEngagement,
  inline = false,
  commentsInitiallyOpen,
  focusComment = false,
  onCloseFocus,
}: {
  heard: HeardClient
  post: HeardPost
  showAuthor: boolean
  allowEdit: boolean
  allowEngagement: boolean
  inline?: boolean
  commentsInitiallyOpen?: boolean
  focusComment?: boolean
  onCloseFocus?: () => void
}) {
  const remote = usePostDiscussion(post)
  const hasMarkdown = useMemo(() => hasMarkdownFormatting(post.body), [post.body])
  const room = heard.matrix.getRoom(post.roomId)
  const member = room?.getMember(post.author)
  const name = member?.name ?? post.authorName ?? localpart(post.author)
  const [open, setOpen] = useState(commentsInitiallyOpen ?? !inline)
  const [editing, setEditing] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [engagementError, setEngagementError] = useState('')
  const canRemove = canDeletePost(heard.matrix, post)
  const [text, setText] = useState('')
  const [mentions, setMentions] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const linkDraft = useLinkPreviewDraft(heard, text)
  const [photos, setPhotos] = useState<File[]>([])
  const photoPreviews = useMemo(() => photos.map((f) => URL.createObjectURL(f)), [photos])
  useEffect(() => () => photoPreviews.forEach((u) => URL.revokeObjectURL(u)), [photoPreviews])
  const photoPickerId = useId()
  function addPhotos(files: File[]): void {
    const { accepted, rejected } = splitAttachable(files, 'image')
    setEngagementError(rejected.length ? rejectedFilesMessage('image') : '')
    if (!accepted.length) return
    const next = [...photos, ...accepted]
    if (next.length > MAX_COMMENT_PHOTOS)
      setEngagementError(`Up to ${MAX_COMMENT_PHOTOS} photos per comment.`)
    setPhotos(next.slice(0, MAX_COMMENT_PHOTOS))
  }
  const commentDrop = useFileDrop({
    disabled: !allowEngagement || busy === 'comment',
    onFiles: addPhotos,
  })
  const tallies = room ? reactions(room, post.eventId, heard.userId) : []
  // A herd this device has not joined: the server's counts, read-only.
  const count =
    (room ? commentCount(room, post.eventId) : (post.publicCounts?.comments ?? 0)) + remote.comments
  const list = room && open ? comments(room, post.eventId) : []
  const group = room ? heardGroupState(room) : null
  const archivedRoom = post.connectionsThread
    ? heard.matrix.getRoom(post.connectionsThread.roomId)
    : post.originalId && !post.wasEncrypted && !post.herdName
      ? heard.matrix
          .getRooms()
          .find(
            (candidate) =>
              candidate.getMyMembership() === 'join' && isProfileRoomOf(candidate, post.author),
          )
      : null
  const archivePointer =
    archivedRoom && post.originalId
      ? archivedRoom.currentState.getStateEvents(POST_AUDIENCE_POINTER as never, post.originalId)
      : null
  const archive =
    post.connectionsThread ??
    (archivePointer?.getSender() === post.author && archivedRoom
      ? { roomId: archivedRoom.roomId, eventId: archivePointer.getContent().event_id as string }
      : null)
  const showArchive = !!archive && archivedRoom?.getMyMembership() === 'join'
  const archivedEventId = archive?.eventId
  const [archiveStatus, setArchiveStatus] = useState('')
  useEffect(() => {
    if (!open || !showArchive || !archivedEventId) return
    let active = true
    setArchiveStatus('Loading earlier activity…')
    loadConnectionsActivity(heard.matrix, archivedRoom, post.author, archivedEventId)
      .then(() => {
        if (active) setArchiveStatus('')
      })
      .catch(() => {
        if (active)
          setArchiveStatus('Some Connections activity could not be loaded on this device.')
      })
    return () => {
      active = false
    }
  }, [open, showArchive, heard, post.author, archivedRoom, archivedEventId])
  const earlierComments = open && showArchive ? comments(archivedRoom, archive.eventId) : []
  const earlierLikes =
    open && showArchive
      ? reactions(archivedRoom, archive.eventId, heard.userId).find((t) => t.key === '❤️')
      : undefined
  const commentIds = list.map((item) => item.eventId).join(',')
  const article = useRef<HTMLElement>(null)
  const [replyRequest, setReplyRequest] = useState(focusComment ? 1 : 0)
  useEffect(() => {
    if (!replyRequest || !open) return
    const frame = requestAnimationFrame(() => {
      const discussion = article.current?.querySelector<HTMLElement>('[data-testid="comments"]')
      const target =
        discussion?.querySelector<HTMLElement>(
          '[data-testid="comment-form"] textarea, [data-testid="comment-form"] input:not([type="file"])',
        ) ?? discussion
      const destination =
        discussion?.querySelector<HTMLElement>('.post-discussion-composer') ?? target
      destination?.scrollIntoView({ block: 'nearest' })
      target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [replyRequest, open])
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (!inline || params.get('post') !== post.eventId || params.has('event')) return
    const frame = requestAnimationFrame(() => article.current?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [inline, post.eventId])
  const focusedComment = useRef<string | null>(null)
  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get('event')
    const currentComments = room && open ? comments(room, post.eventId) : []
    if (
      !target ||
      focusedComment.current === target ||
      !currentComments.some((c) => c.eventId === target)
    )
      return
    const frame = requestAnimationFrame(() => {
      const element = document.getElementById(`comment-${target}`)
      element?.scrollIntoView({ block: 'center' })
      element?.focus({ preventScroll: true })
      if (element) focusedComment.current = target
    })
    return () => cancelAnimationFrame(frame)
  }, [open, post.eventId, room, commentIds])
  const audience = postAudience(post, group)

  async function onReact(key: string): Promise<void> {
    setBusy(key)
    setEngagementError('')
    try {
      await checkGroupRules(heard, post.roomId)
      await toggleReaction(heard.matrix, post.roomId, post.eventId, key)
    } catch {
      setEngagementError('Could not update your like. Try again.')
    } finally {
      setBusy(null)
    }
  }

  async function onComment(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!body && !photos.length) return
    setBusy('comment')
    setEngagementError('')
    let sent = 0
    try {
      await checkGroupRules(heard, post.roomId)
      for (const file of photos) {
        await commentImage(
          heard.matrix,
          post.roomId,
          post.eventId,
          await prepareImage(file),
          file.name || 'Photo',
        )
        sent++
      }
      setPhotos([])
      if (!body) return
      const target = heard.matrix.getRoom(post.roomId)
      const preview =
        linkDraft.preview && linkDraft.link && target
          ? await attachLinkPreview(heard, target, linkDraft.preview, linkDraft.link)
          : undefined
      await comment(
        heard.matrix,
        post.roomId,
        post.eventId,
        body,
        activeMentionIds(body, mentions),
        preview,
      )
      setMentions([])
      setText('')
    } catch (err) {
      // Photos that already went out leave the tray so a retry does not repeat them.
      if (sent) setPhotos((current) => current.slice(sent))
      setEngagementError(
        err instanceof UploadTooLargeError
          ? `That photo is too big. The limit is ${Math.round(err.limit / 1024 / 1024)} MB.`
          : 'Could not add your comment. Try again.',
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <MessagePresentation text={post.body} markdown={hasMarkdown}>
      <PostFocusView
        onActivate={() => setOpen(true)}
        onClose={onCloseFocus}
        author={
          showAuthor ? (
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <Link href={`/u/${localpart(post.author)}`} aria-label={name}>
                <Avatar
                  heard={heard}
                  mxc={member?.getMxcAvatarUrl() ?? post.authorAvatarUrl ?? null}
                  userId={post.author}
                  name={name}
                  size={36}
                />
              </Link>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-2">
                  <Link href={`/u/${localpart(post.author)}`} className="truncate font-medium">
                    {name}
                  </Link>
                  <PostAiIcon author={post.author} />
                  {post.question ? (
                    <span
                      data-testid="question-badge"
                      className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                    >
                      Question
                    </span>
                  ) : null}
                </span>
                <span className="flex flex-wrap items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                  {when(post.ts)}
                  {post.editedAt ? ' · Edited' : ''}
                  {' · '}
                  <PostAudienceIcon audience={audience} />
                </span>
              </span>
            </div>
          ) : (
            <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              {post.question ? (
                <span
                  data-testid="question-badge"
                  className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                >
                  Question
                </span>
              ) : null}
              <PostAiIcon author={post.author} />
              <span>
                {when(post.ts)}
                {' · '}
                <PostAudienceIcon audience={audience} />
              </span>
            </p>
          )
        }
        actions={
          !editing && (
            <>
              <MessageActions noun="post" />
              {allowEdit && post.author === heard.userId && (
                <button
                  type="button"
                  className="message-action"
                  aria-label="Edit post"
                  title="Edit post"
                  onClick={() => setEditing(true)}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m16 3 5 5L8 21H3v-5L16 3Z" />
                    <path d="m14 5 5 5" />
                  </svg>
                </button>
              )}
              {allowEdit && canRemove && (
                <button
                  type="button"
                  disabled={busy === 'delete'}
                  className="message-action text-red-600 dark:text-red-400"
                  aria-label="Delete post"
                  title="Delete post"
                  onClick={async () => {
                    if (!window.confirm('Delete this post? This cannot be undone.')) return
                    setBusy('delete')
                    setDeleteError('')
                    try {
                      await deletePost(heard.matrix, post)
                    } catch (error) {
                      setDeleteError(
                        error instanceof Error ? error.message : 'Could not delete post.',
                      )
                    } finally {
                      setBusy(null)
                    }
                  }}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
                  </svg>
                </button>
              )}
            </>
          )
        }
      >
        <article
          ref={article}
          className="post-focus-layout min-w-0 rounded-2xl border border-gray-200 bg-white p-4 [overflow-wrap:anywhere] dark:border-gray-800 dark:bg-gray-950"
          data-testid={inline ? 'inline-post' : 'focused-post'}
          data-event-id={post.eventId}
        >
          <div className="post-focus-main" role="region" aria-label="Post body" tabIndex={0}>
            {deleteError && (
              <p role="alert" className="text-sm text-red-600">
                {deleteError}
              </p>
            )}
            {inline && ((room && group?.kind === 'shared') || (!room && post.herdName)) && (
              <HerdLink
                post={post}
                name={room?.name || post.herdName || 'Herd'}
                className="mt-2 block text-left text-sm text-gray-600 underline dark:text-gray-400"
              />
            )}
            {editing ? (
              <div className="mt-4">
                <PostComposer
                  heard={heard}
                  post={post}
                  audiences={[{ label: 'Current audience', roomId: post.roomId }]}
                  onPosted={() => setEditing(false)}
                  onCancel={() => setEditing(false)}
                />
              </div>
            ) : (
              <>
                <div className="focus-images">
                  <PostImages heard={heard} images={post.images} zoomable />
                  {post.videos?.map((video) => (
                    <AttachmentVideo
                      key={video.file?.url ?? video.url}
                      heard={heard}
                      attachment={video}
                    />
                  ))}
                </div>
                <PostLinkPreview
                  key={`${post.eventId}:${post.editedAt ?? 0}`}
                  heard={heard}
                  body={post.body}
                  preview={post.preview}
                >
                  {() => <PostReadingView heard={heard} post={post} />}
                </PostLinkPreview>
                {post.quote && <QuotedPost original={post.quote} writer={post.author} />}
              </>
            )}

            <div className="post-engagement-row mt-3" data-testid="reactions">
              <button
                type="button"
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1"
                data-testid="comments-toggle"
                title="Reply"
                aria-label={'Open comments, ' + count}
                aria-expanded={open}
                aria-controls={`comments-${post.eventId}`}
                onClick={() => {
                  setOpen(true)
                  setReplyRequest((value) => value + 1)
                }}
              >
                <PostIcon name="reply" />
                {count}
              </button>
              <RepostAction discussion={remote} heard={heard} />
              <span className="post-like-actions" data-testid="post-like-control">
                {allowEngagement ? (
                  <button
                    type="button"
                    aria-label="React ❤️"
                    title="Like post"
                    aria-pressed={tallies.some((t) => t.key === '❤️' && t.mine)}
                    disabled={busy === '❤️'}
                    onClick={() => onReact('❤️')}
                    className="grid min-h-11 min-w-11 place-items-center"
                  >
                    <PostIcon name="like" filled={tallies.some((t) => t.key === '❤️' && t.mine)} />
                  </button>
                ) : (
                  <PostIcon name="like" />
                )}
                <LikePeople
                  heard={heard}
                  roomId={post.roomId}
                  remoteLikes={remote.likes}
                  userIds={tallies.find((t) => t.key === '❤️')?.userIds ?? []}
                  showZero={!post.publicCounts?.likes || !!room}
                />
                <PublicLikes room={room} post={post} />
              </span>
              <PostPersonalActions heard={heard} post={post} editing={editing} />
            </div>
            {!room && post.publicCounts && (
              <Link
                href={`/g/${encodeURIComponent(post.roomId)}`}
                data-testid="join-to-engage"
                className="inline-flex min-h-11 items-center text-sm underline"
              >
                Join the herd to like and comment
              </Link>
            )}
          </div>
          {open ? (
            <section
              id={`comments-${post.eventId}`}
              className="post-discussion"
              data-testid="comments"
              aria-label="Comments"
              tabIndex={-1}
            >
              <h3 className="post-discussion-heading font-medium">Comments ({count})</h3>
              {engagementError && (
                <p role="alert" className="mt-2 text-sm text-red-600">
                  {engagementError}
                </p>
              )}
              <div
                className="post-discussion-list space-y-4"
                role="region"
                aria-label="Comment thread"
                tabIndex={0}
              >
                {!list.length && !remote.comments && !earlierComments.length && (
                  <p className="text-sm text-muted-foreground">
                    {room ? 'No comments yet.' : 'Join the herd to view and add comments.'}
                  </p>
                )}
                {showArchive && (archiveStatus || earlierComments.length > 0 || earlierLikes) && (
                  <section
                    className="mb-4 space-y-2 rounded-lg border p-3"
                    aria-label="Connections only"
                  >
                    <h4 className="text-sm font-medium">Earlier activity · Connections only</h4>
                    {archiveStatus && (
                      <p role="status" className="text-xs">
                        {archiveStatus}
                      </p>
                    )}
                    {earlierLikes?.mine && (
                      <button
                        className="min-h-11 text-sm underline"
                        onClick={() =>
                          unreact(heard.matrix, archive!.roomId, archive!.eventId, '❤️').catch(() =>
                            setEngagementError('Could not remove your earlier like.'),
                          )
                        }
                      >
                        Remove your Connections-only like
                      </button>
                    )}
                    {earlierLikes && (
                      <div className="flex items-center gap-1 text-sm">
                        <PostIcon name="like" />
                        <LikePeople
                          heard={heard}
                          roomId={archive!.roomId}
                          userIds={earlierLikes.userIds}
                        />
                      </div>
                    )}
                    {earlierComments.map((comment) => (
                      <CommentItem
                        key={comment.eventId}
                        heard={heard}
                        comment={comment}
                        allowEngagement={allowEngagement}
                      />
                    ))}
                  </section>
                )}
                <RemoteReplies
                  discussion={remote}
                  heard={heard}
                  eventId={post.eventId}
                  roomId={post.roomId}
                  postAuthor={post.author}
                />
                {list.map((comment) => (
                  <CommentItem
                    key={comment.eventId}
                    heard={heard}
                    comment={comment}
                    allowEngagement={allowEngagement}
                  />
                ))}
              </div>
              <div className="post-discussion-composer">
                {allowEngagement ? (
                  <form
                    onSubmit={onComment}
                    data-testid="comment-form"
                    aria-describedby={`comment-drop-help-${post.eventId}`}
                    className={`drop-target flex flex-wrap gap-2 rounded-2xl ${
                      commentDrop.dragging ? 'is-dragging' : ''
                    }`}
                    onPaste={(event) => {
                      const images = pastedImages(event)
                      if (images.length) addPhotos(images)
                    }}
                    {...commentDrop.dropProps}
                  >
                    <DropHint active={commentDrop.dragging} label="Drop to add photos" />
                    <span id={`comment-drop-help-${post.eventId}`} className="sr-only">
                      You can also drop or paste photos here.
                    </span>
                    <div className="post-discussion-attachments w-full empty:hidden">
                      <CommentPhotoTray
                        previews={photoPreviews}
                        names={photos.map((file) => file.name)}
                        disabled={busy === 'comment'}
                        onRemove={(index) =>
                          setPhotos((current) => current.filter((_, i) => i !== index))
                        }
                      />
                      <ComposerLinkPreview
                        heard={heard}
                        draft={linkDraft}
                        disabled={busy === 'comment'}
                      />
                    </div>
                    <CommentMentionInput
                      heard={heard}
                      value={text}
                      mentions={mentions}
                      disabled={busy === 'comment'}
                      onChange={(value, ids) => {
                        setText(value)
                        setMentions(ids)
                      }}
                    />
                    <PhotoPicker
                      id={photoPickerId}
                      testId="comment-photo-input"
                      compact
                      multiple
                      disabled={busy === 'comment' || photos.length >= MAX_COMMENT_PHOTOS}
                      onPick={addPhotos}
                    />
                    <ComposerSubmitButton
                      label="Send comment"
                      busyLabel="Sending comment…"
                      busy={busy === 'comment'}
                      disabled={!text.trim() && !photos.length}
                    />
                  </form>
                ) : (
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    Follow public posts to react or comment.
                  </p>
                )}
              </div>
            </section>
          ) : null}
        </article>
      </PostFocusView>
    </MessagePresentation>
  )
}

/**
 * A post author's small avatar and linked name in a feed card, sized like a commenter's. The
 * avatar is decorative and fixed-size, so the header does not shift while the picture loads.
 */
export function PostAuthor({
  heard,
  userId,
  name,
  avatarMxc,
}: {
  heard: HeardClient
  userId: string
  name: string
  avatarMxc: string | null
}) {
  return (
    <span data-testid="post-author" className="inline-flex min-w-0 max-w-full items-center gap-2">
      <Avatar heard={heard} mxc={avatarMxc} userId={userId} name={name} size={24} />
      <Link href={`/u/${localpart(userId)}`} className="min-w-0 truncate font-medium">
        {name}
      </Link>
    </span>
  )
}

/** A commenter's small avatar and name. The avatar is decorative: the name sits beside it. */
export function CommentAuthor({
  heard,
  userId,
  name,
  avatarMxc,
}: {
  heard: HeardClient
  userId: string
  name: string | null
  avatarMxc: string | null
}) {
  const fallbackName =
    name ||
    (isPersonaUserId(userId)
      ? 'AI persona'
      : isAgentUserId(userId)
        ? 'AI agent'
        : localpart(userId))
  return (
    <span
      data-testid="comment-author"
      className="inline-flex min-w-0 max-w-full items-center gap-2"
    >
      <Avatar heard={heard} mxc={avatarMxc} userId={userId} name={fallbackName} size={24} />
      <ProfileHoverLink
        heard={heard}
        userId={userId}
        fallbackName={fallbackName}
        className="block min-w-0 truncate font-medium underline decoration-current/30 underline-offset-2 hover:decoration-current focus:decoration-current"
      />
    </span>
  )
}

function CommentItem({
  heard,
  comment,
  allowEngagement,
}: {
  heard: HeardClient
  comment: HeardComment
  allowEngagement: boolean
}) {
  const room = heard.matrix.getRoom(comment.roomId)
  const [busy, setBusy] = useState<string | null>(null)
  const tallies = room ? reactions(room, comment.eventId, heard.userId) : []
  // Prefer the chosen name, without Matrix’s ID suffix for duplicate display names.
  // Missing names and avatars share the profile cache across comments.
  const member = room?.getMember(comment.sender)

  async function onReact(key: string): Promise<void> {
    setBusy(key)
    try {
      await checkGroupRules(heard, comment.roomId)
      await toggleReaction(heard.matrix, comment.roomId, comment.eventId, key)
    } finally {
      setBusy(null)
    }
  }

  return (
    <CommentRow
      id={`comment-${comment.eventId}`}
      author={
        <CommentAuthor
          heard={heard}
          userId={comment.sender}
          name={member ? memberDisplayName(member) : null}
          avatarMxc={member?.getMxcAvatarUrl() ?? null}
        />
      }
      body={comment.body}
      renderedBody={
        comment.image ? null : (
          <MentionText heard={heard} body={comment.body} mentions={comment.mentions ?? []} links />
        )
      }
      attachment={
        comment.image ? (
          <div className="mt-1 max-w-60" data-testid="comment-image">
            <AttachmentImage
              heard={heard}
              attachment={comment.image}
              alt={`Photo from ${(member && memberDisplayName(member)) || 'a commenter'}`}
            />
          </div>
        ) : comment.preview ? (
          <MessageLinkPreview heard={heard} preview={comment.preview} />
        ) : null
      }
      edited={comment.editedAt !== undefined}
      onSave={
        allowEngagement && comment.sender === heard.userId && !comment.image && !comment.video
          ? async (body) => {
              await checkGroupRules(heard, comment.roomId)
              await editComment(heard.matrix, comment.roomId, comment.eventId, body)
            }
          : undefined
      }
      feedback={
        allowEngagement ? (
          <div className="flex shrink-0 items-center gap-1" data-testid="comment-reactions">
            {QUICK_REACTIONS.map((key) => {
              const tally = tallies.find((item) => item.key === key)
              return (
                <span key={key} className="inline-flex items-center">
                  <button
                    type="button"
                    aria-label={`React to comment ${key}`}
                    aria-pressed={tally?.mine ?? false}
                    disabled={busy === key}
                    onClick={() => onReact(key)}
                    className="grid min-h-11 min-w-11 place-items-center"
                    title="Like comment"
                  >
                    <PostIcon name="like" filled={tally?.mine} />
                  </button>
                  <LikePeople
                    heard={heard}
                    roomId={comment.roomId}
                    userIds={tally?.userIds ?? []}
                  />
                </span>
              )
            })}
          </div>
        ) : null
      }
    />
  )
}

/** Photos waiting to go out with a comment, each removable before sending. */
export function CommentPhotoTray({
  previews,
  names,
  disabled = false,
  onRemove,
}: {
  previews: string[]
  names: string[]
  disabled?: boolean
  onRemove: (index: number) => void
}) {
  if (!previews.length) return null
  return (
    <ul className="flex w-full flex-wrap gap-3 pt-2" data-testid="comment-photos">
      {previews.map((src, index) => (
        <li key={`${index}:${src}`} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
          <img
            src={src}
            alt={`Photo ${index + 1}: ${names[index] || 'pasted image'}`}
            className="h-16 w-16 rounded-lg object-cover"
          />
          <button
            type="button"
            aria-label={`Remove photo ${index + 1}`}
            disabled={disabled}
            onClick={() => onRemove(index)}
            className="absolute -right-3 -top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-gray-900 text-base text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Shared comment layout keeps long author names above the message, with feedback beside it. */
export function CommentRow({
  author,
  body,
  renderedBody,
  feedback,
  id,
  edited = false,
  onSave,
  attachment,
}: {
  author: ReactNode
  body: string
  renderedBody?: ReactNode
  /** Shown under the text, e.g. the link card the commenter attached. */
  attachment?: ReactNode
  feedback?: ReactNode
  id?: string
  edited?: boolean
  onSave?: (body: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(body)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const editButton = useRef<HTMLButtonElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  function closeEditor() {
    setEditing(false)
    setError('')
    requestAnimationFrame(() => editButton.current?.focus())
  }
  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!onSave || !draft.trim() || saving) return
    setSaving(true)
    setError('')
    try {
      await onSave(draft.trim())
      closeEditor()
    } catch {
      setError('Could not save your comment. Your changes are still here. Try again.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div
      id={id}
      tabIndex={-1}
      data-testid="comment"
      className="flex items-center gap-2 rounded-lg text-sm outline-none"
    >
      <div
        className="min-w-0 flex-1 rounded-2xl bg-gray-100 p-3 [overflow-wrap:anywhere] dark:bg-gray-800"
        data-testid="comment-bubble"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">{author}</div>
          {onSave && !editing && (
            <button
              ref={editButton}
              type="button"
              aria-label="Edit comment"
              className="-my-2 -mr-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-xs text-gray-600 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-gray-300 dark:hover:bg-gray-700"
              onClick={() => {
                setDraft(body)
                setError('')
                setEditing(true)
              }}
            >
              Edit
            </button>
          )}
        </div>
        {editing ? (
          <form
            onSubmit={save}
            data-comment-editor
            className="mt-3 space-y-2"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                if (!saving) closeEditor()
              }
            }}
          >
            <label className="block text-sm">
              Edit comment
              <textarea
                ref={editor}
                autoFocus
                value={draft}
                maxLength={20_000}
                rows={3}
                disabled={saving}
                onChange={(event) => setDraft(event.target.value)}
                className="mt-1 block w-full resize-y rounded-xl border border-gray-300 bg-white p-3 text-base dark:border-gray-600 dark:bg-gray-900"
              />
            </label>
            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <EmojiPicker
                target={editor}
                value={draft}
                onChange={setDraft}
                maxLength={20_000}
                disabled={saving}
                placement="below"
                align="start"
                className="mr-auto"
              />
              <button
                type="button"
                disabled={saving}
                onClick={closeEditor}
                className="min-h-11 rounded-full px-4 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !draft.trim() || draft.trim() === body}
                className="heard-glass-action min-h-11 px-4 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        ) : (
          <>
            {renderedBody !== null && (
              <p className="mt-1 whitespace-pre-wrap leading-relaxed">{renderedBody ?? body}</p>
            )}
            {attachment}
            {edited && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Edited</p>}
          </>
        )}
      </div>
      {feedback}
    </div>
  )
}
