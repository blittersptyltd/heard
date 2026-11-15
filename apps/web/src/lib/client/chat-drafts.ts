import type { prepareManagementMessage } from '@heard/core'

export type ConversationPosition = {
  top: number
  following: boolean
  anchor?: string
  offset?: number
}
type Draft = {
  text: string
  staged: File[]
  sending: boolean
  error: string | null
  prepared: Prepared | null
}
type Prepared = {
  content: Awaited<ReturnType<typeof prepareManagementMessage>>
  transactionId: string
}

/** Tab-local state only: no plaintext drafts or files are written to browser storage. */
export class ChatDraft {
  private value: Draft = { text: '', staged: [], sending: false, error: null, prepared: null }
  private listeners = new Set<() => void>()
  readonly sendLock = { current: false }
  readonly scroll: { current: ConversationPosition | null } = { current: null }
  getSnapshot = () => this.value
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private set<K extends keyof Draft>(key: K, next: Draft[K] | ((old: Draft[K]) => Draft[K])) {
    const value = typeof next === 'function' ? next(this.value[key]) : next
    this.value = { ...this.value, [key]: value }
    for (const listener of this.listeners) listener()
  }
  setPrepared = (next: Prepared | null) => this.set('prepared', next)
  setText = (next: string | ((old: string) => string)) => this.set('text', next)
  setStaged = (next: File[] | ((old: File[]) => File[])) => this.set('staged', next)
  setSending = (next: boolean) => this.set('sending', next)
  setError = (next: string | null) => this.set('error', next)
}

let sessions = new WeakMap<object, Map<string, ChatDraft>>()

/** Isolate rooms and identities, including when a client object is reused after login. */
export function chatDraft(
  client: object,
  userId: string,
  deviceId: string,
  roomId: string,
): ChatDraft {
  let rooms = sessions.get(client)
  if (!rooms) sessions.set(client, (rooms = new Map()))
  const key = JSON.stringify([userId, deviceId, roomId])
  let draft = rooms.get(key)
  if (!draft) rooms.set(key, (draft = new ChatDraft()))
  return draft
}

export function clearChatDrafts(): void {
  sessions = new WeakMap()
}
