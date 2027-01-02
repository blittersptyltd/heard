'use client'
import { OriginLabels, reportOption } from '@/components/publication-origin'
import { CommentThread, ReplyTarget } from './comment-thread'
import { useFilterAsOption } from './filter-as'
import { AccountBadge } from './account-badge'
import { recordFederationTime } from '@/lib/client/federation-timing'
import { useEffect, useRef, useState, useId, useMemo, type ReactNode } from 'react'
import type { HeardClient, HeardPost } from '@heard/core'
import { sameLink, linkSegments } from '@heard/core/links'
import { LinkedText, PreviewCard } from './link-preview'
import { Avatar } from './person'
import { ImageCarousel } from './image-carousel'
import { RemotePostPhoto } from './remote-post-photos'
import { remoteComments } from '@/lib/client/remote-counts'
import { useFrequencyOption } from './profile-frequency'
import { PageOptionsMenu } from './page-options-menu'
import { RepostCredit } from './repost-preference'
import { PostIcon } from './post-icon'
import { CommentAction } from './post-engagement'
import { readableName, profileFor, profileHandle, type Profile } from '@/lib/client/remote-profile'
import { prepareReplyImage } from '@/lib/client/images'
import {
  pastedImages,
  rejectedFilesMessage,
  splitAttachable,
  useFileDrop,
} from '@/lib/client/file-drop'
import { DropHint } from './drop-hint'
import { PhotoPicker } from './photo-picker'
import { CommentAuthor, CommentRow, CommentPhotoTray, MAX_COMMENT_PHOTOS } from './comment-row'
import { PostDiscussion, PostFocusView } from './post-reading-view'
import { ComposerSubmitButton } from './composer-submit-button'
import { EmojiPicker } from './emoji-picker'
import { MessagePresentation, MessageActions } from './message-markdown'

type Remote = NonNullable<HeardPost['remote']> & {
  object_id?: string
  disclosure?: import('@/lib/automation').Origin
}

export type Reply = {
  created?: string
  parentId?: string | null
  id: string
  body: string
  name: string
  userId?: string
  handle?: string
  profile?: string
  portrait?: string
  photos?: ({ src: string; alt: string } | { key: string; alt: string })[]
  sourceLikes?: number
  likes?: number
  liked?: boolean
}
type Thread = {
  comments: Reply[]
  partial: boolean
}
const empty = { likes: 0, comments: 0, reposts: 0, liked: false, reposted: false }
const endpoint = '/api/activitypub/remote'
const headers = (heard: HeardClient) => ({
  Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
})
function ReplyAuthor({ heard, reply, query }: { heard: HeardClient; reply: Reply; query: string }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [photo, setPhoto] = useState<Profile>()
  const { name, profile, handle, portrait, userId } = reply
  useEffect(() => {
    if (!portrait || !anchor.current) return
    let active = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void profileFor(heard, 'portrait:' + portrait, 'portrait=' + portrait + '&' + query).then(
          (p) => {
            if (active) setPhoto(p)
          },
        )
      },
      { rootMargin: '100px' },
    )
    observer.observe(anchor.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [heard, portrait, query])
  if (userId) return <CommentAuthor heard={heard} userId={userId} name={null} avatarMxc={null} />
  return (
    <span
      ref={anchor}
      data-testid="comment-author"
      title={handle}
      className="inline-flex min-w-0 max-w-full items-center gap-2"
    >
      <Avatar heard={null} mxc={null} size={24} name={name} src={photo?.avatar ?? undefined} />
      {profile ? (
        <a
          href={profile}
          target="_blank"
          rel="external nofollow ugc noreferrer"
          aria-label={handle && handle !== name ? name + ' ' + handle : name}
          className="block min-w-0 truncate font-semibold hover:underline"
        >
          {name}
        </a>
      ) : (
        <span className="truncate font-semibold">{name}</span>
      )}
    </span>
  )
}

