'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { acceptGroupHistory, roomPosts, watchRoom, loadOlder, type HeardPost } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { requireGroupRules } from '@/lib/client/group-rules'
import { AppHeader } from '@/components/app-header'
import { PostList } from '@/components/post-list'
import { PostComposer } from '@/components/post-composer'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { GroupRulesPanel } from '@/components/group-rules'

export default function GroupPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const router = useRouter()
  const { heard, error } = useHeard()
  const version = useRoomsVersion(heard)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [posts, setPosts] = useState<HeardPost[]>([])
  const [ready, setReady] = useState(false)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const room = heard?.matrix.getRoom(roomId) ?? null
  const membership = room?.getMyMembership()
  useEffect(() => {
    if (!heard) return
    let active = true
    void loadOwnProfile(heard).then((p) => {
      if (active) setProfile(p)
    })
    return () => {
      active = false
    }
  }, [heard])
  useEffect(() => {
    if (!heard || !room || membership !== 'join') return
    const refresh = () => setPosts(roomPosts(room))
    refresh()
    const stop = watchRoom(heard.matrix, roomId, refresh)
    let importing = false
    let attempts = 0
    const importHistory = async () => {
      if (importing || attempts >= 15) return
      importing = true
      attempts += 1
      try {
        if (await acceptGroupHistory(heard.matrix, roomId)) {
          attempts = 15
          refresh()
        }
      } finally {
        importing = false
      }
    }
    void importHistory()
    const retry = window.setInterval(() => void importHistory(), 2000)
    void loadOlder(heard.matrix, room, 50)
      .then(refresh)
      .catch(() => setFailure('Could not load older posts.'))
    return () => {
      stop()
      window.clearInterval(retry)
    }
  }, [heard, room, roomId, membership])
  void version
  async function acceptInvite() {
    if (!heard) return
    setBusy(true)
    try {
      await requireGroupRules(heard, roomId)
      await heard.matrix.joinRoom(roomId)
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Could not join group.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="home-shell group-shell">
      <AppHeader heard={heard} profile={profile} />
      {(error || failure) && (
        <p role="alert" className="p-4 text-red-600">
          {error || failure}
        </p>
      )}
      {heard && (
        <div className="home-feed">
          <PostList
            heard={heard}
            posts={membership === 'join' ? posts : []}
            roomIds={[roomId]}
            presentation="home"
            leading={
              <section className="home-controls" aria-label="Group information">
                <p className="text-xs uppercase tracking-widest text-gray-500">Shared group</p>
                <h1 data-testid="group-title" className="mt-2 text-2xl font-semibold">
                  {room?.name ?? 'Group'}
                </h1>
                <p className="mt-2 text-sm text-gray-500">
                  A private feed for everyone in this group.
                </p>
                {membership === 'join' && (
                  <Link
                    href={`/g/${encodeURIComponent(roomId)}/members`}
                    data-testid="members-link"
                    className="mt-4 block underline"
                  >
                    {room?.getJoinedMemberCount()} members
                  </Link>
                )}
                <GroupRulesPanel key={roomId} heard={heard} roomId={roomId} onReady={setReady} />
                {membership === 'invite' ? (
                  <div className="mt-4 flex gap-3">
                    <button
                      disabled={!ready || busy}
                      onClick={() => void acceptInvite()}
                      className="rounded-lg border px-4 py-2 disabled:opacity-50"
                    >
                      Join group
                    </button>
                    <button
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true)
                        try {
                          await heard.matrix.leave(roomId)
                          router.push('/home')
                        } catch {
                          setFailure('Could not decline invitation.')
                          setBusy(false)
                        }
                      }}
                      className="underline"
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  membership === 'join' &&
                  (ready ? (
                    <div className="mt-4">
                      <CreatePostDialog
                        key={roomId}
                        context={`${room?.name ?? 'Group'} · Group members`}
                      >
                        {(close) => (
                          <PostComposer
                            heard={heard}
                            audiences={[{ roomId, label: 'Group members' }]}
                            onPosted={close}
                          />
                        )}
                      </CreatePostDialog>
                    </div>
                  ) : (
                    <p className="mt-4 text-sm">Accept the current rules before posting.</p>
                  ))
                )}
              </section>
            }
          />
        </div>
      )}
    </main>
  )
}
