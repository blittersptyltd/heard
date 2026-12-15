import { ClientEvent, RoomEvent, type MatrixClient, type Room } from 'matrix-js-sdk'
import { dms } from './dm.js'
import { groupChats } from './group-chats.js'
import { restoreHistoryCache } from './history-cache.js'
import { loadOlderMessages } from './timeline.js'

/** Warm a small message window independently of which conversation is selected.
 * Only joined conversations, two at a time, with bounded pagination. No read receipts.
 */
export function watchConversationPreviews(client: MatrixClient): () => void {
  const attempted = new WeakSet<Room>()
  const queued = new Set<Room>()
  let active = 0
  let stopped = false
  const pump = () => {
    if (stopped) return
    while (active < 2 && queued.size) {
      const room = queued.values().next().value!
      queued.delete(room)
      if (room.getMyMembership() !== 'join') continue
      active++
      void (async () => {
        await restoreHistoryCache(client, room)
        if (stopped || room.getMyMembership() !== 'join') return
        await loadOlderMessages(client, room, {
          initial: true,
          preview: true,
          maxPages: 4,
          cancelled: () => stopped || room.getMyMembership() !== 'join',
        })
      })()
        .catch(() => {
          // Retry on the next sync, without making the list unusable offline.
          attempted.delete(room)
        })
        .finally(() => {
          active--
          pump()
        })
    }
  }
  const refresh = () => {
    if (stopped) return
    for (const room of [...dms(client), ...groupChats(client)]) {
      if (attempted.has(room)) continue
      attempted.add(room)
      queued.add(room)
    }
    pump()
  }
  refresh()
  client.on(ClientEvent.Sync, refresh)
  client.on(ClientEvent.Room, refresh)
  client.on(RoomEvent.MyMembership, refresh)
  return () => {
    stopped = true
    queued.clear()
    client.off(ClientEvent.Sync, refresh)
    client.off(ClientEvent.Room, refresh)
    client.off(RoomEvent.MyMembership, refresh)
  }
}
