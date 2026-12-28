import { clearChatDrafts } from './chat-drafts'
import { clearProfileImageCaches } from './media-cache'

/**
 * Browser session record. T5 keeps it minimal; T6 owns persistence and restore.
 * Never stores the password. The access token is per device and revocable.
 */
export interface StoredSession {
  userId: string
  deviceId: string
  accessToken: string
  homeserverUrl: string
}

const KEY = 'heard.session'
const listeners = new Set<() => void>()
let cached: { raw: string | null; value: StoredSession | null } = { raw: null, value: null }

function notify(): void {
  for (const listener of listeners) listener()
}

/** Stable snapshot for useSyncExternalStore: same object while the stored string is unchanged. */
export function loadSession(): StoredSession | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw !== cached.raw) cached = { raw, value: raw ? (JSON.parse(raw) as StoredSession) : null }
    return cached.value
  } catch {
    return null
  }
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export function saveSession(session: StoredSession): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(session))
    notify()
  } catch {
    // Private mode or blocked storage: the user stays signed in for this tab only.
  }
}

/**
 * Drops the access token. The Matrix device id lives in device-installation and
 * stays, so the next password login on this browser is the same device.
 */
export function clearSession(): void {
  clearChatDrafts()
  void clearProfileImageCaches()
  try {
    window.localStorage.removeItem(KEY)
    notify()
  } catch {
    // ignore
  }
}
