'use client'
import { reportOption } from '@/components/publication-origin'
import { useFilterAsOption } from './filter-as'
import {
  localpart,
  authorPostAudience,
  isProfilePublic,
  heardGroupState,
  type HeardClient,
  type HeardPost,
  type PostAudience,
} from '@heard/core'
import { CreatePostDialog } from './create-post-dialog'
import Link from 'next/link'
import { updatePostAudience } from '@/lib/client/post-audience'
import { PostIcon } from './post-icon'
import { useFrequencyOption } from './profile-frequency'
import { PageOptionsMenu } from './page-options-menu'
import { reportWithPrompt } from '@/lib/client/reports-api'
import { useState } from 'react'
import { postPath, refreshBookmarks, setBookmark, useBookmarks } from '@/lib/client/post-bookmarks'

export function PostPersonalActions({
  heard,
  post,
  editing = false,
  frequencyBlocked,
}: {
  heard: HeardClient
  post: HeardPost
  editing?: boolean
  frequencyBlocked?: string
}) {
  const bookmarks = useBookmarks(heard)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [chooseAudience, setChooseAudience] = useState(false)
  const [changing, setChanging] = useState(false)
  const [audienceError, setAudienceError] = useState('')
  const audience = post.author === heard.userId ? authorPostAudience(heard.matrix, post) : null
  const [target, setTarget] = useState<PostAudience>('connections')
  const [allowQuotes, setAllowQuotes] = useState(false)
  const audienceChanged = target !== audience
  const quoteChanged = target === 'everyone' && allowQuotes !== (post.allowQuotes === true)
  const needsPublicProfile =
    chooseAudience && audienceChanged && target === 'everyone' && !isProfilePublic(heard.matrix)
  const room = heard.matrix.getRoom(post.roomId)
  const reference = {
    event_id: post.originalId ?? post.eventId,
    room_id: post.roomId,
    author: post.author,
    herd: !!post.herdName || (!!room && heardGroupState(room)?.kind === 'shared'),
  }
  const feed = useFrequencyOption(
    { heard, source: post.author, label: '@' + localpart(post.author) },
    frequencyBlocked,
  )
  const filters = useFilterAsOption(
    { heard, actor: post.author, label: '@' + localpart(post.author) },
    frequencyBlocked,
  )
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
                      setTarget(audience)
                      setAllowQuotes(post.allowQuotes === true)
                      setAudienceError('')
                      setChooseAudience(true)
                    },
                  },
                ]
              : []),
            { id: 'copy', label: 'Copy link to post', onSelect: copyLink },
            ...(post.author !== heard.userId
              ? [
                  ...(reference.herd ? [] : [feed.option]),
                  filters.option,
                  reportOption(
                    heard,
                    post.originalId ?? post.eventId,
                    post.author,
                    post.roomId,
                    setMessage,
                  ),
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
      {feed.dialog}
      {filters.dialog}
      {chooseAudience && audience && (
        <CreatePostDialog
          className="post-audience-dialog pointer-events-auto"
          hideTrigger
          openRequested
          title="Change audience"
          context={'Current audience · ' + (audience === 'everyone' ? 'Everyone' : 'Connections')}
          onRequestClose={() => setChooseAudience(false)}
          closeDisabled={changing}
        >
          {(close) => (
            <div className="space-y-4">
              {editing ? (
                <p>Save or cancel your post edits first.</p>
              ) : (
                <>
                  <label className="block">
                    Audience
                    <select
                      className="mt-1 block min-h-11 w-full rounded-lg border bg-transparent px-3 text-base"
                      value={target}
                      disabled={changing}
                      onChange={(event) => setTarget(event.target.value as PostAudience)}
                    >
                      <option value="everyone">Everyone</option>
                      <option value="connections">Connections</option>
                    </select>
                  </label>
                  {needsPublicProfile ? (
                    <p>
                      To share with Everyone, turn on Public profile in{' '}
                      <Link className="underline" href="/settings">
                        Settings
                      </Link>
                      .
                    </p>
                  ) : (
                    audienceChanged && (
                      <p>
                        {target === 'everyone'
                          ? 'Anyone on Heard or the Fediverse can see this post. Its link stays the same. Earlier likes and replies stay visible only to Connections.'
                          : 'Only Connections will see this post on Heard. Its link stays the same. Previously shared media links and copies on other servers may still be accessible.'}
                      </p>
                    )
                  )}
                  {target === 'everyone' && !needsPublicProfile && (
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={allowQuotes}
                        disabled={changing}
                        onChange={(event) => setAllowQuotes(event.target.checked)}
                      />
                      Allow quoting
                    </label>
                  )}
                  <button
                    type="button"
                    className="min-h-11 rounded-full border px-4 font-medium"
                    disabled={changing || needsPublicProfile || (!audienceChanged && !quoteChanged)}
                    onClick={async () => {
                      setChanging(true)
                      setAudienceError('')
                      try {
                        await updatePostAudience(
                          heard,
                          post,
                          target,
                          target === 'everyone' ? allowQuotes : undefined,
                        )
                        window.dispatchEvent(
                          new CustomEvent('heard:federated-discussion-updated', {
                            detail: post.eventId,
                          }),
                        )
                        setMessage(
                          audienceChanged
                            ? 'Audience changed to ' +
                                (target === 'everyone' ? 'Everyone.' : 'Connections.')
                            : allowQuotes
                              ? 'Quoting allowed.'
                              : 'Quoting turned off.',
                        )
                        setChooseAudience(false)
                      } catch (error) {
                        setAudienceError(
                          error instanceof Error
                            ? error.message
                            : 'Could not save changes. Try again.',
                        )
                      } finally {
                        setChanging(false)
                      }
                    }}
                  >
                    {changing ? 'Saving…' : 'Save changes'}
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
