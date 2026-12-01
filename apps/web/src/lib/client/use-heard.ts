'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  connectionProgress,
  watchConnectionSync,
  isGroupChat,
  looksLikeProfileRoomOf,
  watchRooms,
  watchConversationPreviews,
  type HeardClient,
} from '@heard/core'
import { ensureStarted } from './heard'
import { profileExtension } from '@/plugins/installed-profile'
import { watchNotificationRooms } from './push'

// Multiple mounted pages/header consumers share one bounded inbox warm-up.
const previewWatchers = new WeakMap<HeardClient, { users: number; stop: () => void }>()

/** Resumes the session and hands back the client, or sends the person to /login. */
export function useHeard(): { heard: HeardClient | null; error: string | null } {
  const router = useRouter()
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    ensureStarted()
      .then((client) => {
        if (cancelled) return
        if (!client) router.replace('/login')
        else {
          watchNotificationRooms(client)
          setHeard(client)
        }
      })
      .catch(() => {
        if (!cancelled) setError('Could not connect. Try again shortly.')
      })
    return () => {
      cancelled = true
    }
  }, [router])
  useEffect(() => (heard ? profileExtension?.watch(heard) : undefined), [heard])
  useEffect(() => {
    if (!heard) return
    const watcher = previewWatchers.get(heard) ?? {
      users: 0,
      stop: watchConversationPreviews(heard.matrix),
    }
    watcher.users++
    previewWatchers.set(heard, watcher)
    return () => {
      if (--watcher.users === 0) {
        watcher.stop()
        previewWatchers.delete(heard)
      }
    }
  }, [heard])
  return { heard, error }
}

/** Re-renders when the client's room list or memberships change. */
export function useRoomsVersion(heard: HeardClient | null): number {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!heard) return
    let frame: number | undefined
    const stop = watchRooms(heard.matrix, () => {
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        setVersion((v) => v + 1)
      })
    })
    return () => {
      stop()
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [heard])
  return version
}

/**
 * Profile invites are handled by connections; only surface visible conversation invites.
 * direct: DM invites. Otherwise Groups-area invites; Messages group chats are groupChatInvites.
 */
export function conversationInvites(heard: HeardClient | null, direct: boolean) {
  return (
    heard?.matrix.getRooms().filter((room) => {
      if (room.getMyMembership() !== 'invite' || isGroupChat(room)) return false
      const inviter =
        room.getDMInviter() ?? room.getMember(heard.userId)?.events.member?.getSender() ?? ''
      return (
        !heard.matrix.isUserIgnored(inviter) &&
        !looksLikeProfileRoomOf(room, inviter) &&
        Boolean(room.getDMInviter()) === direct
      )
    }) ?? []
  )
}

/** Messages group chat invitations not yet joined (people you are not connected to, or pending). */
export function groupChatInvites(heard: HeardClient | null) {
  return (
    heard?.matrix.getRooms().filter((room) => {
      if (room.getMyMembership() !== 'invite' || !isGroupChat(room)) return false
      const inviter = room.getMember(heard.userId)?.events.member?.getSender() ?? ''
      return !!inviter && !heard.matrix.isUserIgnored(inviter)
    }) ?? []
  )
}

/** Connection retries can fail without producing a Matrix room event. */
export function useConnectionProgress(heard: HeardClient | null) {
  useRoomsVersion(heard)
  const [, update] = useState(0)
  useEffect(
    () =>
      heard ? watchConnectionSync(heard.matrix, () => update((value) => value + 1)) : undefined,
    [heard],
  )
  return heard ? connectionProgress(heard.matrix) : []
}
