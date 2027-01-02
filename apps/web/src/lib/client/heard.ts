import {
  clearHistoryCache,
  HeardClient,
  joinManagementChannels,
  isPersonaUserId,
  recordDeletedGroups,
  shareHistoryOnJoin,
  watchRooms,
  type HeardSession,
} from '@heard/core'
import { installFeedbackRouting } from './feedback-routing'
import { recordAiFollow } from './ai-directory'
import {
  isVerificationDeferred,
  requestPersistentStorage,
  routeAfterLogin,
} from './device-installation'
import { clearSession, loadSession } from './session'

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
      // Keep the crypto store (IndexedDB) from being evicted between visits.
      requestPersistentStorage()
      if (heard.isStarted) {
        installFeedbackRouting(heard.matrix)
        return heard
      }
      const stored = loadSession()
      if (!stored) return null
      const session: HeardSession = stored
      try {
        await heard.resume(session)
      } catch (error) {
        if ((error as { errcode?: string } | null)?.errcode !== 'M_UNKNOWN_TOKEN') throw error
        if (loadSession()?.accessToken === stored.accessToken) clearSession()
        return null
      }
      installFeedbackRouting(heard.matrix)
      watchProfileInvites(heard)
      return heard
    })().catch((error) => {
      w.__heardStarting = null
      throw error
    })
  }
  return w.__heardStarting
}

/** Complete local sign-out even when Matrix sync or the homeserver is unavailable. */
export async function signOutOfBrowser(heard: HeardClient | null): Promise<void> {
  const stored = loadSession()
  clearSession()
  const deadline = AbortSignal.timeout(5000)
  const timeout = new Promise<void>((resolve) =>
    deadline.addEventListener('abort', () => resolve(), { once: true }),
  )
  if (heard) {
    await Promise.race([heard.logout().catch(() => undefined), timeout])
    return
  }
  const revoke =
    stored?.accessToken && stored.homeserverUrl === HOMESERVER_URL
      ? fetch(new URL('/_matrix/client/v3/logout', HOMESERVER_URL), {
          method: 'POST',
          headers: { Authorization: `Bearer ${stored.accessToken}` },
          redirect: 'error',
          signal: deadline,
        }).catch(() => undefined)
      : undefined
  await Promise.race([Promise.all([revoke, clearHistoryCache().catch(() => undefined)]), timeout])
}

/**
 * When someone we asked to connect with accepts, their invite arrives here.
 * Profile invites we asked for are joined automatically; anything else waits.
 */
function watchProfileInvites(heard: HeardClient): void {
  const run = (): void => {
    if (!heard.isStarted) return
    void Promise.all([
      joinManagementChannels(heard.matrix, heard.userId),
      heard.acceptPendingProfileInvites(),
      heard.acceptConnectedDmInvites(),
      heard.acceptConnectedGroupChatInvites(),
      // Remember herds deleted while we were in them, for Activity.
      recordDeletedGroups(heard.matrix),
    ])
      .catch(() => undefined)
      // Connected means following their public posts too; this also backfills older connections.
      .then(() => followConnections(heard))
  }
  run()
  watchRooms(heard.matrix, run)
  // Retry a partial handshake even if the final invite arrived during a sync run.
  window.setInterval(run, 15000)
  shareHistoryOnJoin(heard.matrix)
}

/** Follows connections' public posts and records AI follows. Exported for tests. */
export async function followConnections(
  heard: Pick<HeardClient, 'autoFollowConnections'> & Parameters<typeof recordAiFollow>[0],
): Promise<void> {
  const followed = await heard.autoFollowConnections()
  // Same popularity record as the Follow public posts button; best-effort.
  for (const userId of followed)
    if (isPersonaUserId(userId)) await recordAiFollow(heard, userId, true).catch(() => undefined)
}

/**
 * Decide where a freshly signed-in device goes next.
 * A new device asks an existing one first. The same browser, after approval,
 * recovery, or an explicit skip, does not.
 */
export async function nextStepAfterLogin(heard: HeardClient): Promise<'/home' | '/device/approve'> {
  // The server drops the device on logout. The keys are still in this browser's
  // store when the device id was reused; sign again before deciding.
  await heard.ensureOwnDeviceSigned().catch(() => undefined)
  const status = await heard.recoveryStatus()
  const deferred = isVerificationDeferred(window.localStorage, heard.userId, heard.deviceId)
  return routeAfterLogin(status, deferred)
}
