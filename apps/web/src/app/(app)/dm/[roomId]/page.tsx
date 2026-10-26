'use client'

import { AiDmNotice } from '@/components/ai-dm-notice'
import { SettingsShell } from '@/components/settings-shell'
import { useParams, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { heardGroupState, isPersonaUserId } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { RoomChat } from '@/components/room-chat'
import { DmParticipantHeading } from '@/components/dm-participant-heading'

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
  const member = partner ? room?.getMember(partner) : null
  const title = partner ? (member?.name ?? partner) : 'Conversation'

  return (
    <div className="dm-workspace">
      <SettingsShell
        heard={heard}
        title={
          partner ? (
            <span data-testid="dm-title" className="block min-w-0">
              <DmParticipantHeading
                heard={heard}
                userId={partner}
                name={title}
                avatarUrl={member?.getMxcAvatarUrl() ?? null}
              />
            </span>
          ) : (
            <span data-testid="dm-title">{title}</span>
          )
        }
        intro="Private conversation"
      >
        {error ? (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        ) : null}
        {!heard && !error ? <p role="status">Connecting…</p> : null}
        {heard && partner && isPersonaUserId(partner) && (
          <AiDmNotice key={partner} heard={heard} userId={partner} />
        )}
        {heard && room && !shared ? (
          <RoomChat
            key={roomId}
            heard={heard}
            roomId={roomId}
            partnerId={partner ?? undefined}
            partnerName={title}
          />
        ) : null}
      </SettingsShell>
    </div>
  )
}
