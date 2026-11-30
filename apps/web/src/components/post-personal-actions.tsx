'use client'
import { heardGroupState, type HeardClient, type HeardPost } from '@heard/core'
import { useState } from 'react'
import { postPath, refreshBookmarks, setBookmark, useBookmarks } from '@/lib/client/post-bookmarks'

export function PostPersonalActions({ heard, post }: { heard: HeardClient; post: HeardPost }) {
  const bookmarks = useBookmarks(heard)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const room = heard.matrix.getRoom(post.roomId)
  const reference = {
    event_id: post.eventId,
    room_id: post.roomId,
    author: post.author,
    herd: !!post.herdName || (!!room && heardGroupState(room)?.kind === 'shared'),
  }
  const saved = !!bookmarks?.rows?.some((row) => row.event_id === post.eventId)
  async function save() {
    setMessage('')
    if (bookmarks?.error) {
      refreshBookmarks(heard)
      setMessage('Reloading saved posts. Try again.')
      return
    }
    setPending(true)
    try {
      await setBookmark(heard, reference, !saved)
    } catch {
      setMessage('Could not update saved posts. Try again.')
    } finally {
      setPending(false)
    }
  }
  async function share() {
    setMessage('')
    const url = new URL(postPath(reference), window.location.origin).href
    try {
      if (navigator.share) await navigator.share({ url })
      else {
        await navigator.clipboard.writeText(url)
        setMessage('Link copied.')
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        setMessage('Could not share the link.')
    }
  }
  return (
    <>
      <button
        type="button"
        aria-pressed={saved}
        aria-label={saved ? 'Remove from saved posts' : 'Save post'}
        title={saved ? 'Remove from saved posts' : 'Save post'}
        disabled={pending || !bookmarks}
        onClick={save}
        className="pointer-events-auto inline-grid size-11 place-items-center"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill={saved ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        >
          <path d="M6 4h12v17l-6-4-6 4z" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Share post"
        title="Share post"
        onClick={share}
        className="pointer-events-auto inline-grid size-11 place-items-center"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <circle cx="5" cy="12" r="3" />
          <circle cx="18" cy="5" r="3" />
          <circle cx="18" cy="19" r="3" />
          <path d="m8 10.5 7.4-4m-7.4 7 7.4 4" />
        </svg>
      </button>
      {message && (
        <span role="status" className="text-xs">
          {message}
        </span>
      )}
    </>
  )
}
