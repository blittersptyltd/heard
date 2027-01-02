'use client'

import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  acceptGroupHistory,
  groupCoverImage,
  groupJoinMode,
  herdProfile,
  isGroupChat,
  deletedGroupNotices,
  isArchivedGroup,
  localpart,
  roomPosts,
  watchRoom,
  loadOlder,
  type HeardPost,
} from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { requireGroupRules } from '@/lib/client/group-rules'
import HerdLoading from './loading'
import { AppHeader } from '@/components/app-header'
import { PostList } from '@/components/post-list'
import { PostComposer } from '@/components/post-composer'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { GroupRulesPanel } from '@/components/group-rules'
import { GroupHeader } from '@/components/group-header'
import { HerdProfileSummary } from '@/components/herd-profile'
import { FollowButton, HerdCover } from '@/components/herd-cover'
import { DeletedHerdNotice } from '@/components/delete-herd'
import { directoryRequest, type DirectoryEntry } from '@/lib/client/group-directory'
import { loadPublicHerdFeed, useHerdFollows } from '@/lib/client/herd-feed'

export default function GroupPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const router = useRouter()
  const searchParams = useSearchParams()
  const composeRequested = searchParams.get('compose') === '1'
  const { heard, error } = useHeard()
  const version = useRoomsVersion(heard)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [posts, setPosts] = useState<HeardPost[]>([])
  const [ready, setReady] = useState(false)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [entry, setEntry] = useState<DirectoryEntry | null>(null)
  const [publicPosts, setPublicPosts] = useState<HeardPost[] | 'failed' | null>(null)
  const [following, setFollowing] = useState(false)
  const { followed, setFollow } = useHerdFollows(heard)
  const room = heard?.matrix.getRoom(roomId) ?? null
  const membership = room?.getMyMembership()
  const joined = membership === 'join'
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
  // The community card: name, description, picture and access from the directory, when listed.
  useEffect(() => {
    if (!heard) return
    let active = true
    directoryRequest(heard, `?roomId=${encodeURIComponent(roomId)}`)
      .then(({ entry }) => {
        if (active) setEntry(entry ?? null)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, roomId])
  // Discard a preview on joining so a later departure rechecks public access.
  if (joined && publicPosts !== null) setPublicPosts(null)
  // Before joining a public community, its posts come from the server (never for encrypted communities).
  useEffect(() => {
    if (!heard || joined || chat || publicPosts !== null) return
    let active = true
    loadPublicHerdFeed(heard, roomId)
      .then(({ items }) => {
        if (active) setPublicPosts(items.map((item) => item.post).sort((a, b) => b.ts - a.ts))
      })
      .catch(() => {
        if (active) setPublicPosts('failed')
      })
    return () => {
      active = false
    }
  }, [heard, roomId, joined, chat, publicPosts])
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
  // A deleted community: we were removed from it (or it is archived), so say so instead of the page.
  const deletion = heard
    ? deletedGroupNotices(heard.matrix).find((notice) => notice.roomId === roomId)
    : undefined
  if (heard && (deletion || (room && isArchivedGroup(room) && membership !== 'join')))
    return (
      <main className="home-shell group-shell">
        <AppHeader
          heard={heard}
          profile={profile}
          postHref={`/g/${encodeURIComponent(roomId)}?compose=1`}
        />
        <DeletedHerdNotice
          name={deletion?.name ?? room?.name ?? null}
          by={
            deletion
              ? (deletion.byName ??
                heard.matrix.getUser(deletion.by)?.displayName ??
                localpart(deletion.by))
              : null
          }
        />
      </main>
    )
  if (!heard && !error) return <HerdLoading />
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
      setFailure(e instanceof Error ? e.message : 'Could not join community.')
    } finally {
      setBusy(false)
    }
  }
  const name = room?.name || entry?.name || 'Community'
  const mode = entry?.joinMode ?? (room ? groupJoinMode(room) : 'approval')
  const encrypted = Boolean(room?.hasEncryptionStateEvent())
  const access = entry
    ? `${entry.listed ? 'Public' : 'Private'} · ${mode === 'open' ? 'Open to join' : 'Admin approval'}`
    : room
      ? `Private${encrypted ? ' · Encrypted' : ''}`
      : undefined
  const coverMxc =
    entry?.imageMxc ??
    (room?.currentState.getStateEvents('m.room.avatar', '')?.getContent().url as
      string | undefined) ??
    null
  const coverPhoto = !coverMxc && heard && joined ? groupCoverImage(heard.matrix, roomId) : null
  const isFollowing = followed.has(roomId)
  async function toggleFollow() {
    setFollowing(true)
    setFailure('')
    try {
      await setFollow(roomId, !isFollowing)
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Could not update Follow. Try again.')
    } finally {
      setFollowing(false)
    }
  }
  return (
    <main className="home-shell group-shell">
      <AppHeader
        heard={heard}
        profile={profile}
        postHref={`/g/${encodeURIComponent(roomId)}?compose=1`}
      />
      {(error || failure) && (
        <p role="alert" className="p-4 text-red-600">
          {error || failure}
        </p>
      )}
      {!joined && publicPosts === 'failed' && (
        <p role="alert" className="px-4 text-sm">
          Could not load community posts.{' '}
          <button type="button" className="min-h-11 underline" onClick={() => setPublicPosts(null)}>
            Try again
          </button>
        </p>
      )}
      {heard && (
        <div className="home-feed">
          <PostList
            heard={heard}
            posts={joined ? posts : Array.isArray(publicPosts) ? publicPosts : []}
            loading={!joined && publicPosts === null}
            incomplete={!joined && publicPosts === 'failed'}
            roomIds={joined ? [roomId] : []}
            presentation="home"
            leading={
              <GroupHeader
                name={name}
                topic={room ? herdProfile(room).topic : undefined}
                description={entry?.description}
                tags={entry?.tags}
                access={access}
                cover={
                  <HerdCover
                    key={`${heard.userId}:${roomId}:${coverMxc ?? ''}:${joined}`}
                    heard={heard}
                    mxc={coverMxc}
                    photo={coverPhoto}
                    name={name}
                  />
                }
                follow={
                  // Members follow their communities by default and can unfollow (mute from Followed)
                  // without leaving; anyone can follow a public community without joining.
                  entry?.listed || joined ? (
                    <FollowButton
                      name={name}
                      following={isFollowing}
                      busy={following}
                      onToggle={() => void toggleFollow()}
                    />
                  ) : null
                }
                memberCount={membership === 'join' ? (room?.getJoinedMemberCount() ?? null) : null}
                membersHref={
                  membership === 'join' ? `/g/${encodeURIComponent(roomId)}/members` : null
                }
                settingsHref={
                  membership === 'join' ? `/g/${encodeURIComponent(roomId)}/members` : null
                }
                open={aboutOpen || (composeRequested && !ready)}
                onOpenChange={setAboutOpen}
                action={
                  membership === 'invite' ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        disabled={!ready || busy}
                        onClick={() => void acceptInvite()}
                        className="min-h-11 rounded-full border px-4 disabled:opacity-50"
                      >
                        Join community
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
                      {!ready ? rulesPrompt('Accept the community rules to join.') : null}
                    </div>
                  ) : membership === 'join' ? (
                    ready ? (
                      <CreatePostDialog
                        hideTrigger
                        key={roomId}
                        openRequested={composeRequested}
                        onRequestClose={() => {
                          const url = new URL(window.location.href)
                          url.searchParams.delete('compose')
                          window.history.replaceState(
                            null,
                            '',
                            `${url.pathname}${url.search}${url.hash}`,
                          )
                        }}
                        context={`${room?.name ?? 'Community'} · Community members`}
                      >
                        {(close) => (
                          <PostComposer
                            heard={heard}
                            audiences={[{ roomId, label: 'Community members' }]}
                            onPosted={close}
                          />
                        )}
                      </CreatePostDialog>
                    ) : (
                      rulesPrompt('Accept the current rules before posting.')
                    )
                  ) : entry?.listed && membership !== 'ban' ? (
                    membership === 'knock' ? (
                      <span data-testid="join-requested" className="text-sm">
                        Request sent
                      </span>
                    ) : (
                      <Link
                        href={`/g/join/${encodeURIComponent(roomId)}`}
                        data-testid="join-herd"
                        className="inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium"
                      >
                        {mode === 'open' ? 'Join community' : 'Request to join'}
                      </Link>
                    )
                  ) : null
                }
                about={
                  <>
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
