'use client'

import { useEffect, useState } from 'react'
import {
  feed,
  roomPosts,
  watchFeed,
  watchRoom,
  type HeardClient,
  type HeardPost,
} from '@heard/core'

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
  const [posts, setPosts] = useState<HeardPost[]>([])
  useEffect(() => {
    if (!heard || !roomId) return
    const room = heard.matrix.getRoom(roomId)
    if (!room) return
    const refresh = (): void => setPosts(roomPosts(room))
    refresh()
    const stop = watchRoom(heard.matrix, roomId, refresh)
    return stop
  }, [heard, roomId])
  return posts
}
