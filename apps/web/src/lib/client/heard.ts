import { HeardClient, watchRooms, type HeardSession } from '@heard/core'
import { loadSession } from './session'

export const HOMESERVER_URL = process.env['NEXT_PUBLIC_HOMESERVER_URL'] ?? 'http://localhost:6167'

let client: HeardClient | null = null
let starting: Promise<HeardClient | null> | null = null

/** One HeardClient per tab. Crypto state is in IndexedDB, so never create a second one. */
export function getHeardClient(): HeardClient {
  if (!client) {
    client = new HeardClient({
      homeserverUrl: HOMESERVER_URL,
      deviceDisplayName: 'heard web',
      logLevel: 'error',
    })
    if (process.env.NODE_ENV !== 'production') {
      ;(window as unknown as { __heard?: HeardClient }).__heard = client
    }
  }
  return client
}

/**
 * Resume the stored session if there is one and the client is not running yet.
 * Resolves null when there is no session; callers send the person to /login.
 */
export function ensureStarted(): Promise<HeardClient | null> {
  if (!starting) {
    starting = (async () => {
      const heard = getHeardClient()
      if (heard.isStarted) return heard
      const stored = loadSession()
      if (!stored) return null
      const session: HeardSession = stored
      await heard.resume(session)
      watchProfileInvites(heard)
      return heard
    })().catch((error) => {
      starting = null
      throw error
    })
  }
  return starting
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
}

/** Decide where a freshly signed-in device goes next. */
export async function nextStepAfterLogin(
  heard: HeardClient,
): Promise<'/home' | '/recovery/restore'> {
  const status = await heard.recoveryStatus()
  if (status.secretStorageOnServer && !status.crossSigningReady) return '/recovery/restore'
  return '/home'
}
