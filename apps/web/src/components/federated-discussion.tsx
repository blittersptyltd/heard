'use client'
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
  object_id: string
  actor: string
  body: string
  answers?: { publisher?: string; id: string; body: string; created_at: string }[]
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
export function useFederatedDiscussion(eventId: string | null, roomId?: string, author?: string) {
  const [result, setResult] = useState<{ eventId: string; data: RemoteDiscussion } | null>(null)
  useEffect(() => {
    if (!eventId) return
    const query = roomId && author ? '?' + new URLSearchParams({ room: roomId, author }) : ''
    const controller = new AbortController()
    let version = 0
    async function refresh() {
      const request = ++version
      try {
        const res = await fetch(
          '/api/activitypub/discussion/' + encodeURIComponent(eventId!) + query,
          {
            signal: controller.signal,
          },
        )
        if (res.ok || res.status === 404) {
          const data: RemoteDiscussion = res.ok ? await res.json() : empty
          if (Array.isArray(data?.replies) && !controller.signal.aborted && request === version)
            setResult({ eventId: eventId!, data })
        }
      } catch {
        /* A transient connection failure can be retried while the post is open. */
      }
    }
    const onChange = (event: Event) => {
      if ((event as CustomEvent<string>).detail === eventId) void refresh()
    }
    window.addEventListener(discussionChanged, onChange)
    const timer = setInterval(refresh, 30000)
    void refresh()
    return () => {
      window.removeEventListener(discussionChanged, onChange)
      controller.abort()
      clearInterval(timer)
    }
  }, [eventId, roomId, author])
  return result?.eventId === eventId ? result.data : empty
}
function PublicReplyForm({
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
          className="space-y-2"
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
          className="inline-grid size-11 place-items-center"
          aria-label="Reply"
          title="Reply"
          onClick={() => {
            setOpen(true)
            setStatus('')
          }}
        >
          <PostIcon name="reply" />
        </button>
      )}
      <span role="status" className="ml-2">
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
}: {
  roomId?: string
  postAuthor?: string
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
      {discussion.replies.map((reply) => {
        const url = new URL(reply.actor)
        const name = url.pathname.split('/').filter(Boolean).pop()
        const body = <p className="mt-1 whitespace-pre-wrap break-words">{reply.body}</p>
        return (
          <article key={reply.actor + reply.object_id} className="min-w-0 text-sm">
            <a
              className="break-all font-medium underline"
              href={reply.actor}
              rel="external nofollow ugc"
            >
              {reply.recipient_name ?? '@' + name + '@' + url.host}
            </a>
            {reply.warning ? (
              <details>
                <summary>{reply.warning}</summary>
                {body}
              </details>
            ) : (
              body
            )}
            {reply.answers?.map((answer) => (
              <article
                id={'reply-' + answer.id}
                key={answer.id}
                className="my-2 ms-3 border-s-2 ps-3"
              >
                <a
                  href={'/u/' + encodeURIComponent(answer.publisher ?? 'ai.summerhamilton')}
                  className="font-medium underline"
                >
                  {answer.publisher && answer.publisher !== 'ai.summerhamilton'
                    ? answer.publisher
                    : 'Summer Hamilton'}
                </a>
                <p className="mt-1 whitespace-pre-wrap break-words">{answer.body}</p>
              </article>
            ))}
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
          </article>
        )
      })}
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
