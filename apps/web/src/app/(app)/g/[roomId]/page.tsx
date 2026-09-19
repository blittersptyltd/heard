'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { RoomChat } from '@/components/room-chat'

export default function GroupPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const { heard, error } = useHeard()
  const version = useRoomsVersion(heard)
  void version
  const room = heard?.matrix.getRoom(roomId) ?? null

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col p-6 lg:p-8">
      <header className="flex items-center gap-3 border-b border-gray-200 pb-4 dark:border-gray-800">
        <Link href="/home" className="-ml-2 text-sm text-gray-500">
          ← Home
        </Link>
        <h1 data-testid="group-title" className="min-w-0 flex-1 truncate text-lg font-semibold">
          {room?.name ?? 'Group'}
        </h1>
        <Link
          href={`/g/${encodeURIComponent(roomId)}/members`}
          data-testid="members-link"
          className="text-sm underline"
        >
          {room ? `${room.getJoinedMemberCount()} members` : 'Members'}
        </Link>
      </header>
      {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
      {heard && room ? <RoomChat heard={heard} roomId={roomId} /> : null}
    </main>
  )
}
