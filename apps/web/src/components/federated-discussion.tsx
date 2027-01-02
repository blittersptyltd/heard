'use client'
import type { ReactNode } from 'react'
import { Avatar } from './person'
import { when } from '@/lib/post-time'
import { CommentActions, ReplyIcon, CommentThread, type Branch } from './comment-thread'
import { recordLiveRead } from '@/lib/client/federation-timing'
import { onDiscussionRecovery, watchDiscussion } from '@/lib/client/discussion-live'
import { SharedPostAuthor } from './shared-post-author'
import { PageOptionsMenu } from './page-options-menu'
import { PostIcon } from './post-icon'
import type { HeardClient } from '@heard/core'
import { useProfileAgentSettingsHref } from '@/lib/client/use-profile-agent-settings'
import { useEffect, useId, useRef, useState } from 'react'

import { NativeRepost } from './native-repost'
import { CloseIconButton } from './close-icon-button'

const summer = '@ai.summerhamilton:heardme.app'
const discussionChanged = 'heard:federated-discussion-updated'
export interface RemoteReply {
  reply_to?: string | null
  object_id: string
  actor: string
  body: string
  answers?: {
    delivered?: boolean
    reply_to_answer?: string | null
    publisher?: string
    id: string
    body: string
    created_at: string
  }[]
  recipient_name?: string | null
  warning: string | null
  created_at: string
}
export interface RemoteDiscussion {
  allowQuotes?: boolean
  quoteAuthor?: string
  objectUrl?: string
  likes: number
  reposts: number
  comments: number
  replies: RemoteReply[]
}
const empty: RemoteDiscussion = { likes: 0, reposts: 0, comments: 0, replies: [] }
// A feed tile and its open modal share the same read and subscription.
type Reader = (data: RemoteDiscussion) => void
const active = new Map<
  string,
  { readers: Set<Reader>; latest?: RemoteDiscussion; stop: () => void }
