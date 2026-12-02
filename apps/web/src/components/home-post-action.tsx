'use client'

import type { HeardClient } from '@heard/core'
import { ownAudiences } from '@/lib/client/audiences'
import { CreatePostDialog } from './create-post-dialog'
import { Spinner } from './feed-loading'
import { PostComposer } from './post-composer'

/** Compose with the feed's existing session, including when the first sync is still underway. */
export function HomePostAction({
  heard,
  name,
  failed,
}: {
  heard: HeardClient | null
  name: string
  failed: boolean
}) {
  return (
    <CreatePostDialog
      context="Your profile"
      label={
        <span aria-hidden="true" className="text-2xl leading-none">
          +
        </span>
      }
      triggerLabel={`Post as ${name}`}
      triggerClassName="profile-post-action"
      testId="profile-post"
    >
      {(close) => {
        if (heard?.profileRoomId) {
          return <PostComposer heard={heard} audiences={ownAudiences(heard)} onPosted={close} />
        }
        if (failed || heard) {
          return (
            <div>
              <p role="alert">Couldn’t open the post editor.</p>
              <button
                type="button"
                className="min-h-11 underline"
                onClick={() => window.location.reload()}
              >
                Reload and try again
              </button>
            </div>
          )
        }
        return <Spinner label="Opening post editor…" />
      }}
    </CreatePostDialog>
  )
}
