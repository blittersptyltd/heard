import type { HeardClient } from '@heard/core'

export type ProfileInfo = { displayname?: string; avatar_url?: string }
const PROFILE_TTL_MS = 5 * 60_000
const profileInfo = new Map<string, { at: number; info: Promise<ProfileInfo> }>()

/**
 * One profile request per user for a few minutes, shared by every link to them. A thread with
 * many comments from the same people no longer asks the homeserver once per comment.
 */
export function cachedProfileInfo(
  heard: Pick<HeardClient, 'matrix'>,
  userId: string,
  now = Date.now(),
): Promise<ProfileInfo> {
  const hit = profileInfo.get(userId)
  if (hit && now - hit.at < PROFILE_TTL_MS) return hit.info
  const info = heard.matrix.getProfileInfo(userId) as Promise<ProfileInfo>
  const entry = { at: now, info }
  profileInfo.set(userId, entry)
  info.catch(() => {
    if (profileInfo.get(userId) === entry) profileInfo.delete(userId)
  })
  return info
}
