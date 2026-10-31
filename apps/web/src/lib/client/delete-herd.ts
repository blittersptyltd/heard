import { z } from 'zod'
import {
  canDeleteGroup,
  deleteGroup,
  deleteNameMatches,
  type DeleteGroupResult,
  type HeardClient,
} from '@heard/core'

/**
 * Delete herd from the app: check locally, unlist it on the server (which checks the caller is
 * the creator or at power level 100), then archive it in Matrix and remove everyone. Unlisting
 * first means a failure part way never leaves a deleted herd in Find herds or the feed.
 */
export async function deleteHerd(
  heard: HeardClient,
  roomId: string,
  confirmName: string,
): Promise<DeleteGroupResult> {
  const room = heard.matrix.getRoom(roomId)
  if (!room || !canDeleteGroup(room, heard.userId))
    throw new Error('Only the herd creator can delete this herd.')
  if (!deleteNameMatches(room.name, confirmName))
    throw new Error('Type the herd name exactly to delete it.')
  const response = await fetch('/api/group-directory/archive', {
    method: 'POST',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ roomId }),
  })
  if (!response.ok) {
    const body = z
      .object({ error: z.string().max(300) })
      .safeParse(await response.json().catch(() => null))
    throw new Error(body.success ? body.data.error : 'Could not delete the herd. Try again.')
  }
  return deleteGroup(heard.matrix, roomId, confirmName)
}
