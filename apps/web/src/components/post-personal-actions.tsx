'use client'
import { heardGroupState, type HeardClient, type HeardPost } from '@heard/core'
import { PostIcon } from './post-icon'
import { PageOptionsMenu } from './page-options-menu'
import { reportWithPrompt } from '@/lib/client/reports-api'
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
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(postPath(reference), window.location.origin).href)
      setMessage('Link copied.')
    } catch {
      setMessage('Could not copy the link.')
    }
  }
  return (
    <>
      <div className="post-personal-actions pointer-events-auto ml-auto inline-flex items-center">
        <button
          type="button"
          aria-label="Share post"
          title="Share post"
          onClick={share}
          className="grid size-11 place-items-center"
        >
          <PostIcon name="share" />
        </button>
        <button
          type="button"
          aria-pressed={saved}
          aria-label={saved ? 'Remove from saved posts' : 'Save post'}
          title={saved ? 'Remove from saved posts' : 'Save post'}
          disabled={pending || !bookmarks}
          onClick={save}
          className="grid size-11 place-items-center"
        >
          <PostIcon name="save" filled={saved} />
        </button>
        <PageOptionsMenu
          label="More post actions"
          options={[
            { id: 'copy', label: 'Copy link to post', onSelect: copyLink },
            ...(post.author !== heard.userId
              ? [
                  {
                    id: 'report',
                    label: 'Report post',
                    onSelect: () =>
                      void reportWithPrompt(heard, {
                        roomId: post.roomId,
                        eventId: post.eventId,
                        reportedUserId: post.author,
                      }).catch(() => setMessage('Could not report post.')),
                  },
                ]
              : []),
          ]}
        />
      </div>
      {message && (
        <span role="status" className="basis-full text-xs">
          {message}
        </span>
      )}
    </>
  )
}