>()
function observe(url: string, eventId: string, reader: Reader) {
  let shared = active.get(url)
  if (!shared) {
    const controller = new AbortController()
    let loading = false
    let queued = false
    const readers = new Set<Reader>()
    let retry: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    async function refresh() {
      if (controller.signal.aborted) return
      if (loading) {
        queued = true
        return
      }
      clearTimeout(retry)
      loading = true
      const start = performance.now()
      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' })
        if (!res.ok && res.status !== 404) throw Error()
        const data: RemoteDiscussion = res.ok ? await res.json() : empty
        if (!Array.isArray(data?.replies)) throw Error()
        failures = 0
        if (!controller.signal.aborted) {
          shared!.latest = data
          for (const next of readers) next(data)
          recordLiveRead('discussion', start)
        }
      } catch {
        if (!controller.signal.aborted && !queued && ++failures <= 3)
          retry = setTimeout(refresh, 1000 * 2 ** failures)
      } finally {
        loading = false
        if (queued) {
          queued = false
          void refresh()
        }
      }
    }
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === eventId) void refresh()
    }
    window.addEventListener(discussionChanged, onChange)
    const unwatch = watchDiscussion(eventId, refresh)
    const recover = onDiscussionRecovery(refresh, true)
    shared = {
      readers,
      stop() {
        controller.abort()
        clearTimeout(retry)
        window.removeEventListener(discussionChanged, onChange)
        unwatch()
        recover()
      },
    }
    active.set(url, shared)
  }
  shared.readers.add(reader)
  if (shared.latest) reader(shared.latest)
  return () => {
    shared.readers.delete(reader)
    if (!shared.readers.size) {
      shared.stop()
      active.delete(url)
    }
  }
}
export function useFederatedDiscussion(eventId: string | null, roomId?: string, author?: string) {
  const [result, setResult] = useState<{ url: string; data: RemoteDiscussion } | null>(null)
  const query = roomId && author ? '?' + new URLSearchParams({ room: roomId, author }) : ''
  const url = eventId ? '/api/activitypub/discussion/' + encodeURIComponent(eventId) + query : ''
  useEffect(() => {
    if (!eventId) return
    return observe(url, eventId, (data) => setResult({ url, data }))
  }, [eventId, url])
  return result?.url === url ? result.data : empty
}
function PublicReplyForm({
  answer,
  heard,
  eventId,
  query,
  postAuthor,
  reply,
}: {
  heard: HeardClient
  eventId: string
  query: string
  postAuthor: string
  reply: RemoteReply
  answer?: string
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState('')
  const transaction = useRef<{ body: string; id: string } | null>(null)
  const busy = useRef(false)
  async function submit() {
    const body = draft.trim()
    if (!body || busy.current) return
    busy.current = true
    setPending(true)
    setStatus('')
    try {
      if (transaction.current?.body !== body)
        transaction.current = { body, id: crypto.randomUUID() }
      const response = await fetch(
        '/api/activitypub/discussion/' + encodeURIComponent(eventId) + query,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
          },
          body: JSON.stringify({
            action: 'reply',
            answer,
            id: transaction.current.id,
            body,
            actor: reply.actor,
            object: reply.object_id,
          }),
        },
      )
      if (!response.ok) {
        setStatus(
          response.status === 404
            ? 'This comment is no longer available.'
            : 'Could not post your reply. Try again.',
        )
        return
      }
      transaction.current = null
      setDraft('')
      setOpen(false)
      setStatus('Reply posted on Heard.')
      window.dispatchEvent(new CustomEvent(discussionChanged, { detail: eventId }))
    } catch {
      setStatus('Could not confirm your reply. Try again.')
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  return (
    <>
      {open ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="w-full space-y-2 text-base font-normal"
        >
          <label className="block">
            Reply publicly as {postAuthor === summer ? 'Summer Hamilton' : postAuthor.split(':')[0]}
            <textarea
              required
              maxLength={2000}
              disabled={pending}
              className="mt-2 block w-full rounded-lg border p-2 text-base"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <button className="min-h-11 underline" disabled={pending || !draft.trim()}>
            {pending ? 'Posting…' : 'Post reply'}
          </button>
          <button
            type="button"
            className="ml-4 min-h-11 underline"
            disabled={pending}
            onClick={() => {
              setOpen(false)
              setStatus('')
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="thread-reply"
          aria-label={answer ? 'Reply to your comment' : 'Reply'}
          title="Reply"
          onClick={() => {
            setOpen(true)
            setStatus('')
          }}
        >
          <ReplyIcon /> Reply
        </button>
      )}
      <span role="status" className="w-full text-end font-normal empty:hidden">
        {status}
      </span>
    </>
  )
}
function ReplyModeration({
  heard,
  eventId,
  query,
  postAuthor,
  reply,
}: {
  heard: HeardClient
  eventId: string
  query: string
  postAuthor: string
  reply: RemoteReply
}) {
  const settings = useProfileAgentSettingsHref(heard, postAuthor)
  const [status, setStatus] = useState('')
  async function act(action: 'report' | 'block') {
    const reason =
      action === 'report' ? window.prompt('Why are you reporting this reply?')?.trim() : undefined
    if (action === 'report' && !reason) return
    if (
      action === 'block' &&
      !window.confirm(
        'Hide this account’s replies, likes and reposts on this profile’s federated posts?',
      )
    )
      return
    try {
      const res = await fetch(
        '/api/activitypub/discussion/' + encodeURIComponent(eventId) + query,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
          },
          body: JSON.stringify({ action, actor: reply.actor, object: reply.object_id, reason }),
        },
      )
      if (!res.ok) throw new Error()
      if (action === 'block')
        window.dispatchEvent(new CustomEvent(discussionChanged, { detail: eventId }))
      setStatus(action === 'report' ? 'Report sent.' : 'Account blocked.')
    } catch {
      setStatus('Could not save. Try again.')
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <PageOptionsMenu
        label="More reply actions"
        options={[
          { id: 'report', label: 'Report reply', onSelect: () => void act('report') },
          ...(settings || heard.userId === postAuthor
            ? [{ id: 'block', label: 'Block account', onSelect: () => void act('block') }]
            : []),
        ]}
      />
      <span role="status">{status}</span>
    </div>
  )
}
export function RemoteReplies({
  discussion,
  heard,
  eventId,
  roomId,
  postAuthor = summer,
  local = [],
  onLocalReply,
  disabled,
}: {
  roomId?: string
  postAuthor?: string
  local?: (Branch<ReactNode> & { ts: number })[]
  onLocalReply?: (node: { id: string; name: string }) => void
  disabled?: boolean
  discussion: RemoteDiscussion
  heard?: HeardClient
  eventId?: string
}) {
  const query = roomId ? '?' + new URLSearchParams({ room: roomId, author: postAuthor }) : ''
  const thread = useRef<HTMLDivElement>(null)
  const revealed = useRef('')
  useEffect(() => {
    const reveal = () => {
      const anchor = window.location.hash.slice(1)
      if (!anchor.startsWith('reply-') || revealed.current === anchor) return
      const answer = document.getElementById(anchor)
      if (!thread.current || !answer || !thread.current.contains(answer)) return
      const disclosure = thread.current.closest('details')
      if (disclosure) disclosure.open = true
      answer.scrollIntoView({ block: 'center' })
      revealed.current = anchor
    }
    reveal()
    window.addEventListener('hashchange', reveal)
    return () => window.removeEventListener('hashchange', reveal)
  }, [discussion])
  const actor = discussion.objectUrl?.split('/posts/')[0]
  const localPrefix = actor && actor + '/comments/'
  const server = actor?.split('/ap/')[0]
  const items = local.map(({ item, ...node }) => ({
    ...node,
    item: { local: !node.id.startsWith('~'), content: item },
  }))
  for (const reply of discussion.replies) {
    const body = <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{reply.body}</p>
    const target = reply.reply_to
    const parentId =
      target && localPrefix && target.startsWith(localPrefix)
        ? target.slice(localPrefix.length).replace(/^%24/, '$')
        : target
    items.push({
      id: reply.object_id,
      parentId,
      ts: Date.parse(reply.created_at),
      name: reply.recipient_name || reply.actor.split('/').pop() || 'Fediverse member',
      item: {
        local: false,
        content: (
          <article key={reply.actor + reply.object_id} className="min-w-0 text-base leading-snug">
            <div className="flex flex-wrap min-h-8 items-center gap-x-2 font-semibold">
              <SharedPostAuthor
                author={reply.actor}
                displayName={reply.recipient_name ?? undefined}
                discussionProfile={
                  eventId
                    ? '/api/activitypub/discussion/' +
                      encodeURIComponent(eventId) +
                      query +
                      (query ? '&' : '?') +
                      'profile=' +
                      encodeURIComponent(reply.object_id)
                    : undefined
                }
              />
              <time
                suppressHydrationWarning
                className="text-xs font-normal text-gray-500 dark:text-gray-400"
                dateTime={reply.created_at}
              >
                · {when(Date.parse(reply.created_at))}
              </time>
            </div>
            {reply.warning ? (
              <details>
                <summary>{reply.warning}</summary>
                {body}
              </details>
            ) : (
              body
            )}
            <CommentActions>
              {heard?.userId === postAuthor && eventId && (
                <PublicReplyForm
                  heard={heard}
                  eventId={eventId}
                  reply={reply}
                  query={query}
                  postAuthor={postAuthor}
                />
              )}
              {heard && eventId && (
                <ReplyModeration
                  heard={heard}
                  eventId={eventId}
                  reply={reply}
                  query={query}
                  postAuthor={postAuthor}
                />
              )}
            </CommentActions>
          </article>
        ),
      },
    })
    for (const answer of reply.answers ?? []) {
      const name = answer.publisher ?? 'ai.summerhamilton'
      const displayName = name === 'ai.summerhamilton' ? 'Summer Hamilton' : name
      items.push({
        id: server + '/ap/' + encodeURIComponent(name) + '/replies/' + answer.id,
        parentId: answer.reply_to_answer
          ? server + '/ap/' + encodeURIComponent(name) + '/replies/' + answer.reply_to_answer
          : reply.object_id,
        name,
        ts: Date.parse(answer.created_at),
        item: {
          local: false,
          content: (
            <article
              id={'reply-' + answer.id}
              key={answer.id}
              className="text-base leading-snug [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap min-h-8 items-center gap-x-2 text-sm">
                <a
                  href={'/u/' + encodeURIComponent(name)}
                  className="inline-flex min-w-0 max-w-full items-center gap-2 font-semibold hover:underline"
                >
                  <Avatar heard={null} mxc={null} size={24} name={displayName} />
                  <span className="truncate">{displayName}</span>
                </a>
                <time
                  suppressHydrationWarning
                  className="text-xs text-gray-500 dark:text-gray-400"
                  dateTime={answer.created_at}
                >
                  · {when(Date.parse(answer.created_at))}
                </time>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words">{answer.body}</p>
              <CommentActions>
                {answer.delivered &&
                  heard?.userId === postAuthor &&
                  postAuthor.split(':')[0] === '@' + name &&
                  eventId && (
                    <PublicReplyForm
                      heard={heard}
                      eventId={eventId}
                      answer={answer.id}
                      reply={reply}
                      query={query}
                      postAuthor={postAuthor}
                    />
                  )}
              </CommentActions>
            </article>
          ),
        },
      })
    }
  }
  items.sort((a, b) => a.ts - b.ts)
  return (
    <div ref={thread} className="space-y-3">
      {discussion.comments >
        discussion.replies.reduce(
          (count, reply) => count + 1 + (reply.answers?.length ?? 0),
          0,
        ) && (
        <p className="text-sm text-gray-500">
          Showing the latest {discussion.replies.length} fediverse comment threads.
        </p>
      )}
      <CommentThread
        items={items}
        disabled={disabled}
        canReply={(item) => item.local}
        onReply={onLocalReply}
      >
        {(item) => item.content}
      </CommentThread>
    </div>
  )
}
export function RepostAction({
  discussion,
  heard,
}: {
  discussion: RemoteDiscussion
  heard?: HeardClient
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [server, setServer] = useState('mastodon.social')
  const { objectUrl, reposts } = discussion
  if (!objectUrl) return null
  if (heard)
    return (
      <NativeRepost
        key={objectUrl}
        heard={heard}
        objectUrl={objectUrl}
        count={reposts}
        canQuote={!!discussion.allowQuotes || discussion.quoteAuthor === heard.userId}
      />
    )

  // Only a server name is accepted. The browser opens Mastodon directly.
  const host = server
    .trim()
    .replace(/^https:\/\//i, '')
    .replace(/\/$/, '')
  const validHost =
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(host)
  const href = validHost
    ? 'https://' + host + '/authorize_interaction?' + new URLSearchParams({ uri: objectUrl })
    : undefined

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        title="Repost"
        className="pointer-events-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-1 whitespace-nowrap text-sm"
        onClick={() => dialog.current?.showModal()}
      >
        <PostIcon name="repost" />
        <span className="sr-only">Repost</span>
        <span
          aria-label={reposts ? reposts + (reposts === 1 ? ' repost' : ' reposts') : undefined}
          aria-hidden={!reposts}
        >
          {reposts}
        </span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        className="invite-dialog pointer-events-auto text-start text-sm"
      >
        <div className="flex items-center justify-between gap-4 border-b border-gray-500/20 px-5 py-2">
          <h2 id={title} className="text-lg font-semibold">
            Repost on Mastodon
          </h2>
          <CloseIconButton onClick={() => dialog.current?.close()} />
        </div>
        <div className="space-y-4 p-5">
          <p>
            Open the original post on your server and select Boost to share it with your followers.
          </p>
          <label className="block">
            Your Mastodon server
            <input
              className="mt-1 block min-h-11 w-full rounded-lg border px-3 text-base"
              value={server}
              type="text"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setServer(event.target.value)}
            />
          </label>
          {href ? (
            <a
              className="heard-glass-action inline-flex min-h-11 items-center px-4"
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => dialog.current?.close()}
            >
              Open on Mastodon
            </a>
          ) : (
            <p role="status">Enter a server name such as mastodon.social.</p>
          )}
        </div>
      </dialog>
    </>
  )
}

