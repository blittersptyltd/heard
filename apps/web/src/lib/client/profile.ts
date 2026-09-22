import type { HeardClient } from '@heard/core'

export interface OwnProfile {
  userId: string
  displayName: string | null
  avatarUrl: string | null
}

let cached: OwnProfile | null = null

/** Remember what this tab just saved, so screens do not re-read a stale server copy. */
export function rememberOwnProfile(profile: OwnProfile): void {
  cached = profile
}

/** Drop the in-tab copy so the next load reads the server. */
export function forgetOwnProfile(): void {
  cached = null
}

export async function loadOwnProfile(
  heard: HeardClient,
  { fresh = false } = {},
): Promise<OwnProfile> {
  if (cached && cached.userId === heard.userId && !fresh) return cached
  try {
    const info = await heard.matrix.getProfileInfo(heard.userId)
    cached = {
      userId: heard.userId,
      displayName: info?.displayname ?? null,
      avatarUrl: info?.avatar_url || null,
    }
    return cached
  } catch {
    // A failed refresh must not wipe a photo this tab already has.
    if (cached && cached.userId === heard.userId) return cached
    cached = { userId: heard.userId, displayName: null, avatarUrl: null }
    return cached
  }
}

export function localpart(userId: string): string {
  return userId.replace(/^@/, '').split(':')[0] ?? userId
}

/** What heard shows for a person: `@name`, without the server part. */
export function handleOf(userId: string): string {
  return `@${localpart(userId)}`
}

/**
 * First run is done when the person chose a name. The homeserver defaults the
 * display name to the username, so that value does not count as chosen.
 */
export function hasChosenName(profile: OwnProfile): boolean {
  const name = profile.displayName?.trim()
  return Boolean(name) && name !== localpart(profile.userId)
}
