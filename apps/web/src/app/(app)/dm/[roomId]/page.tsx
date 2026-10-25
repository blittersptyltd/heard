'use client'

import Link from 'next/link'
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
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col p-6 lg:p-8">
      <header className="flex items-center gap-3 border-b border-gray-200 pb-4 dark:border-gray-800">
        <Link href="/home" className="-ml-2 text-sm text-gray-500">
          ← Home
        </Link>
        <h1 data-testid="dm-title" className="truncate text-lg font-semibold">
          {title}
        </h1>
      </header>
      {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
      {heard && room && !shared ? <RoomChat heard={heard} roomId={roomId} /> : null}
    </main>
  )
}
