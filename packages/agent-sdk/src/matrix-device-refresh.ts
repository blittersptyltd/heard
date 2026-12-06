import type { MatrixClient } from 'matrix-bot-sdk'

const REFRESH_INTERVAL = 5 * 60_000
const MAX_ROOMS = 256
const MAX_DEVICES_PER_ROOM = 128

/** Recover missed Matrix device-list changes on active encrypted rooms. The native
 * engine still verifies the device directory and decides who receives room keys. */
export function installMatrixDeviceRefresh(client: MatrixClient) {
  const crypto = client.crypto
  const encrypt = crypto.encryptRoomEvent.bind(crypto)
  const decrypt = crypto.decryptRoomEvent.bind(crypto)
  const update = crypto.updateSyncData.bind(crypto)
  let unusedFallbacks: Parameters<typeof update>[2] = []
  crypto.updateSyncData = (events, counts, unused, changed, left) => {
    unusedFallbacks = unused
    return update(events, counts, unused, changed, left)
  }

  type Room = { checked: number; devices: Set<string>; pending?: Promise<void> }
  const rooms = new Map<string, Room>()
  function roomState(roomId: string): Room {
    let room = rooms.get(roomId)
    if (!room) {
      if (rooms.size >= MAX_ROOMS) rooms.delete(rooms.keys().next().value!)
      room = { checked: 0, devices: new Set() }
      rooms.set(roomId, room)
    }
    return room
  }

  crypto.decryptRoomEvent = async (event, roomId) => {
    const result = await decrypt(event, roomId)
    const key = event.content.sender_key || event.content.device_id
    if (key) {
      const room = roomState(roomId)
      const device = JSON.stringify([result.sender, key])
      if (!room.devices.has(device)) {
        if (room.devices.size >= MAX_DEVICES_PER_ROOM)
          room.devices.delete(room.devices.values().next().value!)
        room.devices.add(device)
        room.checked = 0
      }
    }
    return result
  }

  crypto.encryptRoomEvent = async (roomId, type, content) => {
    const room = roomState(roomId)
    if (room.pending) await room.pending
    if (Date.now() - room.checked >= REFRESH_INTERVAL) {
      // Set the timestamp before starting so an inbound device observed during
      // the query can invalidate it again. Failed checks are retried on send.
      room.checked = Date.now()
      room.pending = (async () => {
        const members = await client.getJoinedRoomMembers(roomId)
        if (members.length) await update([], {}, unusedFallbacks, members, [])
      })()
        .catch((error: unknown) => {
          room.checked = 0
          throw error
        })
        .finally(() => {
          delete room.pending
        })
      await room.pending
    }
    return encrypt(roomId, type, content)
  }
}
