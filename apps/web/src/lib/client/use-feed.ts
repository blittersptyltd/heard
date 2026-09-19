'use client'

import { useEffect, useState } from 'react'
import {
  feed,
  feedRooms,
  loadOlder,
  loadOlderFeed,
  roomPosts,
  watchFeed,
  watchRoom,
  type HeardClient,
  type HeardPost,
} from '@heard/core'

/** Merged feed across every profile room, live. History is loaded for each room as it appears. */
export function useFeed(heard: HeardClient | null): {
  posts: HeardPost[]
  loadOlder: () => Promise<boolean>
} {
  const [posts, setPosts] = useState<HeardPost[]>([])
  useEffect(() => {
    if (!heard) return
    const loaded = new Set<string>()
    let alive = true
    const refresh = (): void => {
      if (!alive) return
      setPosts(feed(heard.matrix))
      // A room we have not history-loaded yet (it arrived after start): load it, then refresh again.
      for (const room of feedRooms(heard.matrix)) {
        if (loaded.has(room.roomId)) continue
        loaded.add(room.roomId)
        loadOlder(heard.matrix, room, 20)
          .then(() => alive && setPosts(feed(heard.matrix)))
          .catch(() => undefined)
      }
    }
    refresh()
    const stop = watchFeed(heard.matrix, refresh)
    return () => {
      alive = false
      stop()
    }
  }, [heard])
  return {
    posts,
    loadOlder: async () => {
      if (!heard) return false
      const more = await loadOlderFeed(heard.matrix, 20)
      setPosts(feed(heard.matrix))
      return more
    },
  }
}

/** Posts of one profile room, live. */
export function useRoomPosts(heard: HeardClient | null, roomId: string | null): HeardPost[] {
  const [posts, setPosts] = useState<HeardPost[]>([])
  useEffect(() => {
    if (!heard || !roomId) return
    const room = heard.matrix.getRoom(roomId)
    if (!room) return
    const refresh = (): void => setPosts(roomPosts(room))
    refresh()
    const stop = watchRoom(heard.matrix, roomId, refresh)
    loadOlder(heard.matrix, room, 30)
      .then(refresh)
      .catch(() => undefined)
    return stop
  }, [heard, roomId])
  return posts
}
