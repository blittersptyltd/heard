'use client'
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
  const icon = (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-5"
      fill={pressed ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.7"
    >
      <path d="M20.8 4.9a5.5 5.5 0 0 0-7.8 0L12 6l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.3a5.5 5.5 0 0 0 0-7.8Z" />
    </svg>
  )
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
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      >
        <path d="M21 11.5a8.5 8.5 0 0 1-8.6 8.5 10 10 0 0 1-4.3-.9L3 21l1.6-5a8.5 8.5 0 1 1 16.4-4.5Z" />
      </svg>
      {count}
    </button>
  )
}
