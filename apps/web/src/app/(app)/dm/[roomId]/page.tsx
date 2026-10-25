'use client'

import { SettingsShell } from '@/components/settings-shell'
import { useParams, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { heardGroupState } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { RoomChat } from '@/components/room-chat'

export default function DmPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const { heard, error } = useHeard()
  const router = useRouter()
  useRoomsVersion(heard)
  const room = heard?.matrix.getRoom(roomId) ?? null
  const shared = room ? heardGroupState(room)?.kind === 'shared' : false
  useEffect(() => {
    if (shared) router.replace(`/g/${encodeURIComponent(roomId)}`)
  }, [shared, roomId, router])
  const partner = room && heard ? heard.dmPartner(room) : null
  const title = partner ? (room?.getMember(partner)?.name ?? partner) : 'Conversation'

  return (
    <div className="dm-workspace">
      <SettingsShell
        heard={heard}
        title={<span data-testid="dm-title">{title}</span>}
        intro="Private conversation"
      >
        {error ? (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        ) : null}
        {!heard && !error ? <p role="status">Connecting…</p> : null}
        {heard && room && !shared ? <RoomChat key={roomId} heard={heard} roomId={roomId} /> : null}
      </SettingsShell>
    </div>
  )
}
