import type { MatrixClient } from 'matrix-js-sdk'

/**
 * Shares the room's past message keys with a person we just invited, so they can
 * read what was said before they arrived (MSC4268 room key bundles). Their client
 * imports the bundle when it joins from the invite. Best effort: this device must
 * be cross-signed for the other side to trust the bundle, and the API may be
 * missing on older SDKs.
 */
export async function shareHistoryWith(
  client: MatrixClient,
  roomId: string,
  userId: string,
): Promise<boolean> {
  const crypto = client.getCrypto() as
    { shareRoomHistoryWithUser?: (roomId: string, userId: string) => Promise<void> } | undefined
  if (!crypto?.shareRoomHistoryWithUser) return false
  try {
    await crypto.shareRoomHistoryWithUser(roomId, userId)
    return true
  } catch {
    return false
  }
}
