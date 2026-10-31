import type { MatrixClient } from 'matrix-bot-sdk'

/**
 * Deleted herds (internally shared groups). Delete herd in the app, or delete_group here, marks
 * the herd archived in its au.heard.group state, closes joining, revokes its links and removes
 * everyone with this reason. Same values as @heard/core's group-delete.
 */
export const HERD_DELETED_REASON = 'Herd deleted'

/** Whether an au.heard.group state content marks the herd deleted (archived). */
export function isArchivedGroupContent(content: unknown): boolean {
  return (
    typeof content === 'object' &&
    content !== null &&
    (content as { archived?: unknown }).archived === true
  )
}

/** Reads the herd state; false when there is none or it cannot be read. */
export async function isArchivedHerd(client: MatrixClient, roomId: string): Promise<boolean> {
  const content: unknown = await client
    .getRoomStateEvent(roomId, 'au.heard.group', '')
    .catch(() => undefined)
  return isArchivedGroupContent(content)
}

/**
 * Leaves a joined room whose herd was deleted, so an agent the creator could not remove (an
 * equal power level, or a failed kick) stops reading and posting there. Never throws.
 */
export async function leaveIfArchived(client: MatrixClient, roomId: string): Promise<boolean> {
  if (!(await isArchivedHerd(client, roomId))) return false
  await client.leaveRoom(roomId, HERD_DELETED_REASON).catch(() => undefined)
  return true
}
