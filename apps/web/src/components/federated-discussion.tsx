'use client'
import type { HeardClient } from '@heard/core'
import { useProfileAgentSettingsHref } from '@/lib/client/use-profile-agent-settings'
import { useEffect, useState } from 'react'

export interface RemoteReply {
  object_id: string
  actor: string
  body: string
  warning: string | null
  created_at: string
}
export interface RemoteDiscussion {
  likes: number
  comments: number
  replies: RemoteReply[]
}
const empty: RemoteDiscussion = { likes: 0, comments: 0, replies: [] }
export function useFederatedDiscussion(eventId: string | null) {
  const [result, setResult] = useState<{ eventId: string; data: RemoteDiscussion } | null>(null)
  useEffect(() => {
    if (!eventId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const res = await fetch('/api/activitypub/discussion/' + encodeURIComponent(eventId!), {
          signal: controller.signal,
        })
        if (res.ok || res.status === 404) {
          const data: RemoteDiscussion = res.ok ? await res.json() : empty
          if (!controller.signal.aborted) setResult({ eventId: eventId!, data })
        }
      } catch {
        /* A transient connection failure can be retried while the post is open. */
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 30000)
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [eventId])
  return result?.eventId === eventId ? result.data : empty
}
function ReplyModeration({
  heard,
  eventId,
  reply,
}: {
  heard: HeardClient
  eventId: string
  reply: RemoteReply
}) {
  const settings = useProfileAgentSettingsHref(heard, '@ai.summerhamilton:heardme.app')
  const [status, setStatus] = useState('')
  async function act(action: 'report' | 'block') {
    const reason =
      action === 'report' ? window.prompt('Why are you reporting this reply?')?.trim() : undefined
    if (action === 'report' && !reason) return
    if (
      action === 'block' &&
      !window.confirm('Hide this account’s replies and likes on Summer’s federated photos?')
    )
      return
    try {
      const res = await fetch('/api/activitypub/discussion/' + encodeURIComponent(eventId), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
        },
        body: JSON.stringify({ action, actor: reply.actor, object: reply.object_id, reason }),
      })
      if (!res.ok) throw new Error()
      setStatus(action === 'report' ? 'Report sent.' : 'Account blocked.')
    } catch {
      setStatus('Could not save. Try again.')
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <button className="min-h-11 underline" onClick={() => void act('report')}>
        Report
      </button>
      {(settings || heard.userId === '@ai.summerhamilton:heardme.app') && (
        <button className="min-h-11 underline" onClick={() => void act('block')}>
          Block account
        </button>
      )}
      <span role="status">{status}</span>
    </div>
  )
}
export function RemoteReplies({
  discussion,
  heard,
  eventId,
}: {
  discussion: RemoteDiscussion
  heard?: HeardClient
  eventId?: string
}) {
  return (
    <>
      {discussion.comments > discussion.replies.length && (
        <p className="text-sm text-gray-500">
          Showing the latest {discussion.replies.length} fediverse replies.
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
              @{name}@{url.host}
            </a>
            {reply.warning ? (
              <details>
                <summary>{reply.warning}</summary>
                {body}
              </details>
            ) : (
              body
            )}
            {heard && eventId && <ReplyModeration heard={heard} eventId={eventId} reply={reply} />}
          </article>
        )
      })}
    </>
  )
}
export function PublicFederatedDiscussion({ eventId }: { eventId: string }) {
  const discussion = useFederatedDiscussion(eventId)
  if (!discussion.likes && !discussion.comments) return null
  return (
    <section aria-label="Fediverse activity" className="mt-3 space-y-3 text-sm">
      {discussion.likes > 0 && (
        <p>
          ❤️ {discussion.likes} {discussion.likes === 1 ? 'like' : 'likes'}
        </p>
      )}
      {discussion.comments > 0 && (
        <details>
          <summary className="cursor-pointer">
            {discussion.comments} {discussion.comments === 1 ? 'comment' : 'comments'}
          </summary>
          <div className="mt-3 space-y-3">
            <RemoteReplies discussion={discussion} />
          </div>
        </details>
      )}
    </section>
  )
}
