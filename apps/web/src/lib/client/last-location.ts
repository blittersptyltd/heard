import type { StoredSession } from './session'

type Account = Pick<StoredSession, 'homeserverUrl' | 'userId'>

function key(account: Account): string {
  return `heard.last-location:${JSON.stringify([account.homeserverUrl, account.userId])}`
}

/** Only ordinary screens: never replay pairing, invitations, recovery or callback URLs. */
export function resumablePath(path: string): boolean {
  if (/[?#\\\s]/.test(path)) return false
  return (
    /^\/(home|messages|herds|connections|notifications|agents|security|settings|discover\/ai)$/.test(
      path,
    ) ||
    /^\/settings\/(profile|agents|devices|data)$/.test(path) ||
    /^\/(messages|g|u)\/[^/]+$/.test(path)
  )
}

export function rememberLocation(account: Account, path: string): void {
  if (!resumablePath(path)) return
  try {
    localStorage.setItem(key(account), path)
  } catch {
    // Browsing still works when storage is blocked or full.
  }
}

export function lastLocation(account: Account): string {
  try {
    const path = localStorage.getItem(key(account))
    if (path && resumablePath(path)) return path
  } catch {
    // Use the usual home screen without storage.
  }
  return '/home'
}

/** Older installed apps still launch /home. Don't hijack reloads, links or browser history. */
export function isLegacyAppLaunch({
  path,
  search,
  hash,
  standalone,
  navigationType,
  referrer,
}: {
  path: string
  search: string
  hash: string
  standalone: boolean
  navigationType?: string
  referrer: string
}): boolean {
  return (
    path === '/home' && !search && !hash && standalone && navigationType === 'navigate' && !referrer
  )
}
