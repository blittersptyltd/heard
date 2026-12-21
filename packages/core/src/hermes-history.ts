import type { MatrixEvent, Room } from 'matrix-js-sdk'
import type { HeardMessage } from './client.js'
import { sendStateOf } from './room-status.js'

// Keep in sync with the standalone agent SDK's HermesDesktopSync.
export const HERMES_HISTORY_MS = 7 * 24 * 60 * 60 * 1000

/** Only Hermes Direct Chat has a canonical transcript outside Heard. */
export function hermesHistoryCutoff(room: Room, now = Date.now()): number {
  const meta = room.currentState?.getStateEvents?.('au.heard.management', '')?.getContent()
  if (meta?.version !== 1 || !meta.owner || !room.hasEncryptionStateEvent?.()) return 0
  // Original Hermes rooms identify the local profile without a harness field.
  const hermes =
    meta.harness === 'Hermes' ||
    (meta.harness == null && typeof meta.profile === 'string' && meta.profile.length > 0)
  return hermes ? Math.max(0, now - HERMES_HISTORY_MS) : 0
}

export function inChatWindow(event: MatrixEvent, since: number) {
  return (
    !since || event.getTs() >= since || !!sendStateOf(event) || !!event.getId()?.startsWith('~')
  )
}

/** Both previews and open chats must expire even without another Matrix event. */
export function nextHermesExpiry(
  room: Room,
  messages: readonly HeardMessage[],
): number | undefined {
  if (!hermesHistoryCutoff(room)) return
  let oldest = Infinity
  for (const message of messages) {
    if (message.ts < oldest && !message.sendState && !message.eventId.startsWith('~'))
      oldest = message.ts
  }
  return Number.isFinite(oldest) ? oldest + HERMES_HISTORY_MS : undefined
}
