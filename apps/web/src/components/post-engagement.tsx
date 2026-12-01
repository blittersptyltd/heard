'use client'
import { PostIcon } from './post-icon'
import { useState } from 'react'
import { toggleReaction, type HeardClient, type HeardPost } from '@heard/core'
import { checkGroupRules } from '@/lib/client/group-rules'

export function HeartAction({
  heard,
  post,
  enabled,
  pressed,
}: {
  heard: HeardClient
  post: HeardPost
  enabled: boolean
  pressed: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const icon = <PostIcon name="like" filled={pressed} />
  if (!enabled) return <span aria-label="Likes">{icon}</span>
  return (
    <>
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={pressed ? 'Unlike post' : 'Like post'}
        title={pressed ? 'Unlike post' : 'Like post'}
        className="pointer-events-auto grid min-h-11 min-w-11 place-items-center"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            await checkGroupRules(heard, post.roomId)
            await toggleReaction(heard.matrix, post.roomId, post.eventId, '❤️')
          } catch {
            setError('Could not update like. Try again.')
          } finally {
            setBusy(false)
          }
        }}
      >
        {icon}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  )
}

export function CommentAction({
  count,
  onClick,
}: {
  count: number
  onClick: (button: HTMLButtonElement) => void
}) {
  return (
    <button
      type="button"
      aria-label={'Open comments, ' + count}
      title="Reply"
      className="pointer-events-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-1"
      onClick={(e) => onClick(e.currentTarget)}
    >
      <PostIcon name="reply" />
      {count}
    </button>
  )
}
