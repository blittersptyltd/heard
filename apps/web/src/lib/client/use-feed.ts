'use client'

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  feed,
  feedSyncState,
  watchFeedSync,
  roomPosts,
  watchFeed,
  watchRoom,
  watchRooms,
  timelineWithPending,
  type HeardClient,
  type HeardPost,
} from '@heard/core'

export function useFeedSync(heard: HeardClient | null) {
  const subscribe = useCallback(
    (notify: () => void) => (heard ? watchFeedSync(heard.matrix, notify) : () => {}),
    [heard],
  )
  return useSyncExternalStore(
    subscribe,
    () => (heard ? feedSyncState(heard.matrix) : null),
    () => null,
  )
}

/** Profile feed, live (herd posts live in /herds). PostList loads history as its sentinel enters view. */
export function useFeed(heard: HeardClient | null): {
  posts: HeardPost[]
} {
  const [posts, setPosts] = useState<HeardPost[]>([])
  useEffect(() => {
    if (!heard) return
    const refresh = (): void => setPosts(feed(heard.matrix))
    refresh()
    const stop = watchFeed(heard.matrix, refresh)
    return () => {
      stop()
    }
  }, [heard])
  return { posts }
}

/** Posts of one profile room, live. */
export function useRoomPosts(heard: HeardClient | null, roomId: string | null): HeardPost[] {
  return useRoomPostState(heard, roomId).posts
}

/** Keep unreadable history distinct from a genuinely empty profile. */
export function useRoomPostState(heard: HeardClient | null, roomId: string | null) {
  const [snapshot, setSnapshot] = useState<{
    heard: HeardClient
    roomId: string
    posts: HeardPost[]
    unreadable: boolean
  } | null>(null)
  useEffect(() => {
    if (!heard || !roomId) return
    const refresh = (): void => {
      const room = heard.matrix.getRoom(roomId)
      setSnapshot({
        heard,
        roomId,
        posts: room?.getMyMembership() === 'join' ? roomPosts(room) : [],
        unreadable:
          room?.getMyMembership() === 'join' &&
          timelineWithPending(room).some(
            (event) =>
              !event.isRedacted() &&
              event.isEncrypted() &&
              (event.isDecryptionFailure() ||
                event.isBeingDecrypted() ||
                event.getType() === 'm.room.encrypted'),
          ),
      })
    }
    refresh()
    const stop = watchRoom(heard.matrix, roomId, refresh)
    // State can arrive after the room id, and membership can be revoked while open.
    const stopRooms = watchRooms(heard.matrix, refresh)
    return () => {
      stop()
      stopRooms()
    }
  }, [heard, roomId])
  // Never expose the previous person's posts while a new scope is loading.
  return snapshot && snapshot.heard === heard && snapshot.roomId === roomId
    ? snapshot
    : { posts: [], unreadable: false }
}
