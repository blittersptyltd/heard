'use client'

import { heardGroupState, looksLikeProfileRoomOf, type HeardClient } from '@heard/core'

/** The connected person's private profile room, when this viewer can read it. */
export function privateProfileRoomId(heard: HeardClient, userId: string): string | null {
  return (
    heard.matrix
      .getRooms()
      .find(
        (room) =>
          room.getMyMembership() === 'join' &&
          heardGroupState(room)?.audience !== 'everyone' &&
          looksLikeProfileRoomOf(room, userId),
      )?.roomId ?? null
  )
}
