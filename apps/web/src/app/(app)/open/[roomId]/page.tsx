'use client'

import { useParams, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { heardGroupState, isGroupChat } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'

/** A notification tap lands here; we route to the right screen for the room kind. */
export default function OpenRoomPage() {
  const params = useParams<{ roomId: string }>()
  const router = useRouter()
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  useEffect(() => {
    if (!heard) return
    const roomId = decodeURIComponent(params.roomId)
    const room = heard.matrix.getRoom(roomId)
    if (!room) return
    const kind = heardGroupState(room)?.kind
    router.replace(
      kind === 'dm' || isGroupChat(room)
        ? `/messages/${encodeURIComponent(roomId)}`
        : kind === 'shared'
          ? `/g/${encodeURIComponent(roomId)}`
          : '/home',
    )
  }, [heard, params.roomId, router, version])
  return <main className="p-6 lg:p-8 text-sm text-gray-500">Opening…</main>
}