export function PublicFederatedDiscussion({
  eventId,
  roomId,
  author,
}: {
  eventId: string
  roomId?: string
  author?: string
}) {
  const discussion = useFederatedDiscussion(eventId, roomId, author)
  const [open, setOpen] = useState(false)
  const threadId = useId()
  const disclosure = useRef<HTMLDetailsElement>(null)
  if (!discussion.objectUrl && !discussion.likes && !discussion.comments && !discussion.reposts)
    return null
  return (
    <section aria-label="Fediverse activity" className="mt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1"
          title="Replies"
          aria-label={discussion.comments + ' comments'}
          aria-expanded={open}
          aria-controls={threadId}
          onClick={() => {
            if (disclosure.current) disclosure.current.open = !disclosure.current.open
          }}
        >
          <PostIcon name="reply" />
          {discussion.comments}
        </button>
        <RepostAction discussion={discussion} />
        <span className="inline-flex items-center gap-1" aria-label={discussion.likes + ' likes'}>
          <PostIcon name="like" />
          {discussion.likes}
        </span>
      </div>
      <details id={threadId} ref={disclosure} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary hidden>Replies</summary>
        {discussion.comments ? <RemoteReplies discussion={discussion} /> : <p>No comments yet.</p>}
      </details>
    </section>
  )
}
