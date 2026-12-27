'use client'
import { PostIcon } from './post-icon'
import { useState, useEffect } from 'react'
import {
  isProfileRoomOf,
  loadConnectionsActivity,
  POST_AUDIENCE_POINTER,
  reactions,
  react,
  unreact,
  type HeardClient,
  type HeardPost,
} from '@heard/core'
import { checkGroupRules } from '@/lib/client/group-rules'
import { LikePeople } from './like-people'

export function useConnectionsActivity(
  heard: HeardClient,
  post: HeardPost,
  includeReplies: boolean,
) {
  const thread = post.connectionsThread
  const candidate = thread
    ? heard.matrix.getRoom(thread.roomId)
    : post.originalId && !post.wasEncrypted && !post.herdName
      ? heard.matrix
          .getRooms()
          .find((room) => room.getMyMembership() === 'join' && isProfileRoomOf(room, post.author))
      : undefined
  const room =
    candidate?.getMyMembership() === 'join' &&
    candidate.hasEncryptionStateEvent() &&
    isProfileRoomOf(candidate, post.author)
      ? candidate
      : undefined
  const pointer =
    room && !thread && post.originalId
      ? room.currentState.getStateEvents(POST_AUDIENCE_POINTER as never, post.originalId)
      : null
  const eventId =
    room &&
    (thread?.eventId ??
      (pointer?.getSender() === post.author
        ? (pointer.getContent().event_id as string)
        : undefined))
  const [result, setResult] = useState<{ room: typeof room; eventId: string; error: boolean }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!room || !eventId) return
    let active = true
    loadConnectionsActivity(heard.matrix, room, post.author, eventId, includeReplies).then(
      () => {
        if (active) setResult({ room, eventId, error: false })
      },
      () => {
        if (active) setResult({ room, eventId, error: true })
      },
    )
    return () => {
      active = false
    }
  }, [heard, room, eventId, post.author, includeReplies, attempt])
  if (!room || !eventId) return null
  const loaded = result?.room === room && result.eventId === eventId
  return {
    room,
    eventId,
    loading: !loaded,
    error: loaded && result.error,
    retry: () => {
      setResult(undefined)
      setAttempt((value) => value + 1)
    },
  }
}

export function PostLikeControl({
  heard,
  post,
  enabled,
  archive,
  remoteLikes,
  focused = false,
}: {
  heard: HeardClient
  post: HeardPost
  enabled: boolean
  archive: ReturnType<typeof useConnectionsActivity>
  remoteLikes: number
  focused?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const room = heard.matrix.getRoom(post.roomId)
  const heart = room && reactions(room, post.eventId, heard.userId).find((t) => t.key === '❤️')
  const earlier =
    archive && reactions(archive.room, archive.eventId, heard.userId).find((t) => t.key === '❤️')
  const pressed = !!(heart?.mine || earlier?.mine)
  const action = pressed ? 'Unlike post' : archive?.error ? 'Retry loading likes' : 'Like post'
  const icon = <PostIcon name="like" filled={pressed} />
  const publicCount = !room ? (post.publicCounts?.likes ?? 0) : 0
  return (
    <span
      className="post-like-actions pointer-events-auto"
      data-testid={focused ? 'post-like-control' : undefined}
    >
      {enabled || earlier?.mine ? (
        <button
          type="button"
          aria-pressed={pressed}
          aria-label={focused && !archive?.error ? 'React ❤️' : action}
          title={action}
          className="pointer-events-auto grid min-h-11 min-w-11 place-items-center"
          disabled={busy || archive?.loading}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              await checkGroupRules(heard, post.roomId)
              if (pressed) {
                if (earlier?.mine && archive)
                  await unreact(heard.matrix, archive.room.roomId, archive.eventId, '❤️')
                if (heart?.mine) await unreact(heard.matrix, post.roomId, post.eventId, '❤️')
              } else {
                if (archive?.error) {
                  archive.retry()
                  return
                }
                await react(heard.matrix, post.roomId, post.eventId, '❤️')
              }
            } catch {
              setError('Could not update like. Try again.')
            } finally {
              setBusy(false)
            }
          }}
        >
          {icon}
        </button>
      ) : (
        <span aria-label="Likes">{icon}</span>
      )}
      <LikePeople
        heard={heard}
        roomId={post.roomId}
        userIds={[...(heart?.userIds ?? []), ...(earlier?.userIds ?? [])]}
        remoteLikes={remoteLikes}
        showZero={!publicCount}
      />
      {publicCount > 0 && (
        <span data-testid="public-likes" className="text-sm" aria-label={publicCount + ' likes'}>
          {publicCount}
        </span>
      )}
      {error && <span role="alert">{error}</span>}
    </span>
  )
}

export function CommentAction({
  count,
  onClick,
}: {
  count: number | null
  onClick: (button: HTMLButtonElement) => void
}) {
  return (
    <button
      type="button"
      aria-label={count === null ? 'Open comments' : 'Open comments, ' + count}
      title="Reply"
      className="pointer-events-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-1"
      onClick={(e) => onClick(e.currentTarget)}
    >
      <PostIcon name="reply" />
      {count}
    </button>
  )
}