function Photos({
  heard,
  photos,
  generated,
  focused = false,
}: {
  heard: HeardClient
  generated?: number[]
  photos: Remote['photos']
  focused?: boolean
}) {
  if (!photos.length) return null
  return (
    <div className={focused ? 'focus-images' : 'mobile-post-media'}>
      <ImageCarousel>
        {photos.map((photo, i) => (
          <div key={photo.src} className="relative h-full">
            {generated?.includes(i) && (
              <span className="pointer-events-none absolute top-2 left-2 z-10 rounded-full bg-black/80 px-3 py-1 text-xs text-white">
                AI-generated image
              </span>
            )}
            <RemotePostPhoto heard={heard} {...photo} />
          </div>
        ))}
      </ImageCarousel>
    </div>
  )
}
export function RemoteCard({
  heard,
  remote,
  activity,
  body,
  time,
  audience,
}: {
  heard: HeardClient
  remote: Remote
  activity: string
  body: string
  time: string
  audience: ReactNode
}) {
  const { subscription, author, photos, href } = remote
  const [reportStatus, report] = useState('')
  const option = reportOption(heard, remote.object_id ?? activity, author, 'fediverse', report)
  // The status batch may be newer than the stored post, especially during edits.
  const candidate = remote.preview
  const links = candidate ? linkSegments(body.trimEnd()) : []
  const preview =
    candidate && links.some((s) => s.url && sameLink(s.url, candidate.url)) ? candidate : undefined
  const last = links.at(-1)
  const caption =
    preview && last?.url && sameLink(last.url, preview.url)
      ? body.trimEnd().slice(0, -last.text.length).trimEnd()
      : body
  const card = preview && (
    <div className="post-link-preview">
      <PreviewCard
        heard={heard}
        preview={preview}
        provider={preview.provider}
        thumbnail={
          preview.hasImage && (
            <RemotePostPhoto
              key={preview.url}
              heard={heard}
              thumbnail
              alt=""
              src={
                '/api/activitypub/timeline-image?' +
                new URLSearchParams({ from: subscription, post: activity, preview: '1' })
              }
            />
          )
        }
      />
    </div>
  )
  const query = new URLSearchParams({ subscription, activity }).toString()
  const source = remote.repostedBy
  const [sharer, setSharer] = useState<{
    actor: string
    name?: string
    accountType?: Profile['accountType']
  }>()
  useEffect(() => {
    if (!source || !heard.matrix.getAccessToken()) return
    let active = true
    void profileFor(
      heard,
      source.actor,
      'profile=1&id=' + encodeURIComponent(subscription),
      '/api/activitypub/subscriptions',
    ).then((p) => {
      if (active)
        setSharer({ actor: source.actor, name: readableName(p.name), accountType: p.accountType })
    })
    return () => {
      active = false
    }
  }, [heard, source, subscription])
  const [loaded, setLoaded] = useState<{ author: string; profile: Profile }>()
  const profile = loaded?.author === author ? loaded.profile : undefined
  const [open, setOpen] = useState(false)
  const [parent, setParent] = useState<{ id: string; name: string } | null>(null)
  const [thread, setThread] = useState<Thread | null>()
  const [verified, setVerified] = useState<{ reported?: number; count: number; query: string }>()
  const [refresh, setRefresh] = useState(0)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [attachments, setAttachments] = useState<File[]>([])
  const blocked = pending
    ? 'Wait for the current action to finish.'
    : draft || attachments.length
      ? 'Send or clear your comment first.'
      : undefined
  const credit = source && (
    <RepostCredit
      heard={heard}
      source={subscription}
      actor={source.actor}
      accountKind={sharer?.actor === source.actor ? sharer.accountType : undefined}
      handle={'@' + source.handle}
      name={sharer?.actor === source.actor ? sharer.name : undefined}
      blocked={blocked}
    />
  )
  const previews = useMemo(
    () => attachments.map((file) => URL.createObjectURL(file)),
    [attachments],
  )
  useEffect(() => () => previews.forEach((src) => URL.revokeObjectURL(src)), [previews])
  const picker = useId()
  function addPhotos(files: File[]) {
    if (sending.current) return
    const { accepted, rejected } = splitAttachable(files, 'image')
    const next = [...attachments, ...accepted]
    setError(
      rejected.length
        ? rejectedFilesMessage('image')
        : next.length > MAX_COMMENT_PHOTOS
          ? 'Up to four photos per comment.'
          : '',
    )
    if (accepted.length) setAttachments(next.slice(0, MAX_COMMENT_PHOTOS))
  }
  const drop = useFileDrop({ disabled: !open || !!pending, onFiles: addPhotos })
  const [copied, setCopied] = useState(false)
  const [change, setChange] = useState<{ source: Remote; counts: typeof empty }>()
  const stats = change?.source === remote ? change.counts : (remote.engagement ?? empty)
  const remoteCount =
    verified?.query === query && verified.reported === remote.replyCount
      ? verified.count
      : remote.totals?.visible
  const commentCount =
    thread?.comments.length ?? remoteComments(remote, stats.comments, remoteCount)
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const commentTransaction = useRef<{ key: string; request: string; files: File[] } | null>(null)
  const toggleTransaction = useRef<{ key: string; request: string; files: File[] } | null>(null)
  const sending = useRef(false)
  const focusComment = useRef(false)
  const sentReply = useRef<string | undefined>(undefined)
  const handle = profileHandle(new URL(author), profile)
  const name = readableName(profile?.name) || handle
  const feed = useFrequencyOption({ heard, source: subscription, label: handle }, blocked)
  const filters = useFilterAsOption({ heard, actor: author, label: handle }, blocked)
  const bylineName = profile ? (
    name
  ) : (
    <span
      aria-label="Loading profile"
      className="inline-block h-3 w-24 max-w-full rounded bg-gray-500/20"
    />
  )
  useEffect(() => {
    if (!heard.matrix.getAccessToken()) return
    let mounted = true
    void profileFor(heard, author, 'profile=1&' + query).then((p: Profile) => {
      if (mounted) setLoaded({ author, profile: p })
    })
    return () => {
      mounted = false
    }
  }, [heard, author, query])
  useEffect(() => {
    if (!open) return
    const c = new AbortController()
    void fetch(endpoint + '?' + query, { headers: headers(heard), signal: c.signal })
      .then(async (res) => {
        if (!res.ok) throw Error()
        const result: Thread = await res.json()
        if (!c.signal.aborted) {
          if (!result.partial)
            setVerified({
              reported: remote.replyCount,
              query,
              count: result.comments.filter((c) => !c.userId).length,
            })
          setThread(result)
        }
      })
      .catch(() => {
        if (!c.signal.aborted) setThread(null)
      })
    return () => c.abort()
  }, [open, query, heard, refresh, remote.replyCount, remote.discussionRevision])
  useEffect(() => {
    if (!open || !focusComment.current) return
    const input = field.current
    if (thread !== undefined) focusComment.current = false
    input?.focus({ preventScroll: true })
    if (list.current && thread) {
      const target = sentReply.current
      sentReply.current = undefined
      const row =
        target &&
        Array.from(list.current.querySelectorAll<HTMLElement>('[data-comment-id]')).find((el) =>
          el.dataset.commentId?.endsWith('/responses/' + target),
        )
      if (row) row.scrollIntoView({ block: 'nearest' })
      else list.current.scrollTop = list.current.scrollHeight
    }
    input?.closest('.post-discussion-composer')?.scrollIntoView({ block: 'nearest' })
  }, [open, thread])

  function show(comment = false) {
    if (!open) {
      setThread(undefined)
      setOpen(true)
      focusComment.current = comment
    } else if (comment) field.current?.focus()
  }
  async function act(kind: 'like' | 'repost' | 'comment' | 'reply-like', reply?: Reply) {
    if (sending.current) return
    const click = performance.now()
    const body = draft.trim()
    if (kind === 'comment' && !body && !attachments.length) return
    const payload = {
      activity,
      subscription,
      kind,
      ...(kind === 'comment'
        ? { body, ...(parent ? { reply: parent.id } : {}) }
        : reply
          ? { reply: reply.id, active: !reply.liked }
          : { active: kind === 'like' ? !stats.liked : !stats.reposted }),
    }
    const transaction = kind === 'comment' ? commentTransaction : toggleTransaction
    const key = JSON.stringify(payload)
    if (transaction.current?.key !== key || transaction.current.files !== attachments)
      transaction.current = { key, request: crypto.randomUUID(), files: attachments }
    sending.current = true
    const label = reply ? 'comment like' : kind
    setPending(label)
    setError('')
    try {
      const message = JSON.stringify({ ...payload, request: transaction.current.request })
      let form: FormData | undefined
      if (kind === 'comment' && attachments.length) {
        form = new FormData()
        form.set('payload', message)
        try {
          for (const file of attachments)
            form.append('photos', await prepareReplyImage(file), 'photo.jpg')
        } catch {
          setError('Could not prepare a photo. Remove it or choose another.')
          return
        }
      }
      recordFederationTime(kind + '.prepared', click)
      const response = await fetch(endpoint, {
        method: 'PUT',
        headers: {
          ...headers(heard),
          'X-Heard-User': heard.userId,
          ...(!form && { 'Content-Type': 'application/json' }),
        },
        body: form ?? message,
      })
      if (!response.ok) {
        setError(
          response.status === 403
            ? 'A public Heard profile is required.'
            : response.status === 404 || response.status === 409
              ? 'This post is no longer available for that action.'
              : 'Could not save your ' + label + '. Please try again.',
        )
        return
      }
      const result = await response.json()
      recordFederationTime(kind + '.saved', click, response)
      transaction.current = null
      if (reply) {
        setThread(
          (current) =>
            current && {
              ...current,
              comments: current.comments.map((c) =>
                c.id === reply.id
                  ? {
                      ...c,
                      likes:
                        c.sourceLikes === undefined
                          ? (result.engagement?.likes ?? 0)
                          : Math.max(
                              0,
                              (c.likes ?? 0) +
                                Number(!!result.engagement?.liked) -
                                Number(!!c.liked),
                            ),
                      liked: result.engagement?.liked ?? false,
                    }
                  : c,
              ),
            },
        )
        return
      }
      setChange({ source: remote, counts: result.engagement ?? empty })
      window.dispatchEvent(
        new CustomEvent('heard:remote-action', {
          detail: { user: heard.userId, activity, engagement: result.engagement },
        }),
      )
      if (kind === 'comment') {
        sentReply.current = parent ? result.id : undefined
        focusComment.current = true
        setParent(null)
        setDraft('')
        setAttachments([])
        setRefresh((n) => n + 1)
      }
      if (kind === 'repost') window.dispatchEvent(new Event('heard:reposts-updated'))
    } catch {
      setError('Could not confirm your ' + label + '. Please try again.')
    } finally {
      sending.current = false
      setPending('')
    }
  }
  async function share() {
    setError('')
    try {
      await navigator.clipboard.writeText(href)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      setError('Could not copy the link. Open the original post to share it.')
    }
  }
  const byline = (
    <a
      className="inline-flex min-w-0 max-w-[calc(100%-5rem)] items-center gap-2"
      href={profile?.profile || author}
      rel="external nofollow noreferrer"
      target="_blank"
      title={handle}
    >
      <Avatar heard={null} mxc={null} src={profile?.avatar ?? undefined} size={24} name={name} />
      <span className="truncate font-medium hover:underline">{bylineName}</span>
      <AccountBadge compact author={author} kind={profile?.accountType} />
    </a>
  )
  const original = (
    <a
      href={href}
      className="inline-flex min-h-11 min-w-11 items-center justify-center"
      aria-label="Open original post"
      title="Open original post"
      rel="external nofollow noreferrer"
      target="_blank"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5" />
      </svg>
    </a>
  )
  const actions = (focused = false) => (
    <div
      className={focused ? 'post-engagement-row mt-3' : 'mobile-post-actions post-engagement-row'}
      role="group"
      aria-label="Post activity"
    >
      <CommentAction
        count={
          commentCount === 0 && remoteCount === undefined && remote.replyCount === undefined
            ? null
            : commentCount
        }
        onClick={() => show(true)}
      />
      <button
        type="button"
        className="inline-flex min-h-11 min-w-11 items-center gap-1"
        aria-label={stats.reposted ? 'Undo repost' : 'Repost publicly'}
        title={stats.reposted ? 'Undo repost' : 'Repost publicly'}
        aria-pressed={stats.reposted}
        disabled={!!pending}
        onClick={() => act('repost')}
      >
        <span className={stats.reposted ? 'text-emerald-700 dark:text-emerald-400' : ''}>
          <PostIcon name="repost" />
        </span>
        {remote.totals?.reposts ?? stats.reposts}
      </button>
      <button
        type="button"
        className="inline-flex min-h-11 min-w-11 items-center gap-1"
        aria-label={stats.liked ? 'Unlike' : 'Like'}
        aria-pressed={stats.liked}
        disabled={!!pending}
        onClick={() => act('like')}
      >
        <PostIcon name="like" filled={stats.liked} />
        {remote.totals?.likes ?? stats.likes}
      </button>
      <button
        type="button"
        aria-label="Copy post link"
        title="Copy post link"
        className="ml-auto inline-flex min-h-11 min-w-11 items-center"
        onClick={share}
      >
        <PostIcon name="share" />
      </button>
      {original}
      <div className="post-personal-actions inline-flex">
        <PageOptionsMenu
          label="More post actions"
          options={source ? [filters.option, option] : [feed.option, filters.option, option]}
        />
      </div>
    </div>
  )
  const status = error ? (
    <p role="alert" className="px-5 pb-3 text-sm text-red-700 dark:text-red-300">
      {error}
    </p>
  ) : (
    <p role="status" className={copied ? 'px-5 pb-3 text-sm' : 'sr-only'}>
      {pending ? 'Saving ' + pending + '…' : copied ? 'Link copied' : ''}
    </p>
  )
  return (
    <>
      <article
        className={'feed-post mobile-post ' + (photos.length ? 'mobile-photo-post' : 'text-tile')}
        aria-label={'Post by ' + name}
      >
        <div className="mobile-post-meta">
          {credit}
          {byline}
          <span className="text-xs opacity-60">{time}</span>
          {audience}
        </div>
        {reportStatus && (
          <p role="status" className="px-4 text-sm">
            {reportStatus}
          </p>
        )}
        <OriginLabels remote origin={remote.disclosure} />
        <Photos heard={heard} photos={photos} generated={remote.disclosure?.aiMedia} />
        <div
          className={
            'mobile-post-copy relative w-full text-left ' +
            (!photos.length && !preview && body.length < 80 ? 'short-copy' : '')
          }
        >
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={'Open post by ' + name}
            className="absolute inset-0 cursor-pointer focus-visible:-outline-offset-2"
            onClick={() => show()}
          />
          <span className="pointer-events-none relative line-clamp-6 whitespace-pre-wrap [overflow-wrap:anywhere] [&_a]:pointer-events-auto">
            <LinkedText text={caption || 'View post'} />
          </span>
        </div>
        {card}
        {actions()}
        {!open && status}
      </article>
      {feed.dialog}
      {filters.dialog}
      {open && (
        <MessagePresentation text={body}>
          <PostFocusView
            label="Post and comments"
            onClose={() => {
              setOpen(false)
              setThread(undefined)
            }}
            author={
              <div className="flex min-w-0 flex-col gap-1">
                {credit}
                <a
                  className="flex min-w-0 items-center gap-3"
                  href={profile?.profile || author}
                  rel="external nofollow noreferrer"
                  target="_blank"
                  title={handle}
                >
                  <Avatar
                    heard={null}
                    mxc={null}
                    src={profile?.avatar ?? undefined}
                    name={name}
                    size={36}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium hover:underline">{bylineName}</span>
                    <span className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                      <AccountBadge author={author} kind={profile?.accountType} />
                      {time} · {audience}
                    </span>
                  </span>
                </a>
              </div>
            }
            actions={<MessageActions noun="post" />}
          >
            <article
              className="post-focus-layout min-w-0 [overflow-wrap:anywhere]"
              data-testid="focused-post"
            >
              <div className="post-focus-main" role="region" aria-label="Post body" tabIndex={0}>
                <OriginLabels remote origin={remote.disclosure} />
                <Photos
                  heard={heard}
                  photos={photos}
                  generated={remote.disclosure?.aiMedia}
                  focused
                />
                {caption && (
                  <p className="mt-4 whitespace-pre-wrap" data-testid="post-reading-text">
                    <LinkedText text={caption} />
                  </p>
                )}
                {card}
                {actions(true)}
                {pending !== 'comment' && !error && status}
              </div>
              <PostDiscussion
                count={commentCount}
                listRef={list}
                composer={
                  <>
                    {(error || pending === 'comment') && status}
                    <form
                      data-testid="comment-form"
                      className={
                        'drop-target flex flex-wrap items-end gap-2 rounded-2xl ' +
                        (drop.dragging ? 'is-dragging' : '')
                      }
                      onPaste={(event) => {
                        const images = pastedImages(event)
                        if (images.length) addPhotos(images)
                      }}
                      {...drop.dropProps}
                      onSubmit={(event) => {
                        event.preventDefault()
                        void act('comment')
                      }}
                    >
                      {parent && (
                        <ReplyTarget
                          name={parent.name}
                          disabled={!!pending}
                          cancel={() => {
                            setParent(null)
                            field.current?.focus()
                          }}
                        />
                      )}
                      <DropHint active={drop.dragging} label="Drop to add photos" />
                      <CommentPhotoTray
                        previews={previews}
                        names={attachments.map((f) => f.name)}
                        disabled={!!pending}
                        onRemove={(index) =>
                          setAttachments((current) => current.filter((_, i) => index !== i))
                        }
                      />
                      <div className="relative min-w-0 flex-1">
                        <textarea
                          aria-label="Public comment"
                          ref={field}
                          value={draft}
                          rows={1}
                          maxLength={2000}
                          disabled={pending === 'comment'}
                          placeholder="Add a comment"
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (
                              event.key === 'Enter' &&
                              !event.shiftKey &&
                              !event.nativeEvent.isComposing
                            ) {
                              event.preventDefault()
                              event.currentTarget.form?.requestSubmit()
                            }
                          }}
                          className="block max-h-32 min-h-11 w-full resize-none rounded-[1.375rem] border border-gray-300 bg-white py-[9px] pr-11 pl-3 text-base [field-sizing:content] dark:border-gray-700 dark:bg-gray-900"
                        />
                        <EmojiPicker
                          target={field}
                          value={draft}
                          onChange={setDraft}
                          maxLength={2000}
                          disabled={pending === 'comment'}
                          className="!absolute right-0 bottom-0"
                        />
                      </div>
                      <PhotoPicker
                        id={picker}
                        testId="comment-photo-input"
                        compact
                        multiple
                        disabled={!!pending || attachments.length >= MAX_COMMENT_PHOTOS}
                        onPick={addPhotos}
                      />
                      <ComposerSubmitButton
                        label="Send comment"
                        busyLabel="Sending comment…"
                        busy={pending === 'comment'}
                        disabled={!!pending || (!draft.trim() && !attachments.length)}
                      />
                    </form>
                    <p className="mt-1 pl-3 text-xs text-gray-500 dark:text-gray-400">
                      Public comment
                    </p>
                  </>
                }
              >
                {thread === undefined ? (
                  <p role="status" className="text-sm">
                    Loading comments…
                  </p>
                ) : thread === null ? (
                  <button
                    className="min-h-11 text-sm underline"
                    onClick={() => setRefresh((n) => n + 1)}
                  >
                    Retry loading comments
                  </button>
                ) : (
                  <>
                    <CommentThread
                      items={thread.comments.map((item) => ({
                        item,
                        id: item.id,
                        name: item.name,
                        parentId: item.parentId,
                      }))}
                      disabled={!!pending}
                      onReply={({ id, name }) => {
                        setParent({ id, name })
                        field.current?.focus()
                        field.current?.closest('form')?.scrollIntoView({ block: 'nearest' })
                      }}
                    >
                      {(c) => (
                        <CommentRow
                          key={c.id}
                          author={<ReplyAuthor heard={heard} reply={c} query={query} />}
                          timestamp={c.created ? Date.parse(c.created) : undefined}
                          body={c.body}
                          renderedBody={c.body ? <LinkedText text={c.body} /> : null}
                          attachment={
                            !!c.photos?.length && (
                              <div className="mt-2 space-y-2 overflow-hidden rounded-lg">
                                {c.photos.map((photo, index) => (
                                  <RemotePostPhoto
                                    key={index}
                                    heard={heard}
                                    alt={photo.alt}
                                    src={
                                      'src' in photo
                                        ? photo.src
                                        : endpoint +
                                          '?image=' +
                                          encodeURIComponent(photo.key) +
                                          '&' +
                                          query
                                    }
                                  />
                                ))}
                              </div>
                            )
                          }
                          feedback={
                            <button
                              type="button"
                              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-full text-sm hover:bg-black/5 dark:hover:bg-white/10"
                              aria-label={(c.liked ? 'Unlike' : 'Like') + ' comment by ' + c.name}
                              aria-pressed={!!c.liked}
                              disabled={!!pending}
                              onClick={() => void act('reply-like', c)}
                            >
                              <PostIcon name="like" filled={!!c.liked} />
                              {!!c.likes && <span>{c.likes}</span>}
                            </button>
                          }
                        />
                      )}
                    </CommentThread>
                    {!thread.comments.length && !thread.partial && (
                      <p className="text-sm">No comments yet.</p>
                    )}
                    {thread.partial && (
                      <p className="text-sm">
                        Only Heard comments are available here.{' '}
                        <a href={href} target="_blank" rel="noreferrer" className="underline">
                          View the original discussion
                        </a>
                      </p>
                    )}
                  </>
                )}
              </PostDiscussion>
            </article>
          </PostFocusView>
        </MessagePresentation>
      )}
    </>
  )
}
