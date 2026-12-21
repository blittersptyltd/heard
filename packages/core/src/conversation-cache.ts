import type { MatrixClient, Room } from 'matrix-js-sdk'
import type { HeardMessage } from './client.js'

export type ConversationSummary = {
  readonly last: Readonly<Pick<HeardMessage, 'body' | 'ts' | 'sender'>> | undefined
  readonly unreadCount: number
}

export type ConversationCacheEntry = {
  me: string
  length: number
  expiresAt?: number
  receiptId?: string
  receiptTs?: number
  local?: { id: string; ts: number }
  summary: ConversationSummary
}

// Only observed rooms have a slot. Never persist decrypted previews or retain a
// second transcript. Discard the entire cache when the last subscriber leaves.
export const conversationCaches = new WeakMap<
  MatrixClient,
  WeakMap<Room, { entry?: ConversationCacheEntry }>
>()
