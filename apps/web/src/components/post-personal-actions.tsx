'use client'
import {
  authorPostAudience,
  isProfilePublic,
  heardGroupState,
  type HeardClient,
  type HeardPost,
} from '@heard/core'
import { CreatePostDialog } from './create-post-dialog'
import Link from 'next/link'
import { updatePostAudience } from '@/lib/client/post-audience'
import { PostIcon } from './post-icon'
import { PageOptionsMenu } from './page-options-menu'
import { reportWithPrompt } from '@/lib/client/reports-api'
import { useState } from 'react'
import { postPath, refreshBookmarks, setBookmark, useBookmarks } from '@/lib/client/post-bookmarks'

export function PostPersonalActions({
  heard,
  post,
  editing = false,
}: {
  heard: HeardClient
  post: HeardPost
  editing?: boolean
}) {
  const bookmarks = useBookmarks(heard)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [chooseAudience, setChooseAudience] = useState(false)
  const [changing, setChanging] = useState(false)
  const [audienceError, setAudienceError] = useState('')
  const audience = post.author === heard.userId ? authorPostAudience(heard.matrix, post) : null
  const makingPublic = audience === 'connections'
  const targetLabel = makingPublic ? 'Everyone' : 'Connections'
  const room = heard.matrix.getRoom(post.roomId)
  const reference = {
    event_id: post.originalId ?? post.eventId,
    room_id: post.roomId,
    author: post.author,
    herd: !!post.herdName || (!!room && heardGroupState(room)?.kind === 'shared'),
  }
  const saved = !!bookmarks?.rows?.some(
    (row) => row.event_id === reference.event_id && row.author === post.author,
  )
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
            ...(audience
              ? [
                  {
                    id: 'audience',
                    label: 'Change audience…',
                    onSelect: () => {
                      setAudienceError('')
                      setChooseAudience(true)
                    },
                  },
                ]
              : []),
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
      {chooseAudience && audience && (
        <CreatePostDialog
          className="post-audience-dialog"
          hideTrigger
          openRequested
          title="Change audience"
          context={'Current audience · ' + (makingPublic ? 'Connections' : 'Everyone')}
          onRequestClose={() => setChooseAudience(false)}
          closeDisabled={changing}
        >
          {(close) => (
            <div className="space-y-4">
              {editing ? (
                <p>Save or cancel your edits before changing the audience.</p>
              ) : makingPublic && !isProfilePublic(heard.matrix) ? (
                <p>
                  To share with Everyone, turn on Public profile in{' '}
                  <Link className="underline" href="/settings">
                    Settings
                  </Link>
                  .
                </p>
              ) : (
                <>
                  <p>
                    {makingPublic
                      ? 'Anyone on Heard or the Fediverse can see this post. Its link stays the same. Earlier likes and replies stay visible only to Connections.'
                      : 'Only Connections will see this post on Heard. Its link stays the same. Previously shared media links and copies on other servers may still be accessible.'}
                  </p>
                  <button
                    type="button"
                    className="min-h-11 rounded-full border px-4 font-medium"
                    disabled={changing}
                    onClick={async () => {
                      setChanging(true)
                      setAudienceError('')
                      try {
                        await updatePostAudience(
                          heard,
                          post,
                          makingPublic ? 'everyone' : 'connections',
                        )
                        setMessage('Audience changed to ' + targetLabel + '.')
                        setChooseAudience(false)
                      } catch (error) {
                        setAudienceError(
                          error instanceof Error
                            ? error.message
                            : 'Could not change the audience. Try again.',
                        )
                      } finally {
                        setChanging(false)
                      }
                    }}
                  >
                    {changing ? 'Changing audience…' : 'Change to ' + targetLabel}
                  </button>
                </>
              )}
              {audienceError && <p role="alert">{audienceError}</p>}
              <button
                type="button"
                className="ml-3 min-h-11 underline"
                disabled={changing}
                onClick={close}
              >
                Cancel
              </button>
            </div>
          )}
        </CreatePostDialog>
      )}
      {message && (
        <span role="status" className="basis-full text-xs">
          {message}
        </span>
      )}
    </>
  )
}
