import { HeardClient, shareHistoryOnJoin, watchRooms, type HeardSession } from '@heard/core'
import { loadSession } from './session'

export const HOMESERVER_URL = process.env['NEXT_PUBLIC_HOMESERVER_URL'] ?? 'http://localhost:6167'

type HeardWindow = Window & {
  __heard?: HeardClient
  __heardStarting?: Promise<HeardClient | null> | null
}

/**
 * One HeardClient per tab, kept on window so a dev-server module reload never
 * starts a second client against the same IndexedDB (the SDK forbids that).
 */
export function getHeardClient(): HeardClient {
  const w = window as HeardWindow
  if (!w.__heard) {
    w.__heard = new HeardClient({
      homeserverUrl: HOMESERVER_URL,
      deviceDisplayName: 'heard web',
      logLevel: 'error',
    })
  }
  return w.__heard
}

/**
 * Resume the stored session if there is one and the client is not running yet.
 * Resolves null when there is no session; callers send the person to /login.
 */
export function ensureStarted(): Promise<HeardClient | null> {
  const w = window as HeardWindow
  if (!w.__heardStarting) {
    w.__heardStarting = (async () => {
      const heard = getHeardClient()
      if (heard.isStarted) return heard
      const stored = loadSession()
      if (!stored) return null
      const session: HeardSession = stored
      await heard.resume(session)
      watchProfileInvites(heard)
      return heard
    })().catch((error) => {
      w.__heardStarting = null
      throw error
    })
  }
  return w.__heardStarting
}

/**
 * When someone we asked to connect with accepts, their invite arrives here.
 * Profile invites we asked for are joined automatically; anything else waits.
 */
function watchProfileInvites(heard: HeardClient): void {
  const run = (): void => {
    heard.acceptPendingProfileInvites().catch(() => undefined)
  }
  run()
  watchRooms(heard.matrix, run)
  shareHistoryOnJoin(heard.matrix)
}

/** Decide where a freshly signed-in device goes next. */
export async function nextStepAfterLogin(heard: HeardClient): Promise<'/home' | '/device/approve'> {
  const status = await heard.recoveryStatus()
  // A new device asks an existing one first; the recovery key is offered on that page.
  if (status.secretStorageOnServer && !status.crossSigningReady) return '/device/approve'
  return '/home'
}
