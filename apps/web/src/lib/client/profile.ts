import { heardGroupState, looksLikeProfileRoomOf, type HeardClient } from '@heard/core'

export interface OwnProfile {
  userId: string
  displayName: string | null
  avatarUrl: string | null
}

let cached: OwnProfile | null = null
let revision = 0
let pending = new WeakMap<HeardClient, Promise<OwnProfile>>()

/** Remember what this tab just saved, so screens do not re-read a stale server copy. */
export function rememberOwnProfile(profile: OwnProfile): void {
  revision++
  pending = new WeakMap()
  cached = profile
}

/** Drop the in-tab copy so the next load reads the server. */
export function forgetOwnProfile(): void {
  revision++
  pending = new WeakMap()
  cached = null
}

export async function loadOwnProfile(
  heard: HeardClient,
  { fresh = false } = {},
): Promise<OwnProfile> {
  if (cached && cached.userId === heard.userId && !fresh) return cached
  const existing = pending.get(heard)
  if (existing) return existing
  const started = revision
  async function read(): Promise<OwnProfile> {
    try {
      const info = await heard.matrix.getProfileInfo(heard.userId)
      const value = {
        userId: heard.userId,
        displayName: info?.displayname ?? null,
        avatarUrl: info?.avatar_url || null,
      }
      // A save or logout while this request was running wins over the old response.
      if (started === revision) cached = value
      return cached?.userId === heard.userId ? cached : value
    } catch {
      // Do not cache a failed first read: the next open should retry.
      if (cached?.userId === heard.userId) return cached
      return { userId: heard.userId, displayName: null, avatarUrl: null }
    }
  }
  const work = read()
  pending.set(heard, work)
  try {
    return await work
  } finally {
    if (pending.get(heard) === work) pending.delete(heard)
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

/** The connected person's private profile room, when this viewer can read it. */
export function privateProfileRoomId(heard: HeardClient, userId: string): string | null {
  return (
    heard.matrix
      .getRooms()
      .find(
        (room) =>
          room.getMyMembership() === 'join' &&
          heardGroupState(room)?.audience !== 'everyone' &&
          looksLikeProfileRoomOf(room, userId),
      )?.roomId ?? null
  )
}
