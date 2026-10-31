'use client'

import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  acceptGroupHistory,
  herdProfile,
  isGroupChat,
  roomPosts,
  watchRoom,
  loadOlder,
  type HeardPost,
} from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { requireGroupRules } from '@/lib/client/group-rules'
import { AppHeader } from '@/components/app-header'
import { PostList } from '@/components/post-list'
import { PostComposer } from '@/components/post-composer'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { GroupRulesPanel } from '@/components/group-rules'
import { GroupHeader } from '@/components/group-header'
import { HerdProfileSummary } from '@/components/herd-profile'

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
  const [aboutOpen, setAboutOpen] = useState(false)
  const room = heard?.matrix.getRoom(roomId) ?? null
  const membership = room?.getMyMembership()
  // A Messages group chat is a shared room too; it has no Groups page of its own.
  const chat = room ? isGroupChat(room) : false
  useEffect(() => {
    if (!chat) return
    const query = typeof window === 'undefined' ? '' : window.location.search
    router.replace(`/messages/${encodeURIComponent(roomId)}${query}`)
  }, [chat, roomId, router])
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
  if (chat)
    return (
      <main className="p-6 text-sm text-gray-500 lg:p-8" data-testid="opening-chat">
        Opening the chat in Messages…
      </main>
    )
  /** The rules live in the collapsed About section; this opens it when they need accepting. */
  function rulesPrompt(text: string) {
    return (
      <p data-testid="rules-prompt" className="text-sm">
        {text}{' '}
        <button type="button" onClick={() => setAboutOpen(true)} className="min-h-11 underline">
          Review rules
        </button>
      </p>
    )
  }
  async function acceptInvite() {
    if (!heard) return
    setBusy(true)
    try {
      await requireGroupRules(heard, roomId)
      await heard.matrix.joinRoom(roomId)
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Could not join herd.')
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
              <GroupHeader
                name={room?.name ?? 'Herd'}
                topic={room ? herdProfile(room).topic : undefined}
                memberCount={membership === 'join' ? (room?.getJoinedMemberCount() ?? null) : null}
                membersHref={
                  membership === 'join' ? `/g/${encodeURIComponent(roomId)}/members` : null
                }
                open={aboutOpen}
                onOpenChange={setAboutOpen}
                action={
                  membership === 'invite' ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        disabled={!ready || busy}
                        onClick={() => void acceptInvite()}
                        className="min-h-11 rounded-full border px-4 disabled:opacity-50"
                      >
                        Join herd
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
                        className="min-h-11 underline"
                      >
                        Decline
                      </button>
                      {!ready ? rulesPrompt('Accept the herd rules to join.') : null}
                    </div>
                  ) : membership === 'join' ? (
                    ready ? (
                      <CreatePostDialog
                        key={roomId}
                        context={`${room?.name ?? 'Herd'} · Herd members`}
                      >
                        {(close) => (
                          <PostComposer
                            heard={heard}
                            audiences={[{ roomId, label: 'Herd members' }]}
                            onPosted={close}
                          />
                        )}
                      </CreatePostDialog>
                    ) : (
                      rulesPrompt('Accept the current rules before posting.')
                    )
                  ) : null
                }
                about={
                  <>
                    <p className="mt-1 text-sm text-gray-500">A feed for everyone in this herd.</p>
                    {room ? (
                      <HerdProfileSummary
                        profile={herdProfile(room)}
                        encrypted={room.hasEncryptionStateEvent()}
                      />
                    ) : null}
                    <GroupRulesPanel
                      key={roomId}
                      heard={heard}
                      roomId={roomId}
                      onReady={setReady}
                    />
                  </>
                }
              />
            }
          />
        </div>
      )}
    </main>
  )
}
